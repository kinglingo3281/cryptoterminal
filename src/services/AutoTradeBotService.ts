import type { AssetMeta } from "@/types/exchange"
import type { AutomationSettings } from "@/types/exchange"
/**
 * Auto Trade Bot Service
 * Processes signals and executes trades based on filters from automation store
 */
import * as hl from '@nktkas/hyperliquid'
import { useAutomationStore } from '@/store/useAutomationStore'
import { parsePositionSize } from '@/utils/positionSizeParser'
import { sseService } from '@/services/sse-service'
import { toast } from 'sonner'
import { validatePassiveCandidate } from '../utils/validatePassiveCandidate'
import { roundPerpPrice, roundAssetQuantity, nextClientOrderId } from '../utils/orderMath'
import type { TradeSignal, Position, OpenOrder } from './autoTrade/types'
import { applyFiltersWithStats, applyIntraBatchFiltering } from './autoTrade/filters'

class AutoTradeBotServiceClass {
    private enabled = false
    private infoClient: hl.InfoClient
    private exchClient: hl.ExchangeClient | null = null
    private userAddress: string | null = null
    
    // Cross-signal deduplication - track processed signals with timestamps
    private processedSignals = new Map<string, number>() // Map<signalId, timestamp>
    private SIGNAL_CACHE_DURATION = 10 * 60 * 1000 // 10 minutes
    
    // Pending orders cache - track orders we JUST placed (prevents race conditions)
    private pendingOrders = new Map<string, { timestamp: number; signalId: string; asset: string; direction: string }>()
    private PENDING_ORDER_DURATION = 15 * 60 * 1000 // 15 minutes
    
    // Processing lock - prevent concurrent batch processing
    private isProcessingBatch = false
    
    // Batch processing state
    private currentBatch: TradeSignal[] = []
    private batchTimer: NodeJS.Timeout | null = null
    private BATCH_TIMEOUT = 30000 // 30 seconds - same as reference
    
    private currentPositions: Position[] = []
    private currentOpenOrders: OpenOrder[] = [] // Track open orders (not just positions)
    private onLog: ((message: string, type: 'info' | 'success' | 'error') => void) | null = null
    private positionCheckInterval: NodeJS.Timeout | null = null
    private logToConsole = false
    
    // Global data from store (updated by BotProvider)
    private globalAccountValue: number = 0
    private assetMetaCache: AssetMeta["universe"] = []
    private lastMetaCacheTime: number = 0
    
    // CLOID generation for order tracking
    
    // Polling mechanism (matches reference implementation)
    private tradingCycleInterval: NodeJS.Timeout | null = null
    private TRADING_CYCLE_INTERVAL = 30000 // 30 seconds - same as reference
    
    // Position limit enforcement monitor (independent of batch processing)
    private positionLimitInterval: NodeJS.Timeout | null = null
    private POSITION_LIMIT_POLL_MS = 3000 // 3 seconds - catches race conditions
    private isCancellingExcess = false // Lock to prevent concurrent cancellation
    private positionLimitPollCount = 0 // Counter for periodic status logs
    private POSITION_LIMIT_STATUS_INTERVAL = 10 // Log status every 10 polls (30 seconds)
    
    // Persistent signal storage (accumulates from SSE like reference's globalIncomingTrades)
    private incomingSignals: TradeSignal[] = []
    private SIGNAL_RETENTION_DURATION = 10 * 60 * 1000 // 10 minutes
    
    // SSE subscription bound handler
    private boundHandleNewTrades: ((payload: { trades?: TradeSignal[] }) => void) | null = null
    private boundHandleAllTrades: ((trades: TradeSignal[]) => void) | null = null
    private sseSubscribed = false

    constructor() {
        const transport = new hl.HttpTransport({ isTestnet: false })
        this.infoClient = new hl.InfoClient({ transport })
    }

    setLogCallback(callback: (message: string, type: 'info' | 'success' | 'error') => void) {
        this.onLog = callback
    }

    private log(message: string, type: 'info' | 'success' | 'error' = 'info') {
        if (this.onLog) {
            this.onLog(message, type)
        }
        if (this.logToConsole) {
            console.log(`[Auto Trade] ${message}`)
        }
    }

    initialize(exchClient: hl.ExchangeClient, userAddress: string) {
        this.exchClient = exchClient
        this.userAddress = userAddress
        this.log(`Initialized for ${userAddress.slice(0, 8)}...`)
    }

    // Update positions from global store (called by BotProvider)
    updatePositions(positions: Position[]) {
        this.currentPositions = positions
    }
    
    // Update account value from global store (called by BotProvider)
    updateAccountValue(accountValue: number) {
        this.globalAccountValue = accountValue
    }
    
    /**
     * Get effective max longs/shorts based on mode
     * Store now handles risk level presets, so values are already correct
     */
    private getEffectivePositionLimits(store: AutomationSettings): { maxLongs: number; maxShorts: number } {
        // Store already has correct values based on mode and risk level
        // Volume mode: setRiskLevel applies preset with correct maxLongs/maxShorts
        // Advanced mode: user-entered values are used directly
        return { maxLongs: store.maxLongs, maxShorts: store.maxShorts }
    }

    enable() {
        if (this.enabled) return true
        this.enabled = true
        this.startPositionMonitoring()
        this.startPositionLimitMonitor()
        this.subscribeToSSE()
        this.startTradingCycle()
        this.log('Enabled - listening for signals with 30s polling', 'success')
        return true
    }

    disable() {
        if (!this.enabled) return true
        
        // Complete current batch before disabling
        if (this.currentBatch.length > 0) {
            this.log('Completing current batch before disabling...')
            this.completeBatch()
        }
        
        // Clear batch timer
        if (this.batchTimer) {
            clearTimeout(this.batchTimer)
            this.batchTimer = null
        }
        
        // Stop trading cycle
        this.stopTradingCycle()
        
        // Unsubscribe from SSE
        this.unsubscribeFromSSE()
        
        this.enabled = false
        this.currentBatch = []
        this.incomingSignals = []
        this.stopPositionMonitoring()
        this.stopPositionLimitMonitor()
        this.log('Disabled')
        return true
    }

    isEnabled() {
        return this.enabled
    }

    private startPositionMonitoring() {
        if (this.positionCheckInterval) return
        this.fetchPositionsFromAPI()
        this.positionCheckInterval = setInterval(() => this.fetchPositionsFromAPI(), 5000)
    }

    private stopPositionMonitoring() {
        if (this.positionCheckInterval) {
            clearInterval(this.positionCheckInterval)
            this.positionCheckInterval = null
        }
    }
    
    /**
     * Start position limit enforcement monitor (independent of batch processing)
     * Runs every 3 seconds to catch race conditions where positions fill faster than batches
     */
    private startPositionLimitMonitor() {
        if (this.positionLimitInterval) return
        
        this.log('[Limit Monitor] Started - polling every 3s to enforce position limits')
        
        // Run initial check
        this.enforcePositionLimits()
        
        // Set up polling interval
        this.positionLimitInterval = setInterval(() => {
            this.enforcePositionLimits()
        }, this.POSITION_LIMIT_POLL_MS)
    }
    
    private stopPositionLimitMonitor() {
        if (this.positionLimitInterval) {
            clearInterval(this.positionLimitInterval)
            this.positionLimitInterval = null
            this.log('[Limit Monitor] Stopped')
        }
    }
    
    /**
     * Enforce position limits independently of batch processing
     * Cancels excess open orders when position limits are reached
     */
    private async enforcePositionLimits() {
        if (!this.enabled || !this.exchClient) return
        
        try {
            const store = useAutomationStore.getState()
            if (!store.autoTradeEnabled) return
            
            this.positionLimitPollCount++
            
            const longCount = this.currentPositions.filter(p => p.side === 'long').length
            const shortCount = this.currentPositions.filter(p => p.side === 'short').length
            const limits = this.getEffectivePositionLimits(store)
            const pendingLongOrders = this.currentOpenOrders.filter(o => o.side === 'long').length
            const pendingShortOrders = this.currentOpenOrders.filter(o => o.side === 'short').length
            
            // Periodic status log every 30 seconds (10 polls * 3s)
            if (this.positionLimitPollCount % this.POSITION_LIMIT_STATUS_INTERVAL === 0) {
                const modeStr = store.activeMode === 'volume' ? `Volume (Risk ${store.riskLevel})` : 'Advanced'
                this.log(`[Limit Monitor] ${modeStr}: ${longCount}/${limits.maxLongs} longs, ${shortCount}/${limits.maxShorts} shorts | Pending: ${pendingLongOrders}L/${pendingShortOrders}S orders`, 'info')
            }
            
            // Only take action if at limits
            const atLongLimit = longCount >= limits.maxLongs
            const atShortLimit = shortCount >= limits.maxShorts
            
            if (atLongLimit || atShortLimit) {
                // Log when limits detected and we have orders to cancel
                if (atLongLimit && pendingLongOrders > 0) {
                    this.log(`[Limit Monitor] ⚠️ At max longs (${longCount}/${limits.maxLongs}) - cancelling ${pendingLongOrders} pending LONG orders`, 'info')
                }
                if (atShortLimit && pendingShortOrders > 0) {
                    this.log(`[Limit Monitor] ⚠️ At max shorts (${shortCount}/${limits.maxShorts}) - cancelling ${pendingShortOrders} pending SHORT orders`, 'info')
                }
                await this.cancelExcessOrders(longCount, shortCount, limits)
            }
        } catch {
            // Silent fail - this runs frequently
        }
    }
    
    /**
     * Subscribe to SSE service for real-time signal updates
     * This ensures we receive signals even when React state doesn't update
     */
    private subscribeToSSE() {
        if (this.sseSubscribed) return
        
        // Handler for new trades (real-time updates)
        this.boundHandleNewTrades = (payload: { trades?: TradeSignal[] }) => {
            if (!this.enabled) return
            if (payload?.trades) {
                this.accumulateSignals(payload.trades)
            }
        }
        
        // Handler for all trades (initial load / reconnect)
        this.boundHandleAllTrades = (trades: TradeSignal[]) => {
            if (!this.enabled) return
            if (trades && trades.length > 0) {
                this.accumulateSignals(trades)
            }
        }
        
        sseService.on('new-trades-data', this.boundHandleNewTrades)
        sseService.on('trades-data', this.boundHandleAllTrades)
        this.sseSubscribed = true
        this.log('Subscribed to SSE for real-time signals')
    }
    
    /**
     * Unsubscribe from SSE service
     */
    private unsubscribeFromSSE() {
        if (!this.sseSubscribed) return
        
        if (this.boundHandleNewTrades) {
            sseService.off('new-trades-data', this.boundHandleNewTrades)
        }
        if (this.boundHandleAllTrades) {
            sseService.off('trades-data', this.boundHandleAllTrades)
        }
        
        this.boundHandleNewTrades = null
        this.boundHandleAllTrades = null
        this.sseSubscribed = false
    }
    
    /**
     * Accumulate signals into persistent storage (like reference's globalIncomingTrades)
     */
    private accumulateSignals(trades: TradeSignal[]) {
        if (!trades || trades.length === 0) return
        
        const now = Date.now()
        
        // Add new signals that aren't already in the list
        for (const trade of trades) {
            if (!trade.id) continue
            
            // Check if already exists
            const exists = this.incomingSignals.some(existing => 
                existing.id === trade.id ||
                (existing.asset === trade.asset &&
                 existing.entry_price === trade.entry_price &&
                 existing.target_price === trade.target_price &&
                 existing.stop_price === trade.stop_price &&
                 existing.direction === trade.direction)
            )
            
            if (!exists) {
                this.incomingSignals.push({
                    ...trade,
                    _accumulatedAt: now
                } as TradeSignal & { _accumulatedAt: number })
            }
        }
        
        // Cleanup old signals (older than 10 minutes)
        const cutoff = now - this.SIGNAL_RETENTION_DURATION
        this.incomingSignals = this.incomingSignals.filter(signal => {
            const signalTime = signal._accumulatedAt ||
                new Date(signal.file_timestamp || signal.created_at || 0).getTime()
            return signalTime > cutoff
        })
    }
    
    /**
     * Start trading cycle polling (matches reference's startTrading)
     */
    private startTradingCycle() {
        if (this.tradingCycleInterval) return
        
        // Set up 30-second polling interval (same as reference)
        this.tradingCycleInterval = setInterval(() => {
            this.executeTradingCycle()
        }, this.TRADING_CYCLE_INTERVAL)
        
        // Run initial cycle immediately
        this.executeTradingCycle()
    }
    
    /**
     * Stop trading cycle polling
     */
    private stopTradingCycle() {
        if (this.tradingCycleInterval) {
            clearInterval(this.tradingCycleInterval)
            this.tradingCycleInterval = null
        }
    }
    
    /**
     * Execute trading cycle (matches reference's executeTradingCycle)
     * Polls accumulated signals and processes them for batching
     */
    private async executeTradingCycle() {
        if (!this.enabled || !this.exchClient) return
        
        const store = useAutomationStore.getState()
        if (!store.autoTradeEnabled) return
        
        // Prevent new cycles while batch is executing
        if (this.isProcessingBatch) {
            return
        }
        
        try {
            // Get all accumulated signals
            const signals = this.getIncomingSignals()
            
            if (signals.length === 0) {
                return
            }
            
            // Process each signal for batching
            for (const signal of signals) {
                await this.handleNewSignal(signal)
            }
            
        } catch (error) {
            console.error('[Auto Trade] Error in trading cycle:', error)
        }
    }
    
    /**
     * Get incoming signals for processing (non-destructive, like reference)
     */
    private getIncomingSignals(): TradeSignal[] {
        return [...this.incomingSignals]
    }
    
    /**
     * Handle new signal - add to batch with cross-batch deduplication
     * (matches reference's handleNewTrade)
     */
    private async handleNewSignal(signal: TradeSignal): Promise<boolean> {
        if (!this.enabled || !signal) return false
        
        // Cleanup old caches first
        this.cleanupProcessedSignals()
        this.cleanupPendingOrders()
        
        // Check if already processed in any previous batch
        if (this.processedSignals.has(signal.id)) {
            return false
        }
        
        // Check if already in current batch
        const isDuplicate = this.currentBatch.some(existing =>
            existing.id === signal.id ||
            (existing.asset === signal.asset &&
             existing.entry_price === signal.entry_price &&
             existing.target_price === signal.target_price &&
             existing.stop_price === signal.stop_price &&
             existing.direction === signal.direction)
        )
        
        if (isDuplicate) {
            return false
        }
        
        // Add to current batch
        this.currentBatch.push({
            ...signal,
            receivedAt: Date.now()
        } as TradeSignal & { receivedAt: number })
        
        // Reset batch timer
        if (this.batchTimer) {
            clearTimeout(this.batchTimer)
        }
        
        // Set timer to process batch
        this.batchTimer = setTimeout(() => {
            this.completeBatch()
        }, this.BATCH_TIMEOUT)
        
        this.log(`Added ${signal.asset} ${signal.direction.toUpperCase()} to batch (${this.currentBatch.length} signals)`)
        return true
    }

    private async fetchPositionsFromAPI(strict = false) {
        if (!this.userAddress) {
            if (strict) throw new Error('No active account')
            return
        }
        try {
            // Fetch positions
            const clearinghouse = await this.infoClient.clearinghouseState({ user: this.userAddress })
            this.currentPositions = (clearinghouse?.assetPositions || [])
                .filter((p) => parseFloat(p.position.szi) !== 0)
                .map((p) => ({
                    asset: p.position.coin,
                    side: parseFloat(p.position.szi) > 0 ? 'long' : 'short',
                    size: Math.abs(parseFloat(p.position.szi)),
                    entryPx: parseFloat(p.position.entryPx)
                }))
            
            // Fetch open orders (critical for order layering check)
            const openOrders = await this.infoClient.openOrders({ user: this.userAddress })
            this.currentOpenOrders = (openOrders || [])
                .filter((o) => !o.reduceOnly && !('isPositionTpsl' in o && Boolean(o.isPositionTpsl))) // Only entry orders, not TP/SL
                .map((o) => ({
                    asset: o.coin,
                    side: o.side === 'B' ? 'long' : 'short',
                    size: parseFloat(o.sz),
                    price: parseFloat(o.limitPx),
                    oid: o.oid
                }))
        } catch (e) {
            if (strict) throw e
        }
    }

    // Cleanup old processed signals (called before processing)
    private cleanupProcessedSignals() {
        const now = Date.now()
        const cutoff = now - this.SIGNAL_CACHE_DURATION
        for (const [id, timestamp] of this.processedSignals) {
            if (timestamp < cutoff) {
                this.processedSignals.delete(id)
            }
        }
    }
    
    // Cleanup old pending orders
    private cleanupPendingOrders() {
        const now = Date.now()
        const cutoff = now - this.PENDING_ORDER_DURATION
        for (const [key, order] of this.pendingOrders) {
            if (order.timestamp < cutoff) {
                this.pendingOrders.delete(key)
            }
        }
    }

    /**
     * Process incoming signal - public API for external callers
     * Now delegates to handleNewSignal for consistency with internal polling
     * @deprecated Use is optional - AutoTradeBotService now handles SSE directly
     */
    async processSignal(signal: TradeSignal): Promise<boolean> {
        // Also accumulate the signal so it's available for polling cycle
        this.accumulateSignals([signal])
        return this.handleNewSignal(signal)
    }
    
    /**
     * Complete current batch - apply filters, dedupe by confidence, execute orders
     */
    private async completeBatch() {
        if (this.currentBatch.length === 0 || this.isProcessingBatch) {
            return
        }

        this.isProcessingBatch = true
        const batch = [...this.currentBatch]
        this.currentBatch = []

        try {
            const store = useAutomationStore.getState()
            
            // === BATCH START ===
            this.log(`\n═══════════════════════════════════════════`, 'info')
            this.log(`📦 [BATCH START] ${batch.length} signals received`, 'info')
            
            const assetBreakdown = batch.reduce((acc, s) => {
                const key = `${s.asset}_${s.direction.toUpperCase()}`
                acc[key] = (acc[key] || 0) + 1
                return acc
            }, {} as Record<string, number>)
            this.log(`  Signals: ${Object.entries(assetBreakdown).map(([k, v]) => `${k}(${v})`).join(', ')}`, 'info')
            
            // === MODE & SETTINGS ===
            const limits = this.getEffectivePositionLimits(store)
            if (store.activeMode === 'volume') {
                this.log(`\n⚙️ [MODE] VOLUME Mode | Risk Level: ${store.riskLevel} | Size: ${store.positionSize}`, 'info')
                this.log(`  Limits: ${limits.maxLongs} longs, ${limits.maxShorts} shorts`, 'info')
            } else {
                this.log(`\n⚙️ [MODE] ADVANCED Mode | Size: ${store.positionSize}`, 'info')
                this.log(`  Limits: ${limits.maxLongs} longs, ${limits.maxShorts} shorts`, 'info')
                this.log(`  CrossOrder: ${store.crossOrder}, Layering: ${store.orderLayering}`, 'info')
            }
            
            // Mark all batch signals as processed immediately (cross-batch deduplication)
            batch.forEach(signal => {
                this.processedSignals.set(signal.id, Date.now())
            })
            
            // Fetch current prices for all batch signals
            const signalsWithPrices = await this.fetchPricesForBatch(batch)
            
            // === APPLY FILTERS (detailed logging in applyFiltersWithStats) ===
            const filterResults = applyFiltersWithStats(signalsWithPrices, store, {positions:this.currentPositions,openOrders:this.currentOpenOrders,pendingOrders:this.pendingOrders,log:(message,type)=>this.log(message,type)})
            
            if (filterResults.passed.length === 0) {
                this.log(`=== BATCH END: No signals passed filters ===\n`, 'info')
                return
            }
            
            // === INTRA-BATCH DEDUPLICATION ===
            const dedupedSignals = applyIntraBatchFiltering(filterResults.passed, store)
            const dedupedCount = filterResults.passed.length - dedupedSignals.length
            const layeringStr = store.orderLayering ? 'ON' : 'OFF'
            const crossStr = store.crossOrder ? 'ON' : 'OFF'
            if (dedupedCount > 0) {
                this.log(`\n🔄 [DEDUPE] Layering=${layeringStr}, CrossOrder=${crossStr}: -${dedupedCount} duplicates (${dedupedSignals.length} remain)`, 'info')
            } else {
                this.log(`\n🔄 [DEDUPE] Layering=${layeringStr}, CrossOrder=${crossStr}: 0 duplicates removed`, 'info')
            }
            
            // === SORT BY CONFIDENCE ===
            const sortedSignals = dedupedSignals.sort((a, b) => {
                const confA = a.confidence || 0
                const confB = b.confidence || 0
                return confB - confA
            })
            this.log(`\n🚀 [EXECUTION] Placing ${sortedSignals.length} orders (sorted by confidence)...`, 'info')
            sortedSignals.forEach((s, i) => {
                const conf = ((s.confidence || 0) * 100).toFixed(0)
                const entryPx = parseFloat(String(s.entry_price)) || 0
                const tpPx = parseFloat(String(s.target_price)) || 0
                const slPx = parseFloat(String(s.stop_price)) || 0
                // Use toPrecision for proper display of small prices (e.g., $0.002 not $0.00)
                this.log(`  ${i+1}. ${s.asset} ${s.direction.toUpperCase()} @ $${this.formatPrice(entryPx)} | TP: $${this.formatPrice(tpPx)} | SL: $${this.formatPrice(slPx)} (${conf}% conf)`, 'info')
            })
            
            // Pre-populate pending orders cache BEFORE placing ANY orders (prevents race conditions)
            sortedSignals.forEach(signal => {
                const key = `${signal.asset}_${signal.direction.toUpperCase()}`
                this.pendingOrders.set(key, {
                    timestamp: Date.now(),
                    signalId: signal.id,
                    asset: signal.asset,
                    direction: signal.direction.toUpperCase()
                })
            })
            
            // Execute orders sequentially with retry mechanism
            let successCount = 0
            let failCount = 0
            const failReasons: string[] = []
            
            for (let i = 0; i < sortedSignals.length; i++) {
                const signal = sortedSignals[i]
                
                // Pre-order position limit check (prevent race conditions during batch)
                const limitCheck = await this.checkPositionLimits(signal, store)
                if (!limitCheck.allowed) {
                    this.log(`[Batch] Skipping ${signal.asset} ${signal.direction.toUpperCase()} - ${limitCheck.reason}`, 'error')
                    failCount++
                    continue
                }
                
                const result = await this.executeOrderWithRetry(signal, store)
                if (result.success) {
                    successCount++
                    this.log(`  ✅ [${i+1}/${sortedSignals.length}] ${signal.asset} ${signal.direction.toUpperCase()} placed successfully`, 'success')
                } else {
                    failCount++
                    failReasons.push(`${signal.asset}: ${result.error}`)
                    // Remove from pending on failure
                    const key = `${signal.asset}_${signal.direction.toUpperCase()}`
                    this.pendingOrders.delete(key)
                    this.log(`  ❌ [${i+1}/${sortedSignals.length}] ${signal.asset} ${signal.direction.toUpperCase()}: ${result.error}`, 'error')
                }
                
                // 5-second delay between orders (except for last order)
                if (i < sortedSignals.length - 1) {
                    await new Promise(resolve => setTimeout(resolve, 5000))
                }
            }
            
            // === BATCH SUMMARY ===
            this.log(`\n🏁 [BATCH COMPLETE] ${successCount} placed, ${failCount} failed`, successCount > 0 ? 'success' : 'info')
            if (failReasons.length > 0) {
                this.log(`  Failed: ${failReasons.join('; ')}`, 'error')
            }
            
            if (successCount > 0) {
                toast.success(`AT Batch: ${successCount} placed${failCount > 0 ? `, ${failCount} failed` : ''}`)
            } else if (failCount > 0) {
                toast.error(`AT Batch: ${failCount} failed`, { description: failReasons[0] })
            }
            
        } catch (error) {
            this.log(`Batch processing error: ${(error as Error).message}`, 'error')
        } finally {
            this.isProcessingBatch = false
            
            // Keep processedSignals cache bounded
            if (this.processedSignals.size > 1000) {
                const entries = Array.from(this.processedSignals.entries())
                    .sort((a, b) => a[1] - b[1])
                    .slice(0, 500)
                for (const [id] of entries) {
                    this.processedSignals.delete(id)
                }
            }
        }
    }
    
    /**
     * Fetch current prices for all signals in batch
     */
    private async fetchPricesForBatch(signals: TradeSignal[]): Promise<TradeSignal[]> {
        try {
            const allMids = await this.infoClient.allMids() as Record<string, unknown>
            return signals.map(signal => {
                const price = Number(allMids[signal.asset])
                return {...signal, current_price:Number.isFinite(price) && price>0 ? price : undefined}
            })
        } catch {
            this.log('Failed to fetch batch prices; deferring candidates', 'error')
            return signals.map(signal=>({...signal,current_price:undefined}))
        }
    }

    /**
     * Intra-batch filtering - controls how many signals per asset pass through
     * Matches old codebase tooltip logic exactly:
     * 
     * | Layering | CrossOrder | Behavior |
     * |----------|------------|----------|
     * | OFF      | OFF        | 1 order per asset (total) |
     * | OFF      | ON         | 1 order per asset (total) |
     * | ON       | OFF        | Unlimited orders, ONE direction only (stacking) |
     * | ON       | ON         | Max 1 LONG + Max 1 SHORT per asset |
     */
    /**
     * Check position limits before placing order (prevents race conditions during batch)
     */
    private async checkPositionLimits(signal: TradeSignal, store: AutomationSettings): Promise<{ allowed: boolean; reason?: string }> {
        try {
            // Refresh positions from API for accurate count
            await this.fetchPositionsFromAPI(true)
            
            const longCount = this.currentPositions.filter(p => p.side === 'long').length
            const shortCount = this.currentPositions.filter(p => p.side === 'short').length
            const limits = this.getEffectivePositionLimits(store)
            
            // Cancel excess open orders if at limits
            await this.cancelExcessOrders(longCount, shortCount, limits)
            
            if (signal.direction === 'long' && longCount >= limits.maxLongs) {
                return { allowed: false, reason: `Max longs reached (${longCount}/${limits.maxLongs})` }
            }
            if (signal.direction === 'short' && shortCount >= limits.maxShorts) {
                return { allowed: false, reason: `Max shorts reached (${shortCount}/${limits.maxShorts})` }
            }
            
            return { allowed: true }
        } catch {
            return { allowed: false, reason: 'Could not verify current position limits' }
        }
    }
    
    /**
     * Cancel excess open entry orders when position limits are reached
     */
    private async cancelExcessOrders(activeLongs: number, activeShorts: number, limits: { maxLongs: number; maxShorts: number }) {
        if (!this.exchClient) return
        
        // Prevent concurrent cancellation attempts
        if (this.isCancellingExcess) return
        
        // Early exit if not at limits
        if (activeLongs < limits.maxLongs && activeShorts < limits.maxShorts) {
            return
        }
        
        this.isCancellingExcess = true
        
        try {
            // Get open entry orders (non-reduce-only)
            const longOrders = this.currentOpenOrders.filter(o => o.side === 'long')
            const shortOrders = this.currentOpenOrders.filter(o => o.side === 'short')
            
            // Early exit if no orders to cancel
            if (longOrders.length === 0 && shortOrders.length === 0) {
                return
            }
            
            const needsLongCancellation = activeLongs >= limits.maxLongs && longOrders.length > 0
            const needsShortCancellation = activeShorts >= limits.maxShorts && shortOrders.length > 0
            const { maxLongs, maxShorts } = limits
            
            if (!needsLongCancellation && !needsShortCancellation) {
                return
            }
            
            // Cancel long orders if at max
            if (needsLongCancellation) {
                this.log(`[Limit Monitor] 🗑️ Cancelling ${longOrders.length} excess LONG orders (at max ${activeLongs}/${maxLongs})`, 'info')
                for (const order of longOrders) {
                    try {
                        const idx = await this.resolveAssetIndex(order.asset)
                        if (idx === null) continue
                        
                        await this.exchClient!.cancel({
                            cancels: [{ a: idx, o: order.oid }]
                        })
                        this.log(`[Limit Monitor] ✓ Cancelled LONG order: ${order.asset} @ $${order.price}`, 'success')
                        await new Promise(resolve => setTimeout(resolve, 100))
                    } catch {
                        // Ignore individual cancel errors
                    }
                }
            }
            
            // Cancel short orders if at max
            if (needsShortCancellation) {
                this.log(`[Limit Monitor] 🗑️ Cancelling ${shortOrders.length} excess SHORT orders (at max ${activeShorts}/${maxShorts})`, 'info')
                for (const order of shortOrders) {
                    try {
                        const idx = await this.resolveAssetIndex(order.asset)
                        if (idx === null) continue
                        
                        await this.exchClient!.cancel({
                            cancels: [{ a: idx, o: order.oid }]
                        })
                        this.log(`[Limit Monitor] ✓ Cancelled SHORT order: ${order.asset} @ $${order.price}`, 'success')
                        await new Promise(resolve => setTimeout(resolve, 100))
                    } catch {
                        // Ignore individual cancel errors
                    }
                }
            }
        } catch (e) {
            this.log(`Error cancelling excess orders: ${(e as Error).message}`, 'error')
        } finally {
            this.isCancellingExcess = false
        }
    }
    
    /**
     * Execute order with retry mechanism (0s, 15s, 45s delays)
     */
    private async executeOrderWithRetry(signal: TradeSignal, store: AutomationSettings, maxRetries = 3): Promise<{ success: boolean; error?: string }> {
        const retryDelays = [0, 15000, 45000] // 0s, 15s, 45s
        
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                if (attempt > 1) {
                    const delay = retryDelays[attempt - 1]
                    this.log(`Retry ${attempt}/${maxRetries} for ${signal.asset} - waiting ${delay/1000}s...`)
                    await new Promise(resolve => setTimeout(resolve, delay))
                }
                
                // PRE-ORDER VALIDATION: Check current price right before placing
                const preOrderCheck = await this.validatePreOrder(signal)
                if (!preOrderCheck.valid) {
                    this.log(`⚠️ Pre-order check failed: ${signal.asset} - ${preOrderCheck.reason}`, 'error')
                    return { success: false, error: preOrderCheck.reason }
                }
                
                await this.executeTrade(signal, store)
                return { success: true }
                
            } catch (error) {
                const errMsg = (error as Error).message
                this.log(`Order attempt ${attempt}/${maxRetries} failed: ${errMsg}`, 'error')
                
                if (attempt === maxRetries) {
                    return { success: false, error: `Max retries exceeded: ${errMsg}` }
                }
            }
        }
        
        return { success: false, error: 'Unknown error' }
    }
    
    /**
     * Pre-order validation - fetch current price and ensure order won't instant fill
     * This runs RIGHT BEFORE each order placement to catch market movement
     */
    private async validatePreOrder(signal: TradeSignal): Promise<{ valid: boolean; reason?: string }> {
        try {
            const allMids = await this.infoClient.allMids()
            const currentPrice = Number((allMids as Record<string, unknown>)[signal.asset])
            return validatePassiveCandidate(signal, currentPrice)
        } catch (error) {
            this.log(`Pre-order validation unavailable for ${signal.asset}: ${(error as Error).message}`, 'error')
            return { valid: false, reason: 'Could not verify a fresh market price' }
        }
    }

    /**
     * Get human-readable string of active filters
     */
    private getActiveFiltersString(store: AutomationSettings): string {
        const filters: string[] = []
        if (store.blacklistedAssets.length > 0) filters.push(`Blacklist(${store.blacklistedAssets.length})`)
        
        // Signal types
        const types: string[] = []
        if (store.rangingEnabled) types.push('Ranging')
        if (store.liquidityEnabled) types.push('Liquidity')
        if (store.enhancedEnabled) types.push('Enhanced')
        if (store.v3Enabled) types.push('V3')
        if (types.length > 0) filters.push(`Types(${types.join(',')})`)
        
        if (store.confidenceEnabled) filters.push(`Conf>=${(store.minConfidence*100).toFixed(0)}%`)
        if (store.rrEnabled) filters.push(`R:R(${store.minRR}-${store.maxRR})`)
        if (store.entryDistanceEnabled) filters.push(`Entry(${store.minEntryDistance}-${store.maxEntryDistance}%)`)
        if (store.tpDistanceEnabled) filters.push(`TP(${store.minTpDistance}-${store.maxTpDistance}%)`)
        if (store.slDistanceEnabled) filters.push(`SL(${store.minSlDistance}-${store.maxSlDistance}%)`)
        
        return filters.length > 0 ? filters.join(', ') : 'None'
    }
    
    /**
     * Count enabled filters for logging
     */
    private countEnabledFilters(store: AutomationSettings): number {
        let count = 0
        if (store.blacklistedAssets.length > 0) count++
        // Signal types
        const enabledTypes = [store.rangingEnabled, store.liquidityEnabled, store.enhancedEnabled, store.v3Enabled].filter(Boolean)
        if (enabledTypes.length > 0) count++
        if (store.confidenceEnabled) count++
        if (store.rrEnabled) count++
        if (store.entryDistanceEnabled) count++
        if (store.tpDistanceEnabled) count++
        if (store.slDistanceEnabled) count++
        // Position limits always active
        count++
        // Side validation always active
        count++
        return count
    }
    
    /**
     * Apply filters with step-by-step UI console logging
     */
    private async executeTrade(signal: TradeSignal, store: AutomationSettings) {
        if (!this.exchClient) throw new Error('Not initialized')

        // Get asset metadata (HIP-3 aware)
        const isHip3 = signal.asset.includes(':')
        const dexParam = isHip3 ? signal.asset.split(':')[0] : ''
        const meta = await this.infoClient.meta(dexParam ? { dex: dexParam } : undefined)
        const assetMeta = meta.universe.find((a) => a.name === signal.asset)
        if (!assetMeta) throw new Error(`Asset ${signal.asset} not found in ${dexParam || 'main'} DEX`)
        let assetIndex = meta.universe.indexOf(assetMeta)

        // Compute absolute index for HIP-3 assets
        if (isHip3) {
            const allDexs = await this.infoClient.perpDexs()
            let dexPosition = -1
            for (let i = 0; i < allDexs.length; i++) {
                if (allDexs[i] !== null && allDexs[i]?.name === dexParam) {
                    dexPosition = allDexs.slice(0, i).filter((d) => d !== null).length
                    break
                }
            }
            if (dexPosition >= 0) {
                assetIndex = assetIndex + 110000 + (dexPosition * 10000)
            }
        }

        // Calculate position size
        const size = await this.calculatePositionSize(signal, store, assetMeta)
        if (size <= 0) throw new Error('Invalid position size')

        const isBuy = signal.direction === 'long'
        const roundedSize = this.roundSize(size, assetMeta)
        
        // Generate unique CLOID for order tracking
        const cloid = this.generateCLOID()
        
        // Build orders array - entry + optional TP/SL bundled together
        const orders: import('@/types/exchange').OrderBatch['orders'] = []
        const hasTPSL = signal.target_price || signal.stop_price
        
        // Entry order - use GTC limit at entry price
        orders.push({
            a: assetIndex,
            b: isBuy,
            p: this.roundPrice(signal.entry_price, assetMeta),
            s: roundedSize,
            r: false,
            t: { limit: { tif: 'Gtc' } },
            c: cloid
        })
        
        // Add TP order if target price provided
        if (signal.target_price) {
            orders.push({
                a: assetIndex,
                b: !isBuy, // Opposite side to close
                p: this.roundPrice(signal.target_price, assetMeta),
                s: roundedSize,
                r: true, // Reduce only
                t: {
                    trigger: {
                        isMarket: false, // Limit for better fill
                        triggerPx: this.roundPrice(signal.target_price, assetMeta),
                        tpsl: 'tp'
                    }
                },
                c: cloid
            })
        }
        
        // Add SL order if stop price provided
        if (signal.stop_price) {
            orders.push({
                a: assetIndex,
                b: !isBuy, // Opposite side to close
                p: this.roundPrice(signal.stop_price, assetMeta),
                s: roundedSize,
                r: true, // Reduce only
                t: {
                    trigger: {
                        isMarket: true, // Market for guaranteed execution
                        triggerPx: this.roundPrice(signal.stop_price, assetMeta),
                        tpsl: 'sl'
                    }
                },
                c: cloid
            })
        }

        // Use normalTpsl grouping when bundling entry with TP/SL
        const grouping = hasTPSL ? 'normalTpsl' : 'na'
        
        const orderResult = await this.exchClient.order({
            orders,
            grouping,
            builder: {
                b: '0xC1A2f762F67aF72FD05e79afa23F8358A4d7dbaF',
                f: 10
            }
        })

        this.log(`${signal.direction.toUpperCase()} ${signal.asset} @ $${signal.entry_price} size=${roundedSize}${hasTPSL ? ' +TP/SL' : ''}`, 'success')

        return orderResult
    }
    
    private async resolveAssetIndex(assetSymbol: string): Promise<number | null> {
        try {
            const isHip3 = assetSymbol.includes(':')
            const dexParam = isHip3 ? assetSymbol.split(':')[0] : ''
            const meta = await this.infoClient.meta(dexParam ? { dex: dexParam } : undefined)
            const relativeIndex = meta.universe.findIndex((a) => a.name === assetSymbol)
            if (relativeIndex === -1) return null

            let assetIndex = relativeIndex
            if (isHip3) {
                const allDexs = await this.infoClient.perpDexs()
                let dexPosition = -1
                for (let i = 0; i < allDexs.length; i++) {
                    if (allDexs[i] !== null && allDexs[i]?.name === dexParam) {
                        dexPosition = allDexs.slice(0, i).filter((d) => d !== null).length
                        break
                    }
                }
                if (dexPosition >= 0) {
                    assetIndex = relativeIndex + 110000 + (dexPosition * 10000)
                }
            }
            return assetIndex
        } catch {
            return null
        }
    }

    // Generate unique CLOID for order tracking
    private generateCLOID(): string {
        return nextClientOrderId()
    }
    
    /**
     * Round price to proper tick size based on asset's szDecimals + 5 sig figs rule
     * Matches BrowserHyperliquidClient.roundToTickSize()
     */
    private roundPrice(price: number, assetMeta: AssetMeta["universe"][number]): string {
        return String(roundPerpPrice(price, 6 - (assetMeta?.szDecimals ?? 3)) ?? 0)
    }
    
    /**
     * Round size to asset's szDecimals
     * Matches BrowserHyperliquidClient.roundToSizeDecimals() EXACTLY
     */
    private roundSize(size: number, assetMeta: AssetMeta["universe"][number]): string {
        return String(roundAssetQuantity(size, assetMeta?.szDecimals ?? 5) ?? 0)
    }
    
    /**
     * Format price for display - handles small prices properly
     * Uses toPrecision for small prices, toFixed for larger ones
     */
    private formatPrice(price: number): string {
        if (!price || price <= 0 || isNaN(price)) {
            return '0'
        }
        // For very small prices (< 0.01), use toPrecision to show meaningful digits
        if (price < 0.01) {
            return price.toPrecision(4)
        }
        // For small prices (< 1), show 4 decimal places
        if (price < 1) {
            return price.toFixed(4)
        }
        // For normal prices, show 2 decimal places
        return price.toFixed(2)
    }

    private async calculatePositionSize(signal: TradeSignal, store: AutomationSettings, assetMeta: AssetMeta["universe"][number]): Promise<number> {
        const positionSizeStr = store.positionSize || '2.5%'
        const entryPrice = signal.entry_price
        
        // Validate entry price
        if (!entryPrice || entryPrice <= 0 || isNaN(entryPrice)) {
            this.log(`Invalid entry price for ${signal.asset}: ${entryPrice}`, 'error')
            return 0
        }
        
        // Use global account value from store, fallback to API if needed
        let accountValue = this.globalAccountValue
        if (accountValue <= 0) {
            try {
                const clearinghouse = await this.infoClient.clearinghouseState({ user: this.userAddress! })
                accountValue = parseFloat(clearinghouse?.marginSummary?.accountValue || '0')
            } catch {
                this.log('Failed to fetch account value', 'error')
                return 0
            }
        }
        
        if (accountValue <= 0) {
            this.log('Account value is 0', 'error')
            return 0
        }
        
        // Parse position size (supports % and $ formats)
        const parsed = parsePositionSize(positionSizeStr)
        
        // STEP 1: Calculate MARGIN amount (what user is risking)
        let marginAmount: number
        
        if (parsed.type === 'percentage') {
            // Percentage of account
            marginAmount = (accountValue * parsed.value) / 100
        } else {
            // Fixed USD margin
            marginAmount = parsed.value
            // Cap at 95% of account
            if (marginAmount > accountValue) {
                marginAmount = accountValue * 0.95
            }
        }
        
        // STEP 2: Get asset's max leverage
        let maxLeverage = assetMeta?.maxLeverage || 20
        if (maxLeverage < 3) maxLeverage = 20
        
        // STEP 3: Calculate NOTIONAL value (margin × leverage)
        let notionalAmount = marginAmount * maxLeverage
        
        // STEP 4: Scale up if enabled and notional < $10 minimum
        if (store.scaleUpSize && notionalAmount < 10) {
            notionalAmount = 13 // $13 buffer for $10 minimum
        }
        
        // Ensure minimum notional
        if (notionalAmount < 10) {
            this.log(`Notional $${notionalAmount.toFixed(2)} below $10 minimum (scale up disabled)`, 'error')
            return 0
        }
        
        // STEP 5: Convert notional to asset quantity
        const assetSize = notionalAmount / entryPrice
        
        this.log(`Size calc: $${marginAmount.toFixed(0)} margin × ${maxLeverage}x = $${notionalAmount.toFixed(0)} notional → ${assetSize.toPrecision(4)} ${signal.asset}`)
        
        return assetSize
    }

    getStatus() {
        return {
            enabled: this.enabled,
            processedCount: this.processedSignals.size,
            currentPositions: this.currentPositions.length,
            currentBatchSize: this.currentBatch.length,
            isProcessingBatch: this.isProcessingBatch,
            incomingSignalsCount: this.incomingSignals.length,
            sseSubscribed: this.sseSubscribed,
            tradingCycleActive: this.tradingCycleInterval !== null
        }
    }
}

export const AutoTradeBotService = new AutoTradeBotServiceClass()
