import type { AutomationSettings } from "@/types/exchange"
import type { TradeSignal,Position,OpenOrder } from './types'
import { validatePassiveCandidate } from '../../utils/validatePassiveCandidate'
export type FilterContext = {
    positions: Position[]
    openOrders: OpenOrder[]
    pendingOrders: ReadonlyMap<string,unknown>
    log: (message:string,type?:'info'|'error'|'success')=>void
}
function calculateRR(signal:TradeSignal):number {
    const risk=Math.abs(signal.entry_price-signal.stop_price)
    return risk>0 ? Math.abs(signal.target_price-signal.entry_price)/risk : 0
}
function calculateDistance(from:number,to:number):number {
    return from>0 && to>0 ? Math.abs((to-from)/from)*100 : 0
}
export function normalizeAssetName(asset?: string | null): string {
        return String(asset ?? '').trim().toUpperCase()
    }

export function applyMarketBiasAdjustments(signals: TradeSignal[], store: AutomationSettings): { adjustedSignals: TradeSignal[]; adjustedCount: number } {
        const longBiasActive = store.longBiasEnabled && store.longBias !== 0
        const shortBiasActive = store.shortBiasEnabled && store.shortBias !== 0

        if (!longBiasActive && !shortBiasActive) {
            return { adjustedSignals: signals, adjustedCount: 0 }
        }

        let adjustedCount = 0
        const adjustedSignals = signals.map(signal => {
            const biasPercent = signal.direction === 'long'
                ? (store.longBiasEnabled ? store.longBias : 0)
                : (store.shortBiasEnabled ? store.shortBias : 0)

            if (!biasPercent) {
                return signal
            }

            const currentPrice = signal.current_price
            const entryPrice = signal.entry_price

            if (!currentPrice || !entryPrice || isNaN(currentPrice) || isNaN(entryPrice)) {
                return signal
            }

            const distanceFromMarket = Math.abs(entryPrice - currentPrice) / currentPrice * 100
            const adjustedDistance = distanceFromMarket * (1 - biasPercent / 100)

            let newEntryPrice = signal.direction === 'long'
                ? currentPrice * (1 - adjustedDistance / 100)
                : currentPrice * (1 + adjustedDistance / 100)

            if (!Number.isFinite(newEntryPrice)) {
                return signal
            }

            newEntryPrice = parseFloat(newEntryPrice.toPrecision(6))

            if (newEntryPrice === entryPrice) {
                return signal
            }

            adjustedCount++
            return { ...signal, entry_price: newEntryPrice }
        })

        return { adjustedSignals, adjustedCount }
    }

export function applyIntraBatchFiltering(signals: TradeSignal[], store: AutomationSettings): TradeSignal[] {
        // Group signals by asset
        const byAsset: Record<string, TradeSignal[]> = {}
        for (const signal of signals) {
            if (!byAsset[signal.asset]) byAsset[signal.asset] = []
            byAsset[signal.asset].push(signal)
        }
        
        const result: TradeSignal[] = []
        
        for (const [, assetSignals] of Object.entries(byAsset)) {
            if (!store.orderLayering) {
                // LAYERING OFF: Only 1 order per asset total (best by confidence)
                const best = assetSignals.reduce((best, current) => 
                    (current.confidence || 0) > (best.confidence || 0) ? current : best
                )
                result.push(best)
            } else if (store.crossOrder) {
                // LAYERING ON + CROSSORDER ON: Max 1 LONG + Max 1 SHORT per asset
                const longs = assetSignals.filter(s => s.direction === 'long')
                const shorts = assetSignals.filter(s => s.direction === 'short')
                
                if (longs.length > 0) {
                    const bestLong = longs.reduce((best, current) => 
                        (current.confidence || 0) > (best.confidence || 0) ? current : best
                    )
                    result.push(bestLong)
                }
                
                if (shorts.length > 0) {
                    const bestShort = shorts.reduce((best, current) => 
                        (current.confidence || 0) > (best.confidence || 0) ? current : best
                    )
                    result.push(bestShort)
                }
            } else {
                // LAYERING ON + CROSSORDER OFF: Unlimited same-direction orders (stacking)
                // Pick all signals of the dominant direction (by count, then confidence)
                const longs = assetSignals.filter(s => s.direction === 'long')
                const shorts = assetSignals.filter(s => s.direction === 'short')
                
                // Use whichever direction has more signals, or higher avg confidence
                if (longs.length > shorts.length) {
                    result.push(...longs)
                } else if (shorts.length > longs.length) {
                    result.push(...shorts)
                } else {
                    // Equal count - pick direction with highest confidence signal
                    const bestLong = longs.length > 0 ? Math.max(...longs.map(s => s.confidence || 0)) : 0
                    const bestShort = shorts.length > 0 ? Math.max(...shorts.map(s => s.confidence || 0)) : 0
                    if (bestLong >= bestShort) {
                        result.push(...longs)
                    } else {
                        result.push(...shorts)
                    }
                }
            }
        }
        
        return result
    }
    
export function applyFiltersWithStats(signals: TradeSignal[], store: AutomationSettings, context: FilterContext): { passed: TradeSignal[]; failed: TradeSignal[]; filterStats: Map<string, number> } {
        const filterStats = new Map<string, number>()
        let remaining = [...signals]
        const modeStr = store.activeMode === 'volume' ? `Volume (Risk ${store.riskLevel})` : 'Advanced'
        const blacklistSet = new Set(
            store.blacklistedAssets.map((asset: string) => normalizeAssetName(asset)).filter(Boolean)
        )
        
        context.log(`\n📊 [FILTER PIPELINE] Mode: ${modeStr} | Starting with ${remaining.length} signals`, 'info')
        
        // Step 1: Blacklist filter
        const beforeBlacklist = remaining.length
        remaining = remaining.filter(s => !blacklistSet.has(normalizeAssetName(s.asset)))
        const blacklistRemoved = beforeBlacklist - remaining.length
        if (blacklistRemoved > 0) {
            filterStats.set('Blacklisted', blacklistRemoved)
            context.log(`  ❌ Blacklist: -${blacklistRemoved} (${remaining.length} remain)`, 'info')
        } else {
            context.log(`  ✓ Blacklist (${store.blacklistedAssets.length} assets): 0 filtered`, 'info')
        }
        
        // Step 2: Signal type filter
        const enabledTypes: string[] = []
        if (store.rangingEnabled) enabledTypes.push('ta_range')
        if (store.liquidityEnabled) enabledTypes.push('standard')
        if (store.enhancedEnabled) enabledTypes.push('ta_based')
        if (store.v3Enabled) enabledTypes.push('v3')
        
        context.log(`  🔌 Signal Types: ${enabledTypes.length > 0 ? enabledTypes.join(', ') : 'NONE'}`, 'info')
        
        if (enabledTypes.length === 0) {
            filterStats.set('No signal types enabled', remaining.length)
            context.log(`  ❌ No signal types enabled: -${remaining.length} (0 remain)`, 'error')
            return { passed: [], failed: signals, filterStats }
        }
        
        const beforeTypes = remaining.length
        remaining = remaining.filter(s => enabledTypes.includes(s.signal_type || ''))
        const typesRemoved = beforeTypes - remaining.length
        if (typesRemoved > 0) {
            filterStats.set('Signal type disabled', typesRemoved)
            context.log(`  ❌ Signal Type: -${typesRemoved} (${remaining.length} remain)`, 'info')
        } else {
            context.log(`  ✓ Signal Type: 0 filtered`, 'info')
        }
        
        // Step 3: Confidence filter
        if (store.confidenceEnabled) {
            const beforeConf = remaining.length
            remaining = remaining.filter(s => (s.confidence || 0) >= store.minConfidence)
            const confRemoved = beforeConf - remaining.length
            if (confRemoved > 0) {
                filterStats.set('Low confidence', confRemoved)
                context.log(`  ❌ Confidence (<${store.minConfidence}): -${confRemoved} (${remaining.length} remain)`, 'info')
            } else {
                context.log(`  ✓ Confidence (>=${store.minConfidence}): 0 filtered`, 'info')
            }
        } else {
            context.log(`  ⏭️ Confidence: DISABLED`, 'info')
        }
        
        // Step 4: Market bias adjustment
        const biasStr = `Long: ${store.longBiasEnabled ? store.longBias + '%' : 'OFF'}, Short: ${store.shortBiasEnabled ? store.shortBias + '%' : 'OFF'}`
        const biasResult = applyMarketBiasAdjustments(remaining, store)
        remaining = biasResult.adjustedSignals
        context.log(`  🎯 Market Bias (${biasStr}): ${biasResult.adjustedCount} adjusted`, 'info')

        // Step 5: R:R filter
        if (store.rrEnabled) {
            const beforeRR = remaining.length
            remaining = remaining.filter(s => {
                const rr = calculateRR(s)
                return rr >= store.minRR && rr <= store.maxRR
            })
            const rrRemoved = beforeRR - remaining.length
            if (rrRemoved > 0) {
                filterStats.set('R:R out of range', rrRemoved)
                context.log(`  ❌ R:R (${store.minRR}-${store.maxRR}): -${rrRemoved} (${remaining.length} remain)`, 'info')
            } else {
                context.log(`  ✓ R:R (${store.minRR}-${store.maxRR}): 0 filtered`, 'info')
            }
        } else {
            context.log(`  ⏭️ R:R Filter: DISABLED`, 'info')
        }
        
        // Step 6: Entry distance filter
        if (store.entryDistanceEnabled) {
            const beforeEntry = remaining.length
            remaining = remaining.filter(s => {
                if (!s.current_price) return true
                const dist = calculateDistance(s.current_price, s.entry_price)
                return dist >= store.minEntryDistance && dist <= store.maxEntryDistance
            })
            const entryRemoved = beforeEntry - remaining.length
            if (entryRemoved > 0) {
                filterStats.set('Entry distance', entryRemoved)
                context.log(`  ❌ Entry Dist (${store.minEntryDistance}-${store.maxEntryDistance}%): -${entryRemoved} (${remaining.length} remain)`, 'info')
            } else {
                context.log(`  ✓ Entry Dist (${store.minEntryDistance}-${store.maxEntryDistance}%): 0 filtered`, 'info')
            }
        } else {
            context.log(`  ⏭️ Entry Distance: DISABLED`, 'info')
        }
        
        // Step 7: TP distance filter
        if (store.tpDistanceEnabled) {
            const beforeTP = remaining.length
            remaining = remaining.filter(s => {
                const dist = calculateDistance(s.entry_price, s.target_price)
                return dist >= store.minTpDistance && dist <= store.maxTpDistance
            })
            const tpRemoved = beforeTP - remaining.length
            if (tpRemoved > 0) {
                filterStats.set('TP distance', tpRemoved)
                context.log(`  ❌ TP Dist (${store.minTpDistance}-${store.maxTpDistance}%): -${tpRemoved} (${remaining.length} remain)`, 'info')
            } else {
                context.log(`  ✓ TP Dist (${store.minTpDistance}-${store.maxTpDistance}%): 0 filtered`, 'info')
            }
        } else {
            context.log(`  ⏭️ TP Distance: DISABLED`, 'info')
        }
        
        // Step 8: SL distance filter
        if (store.slDistanceEnabled) {
            const beforeSL = remaining.length
            remaining = remaining.filter(s => {
                const dist = calculateDistance(s.entry_price, s.stop_price)
                return dist >= store.minSlDistance && dist <= store.maxSlDistance
            })
            const slRemoved = beforeSL - remaining.length
            if (slRemoved > 0) {
                filterStats.set('SL distance', slRemoved)
                context.log(`  ❌ SL Dist (${store.minSlDistance}-${store.maxSlDistance}%): -${slRemoved} (${remaining.length} remain)`, 'info')
            } else {
                context.log(`  ✓ SL Dist (${store.minSlDistance}-${store.maxSlDistance}%): 0 filtered`, 'info')
            }
        } else {
            context.log(`  ⏭️ SL Distance: DISABLED`, 'info')
        }
        
        // Step 9: Position limits
        const longCount = context.positions.filter(p => p.side === 'long').length
        const shortCount = context.positions.filter(p => p.side === 'short').length
        const limits = {maxLongs:store.maxLongs,maxShorts:store.maxShorts}
        
        context.log(`  📈 Position Counts: ${longCount}/${limits.maxLongs} longs, ${shortCount}/${limits.maxShorts} shorts`, 'info')
        
        const beforeLimits = remaining.length
        remaining = remaining.filter(s => {
            if (s.direction === 'long' && longCount >= limits.maxLongs) return false
            if (s.direction === 'short' && shortCount >= limits.maxShorts) return false
            return true
        })
        const limitsRemoved = beforeLimits - remaining.length
        if (limitsRemoved > 0) {
            filterStats.set('Position limit', limitsRemoved)
            context.log(`  ❌ Position Limits: -${limitsRemoved} (${remaining.length} remain)`, 'info')
        } else {
            context.log(`  ✓ Position Limits: 0 filtered`, 'info')
        }
        
        // Shared execution geometry rejects breakout and malformed candidates before ranking.
        const beforeValidation = remaining.length
        remaining = remaining.filter(s => validatePassiveCandidate(s, s.current_price).valid)
        const validationRemoved = beforeValidation - remaining.length
        if (validationRemoved > 0) {
            filterStats.set('Side validation', validationRemoved)
            context.log(`  ❌ Side Validation: -${validationRemoved} (${remaining.length} remain)`, 'info')
        } else {
            context.log(`  ✓ Side Validation: 0 filtered`, 'info')
        }
        
        // Step 11: Order Layering filter (checks existing positions/orders)
        const beforeLayering = remaining.length
        remaining = remaining.filter(s => {
            const existingPosition = context.positions.find(p => p.asset === s.asset)
            const existingOrders = context.openOrders.filter(o => o.asset === s.asset)
            const hasLongOrders = existingOrders.some(o => o.side === 'long') || 
                context.pendingOrders.has(`${s.asset}_LONG`)
            const hasShortOrders = existingOrders.some(o => o.side === 'short') || 
                context.pendingOrders.has(`${s.asset}_SHORT`)
            
            if (store.orderLayering) {
                // Order layering ENABLED
                if (store.crossOrder) {
                    // Cross orders enabled: Allow 1 long + 1 short per asset
                    if (existingPosition && existingPosition.side === s.direction) return false
                    if (s.direction === 'long' && hasLongOrders) return false
                    if (s.direction === 'short' && hasShortOrders) return false
                } else {
                    // Cross orders disabled: Block opposite direction
                    if (existingPosition && existingPosition.side !== s.direction) return false
                    if ((s.direction === 'long' && hasShortOrders) || 
                        (s.direction === 'short' && hasLongOrders)) return false
                }
            } else {
                // Order layering DISABLED - no additional orders if ANY exposure exists
                if (existingPosition || existingOrders.length > 0 || hasLongOrders || hasShortOrders) return false
            }
            return true
        })
        const layeringRemoved = beforeLayering - remaining.length
        const layeringStr = `Layering=${store.orderLayering ? 'ON' : 'OFF'}, CrossOrder=${store.crossOrder ? 'ON' : 'OFF'}`
        if (layeringRemoved > 0) {
            filterStats.set('Order layering', layeringRemoved)
            context.log(`  ❌ Order Layering (${layeringStr}): -${layeringRemoved} (${remaining.length} remain)`, 'info')
        } else {
            context.log(`  ✓ Order Layering (${layeringStr}): 0 filtered`, 'info')
        }
        
        // Final summary
        const totalRemoved = signals.length - remaining.length
        const passRate = signals.length > 0 ? ((remaining.length / signals.length) * 100).toFixed(1) : '0'
        context.log(`\n✅ [FILTER RESULT] ${remaining.length}/${signals.length} passed (${passRate}%), ${totalRemoved} filtered out`, 'info')
        
        // Build failed list
        const passedSet = new Set(remaining.map(s => s.id))
        const failed = signals.filter(s => !passedSet.has(s.id))
        
        return { passed: remaining, failed, filterStats }
    }
