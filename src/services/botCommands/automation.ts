import { useAutomationStore } from '@/store/useAutomationStore'
import type { CommandHandler } from './types'

export const executeAutomationCommand: CommandHandler = async (command, context) => {
    const {executeQuickTrade,allTrades,user,apiKeys,orderClientRef,chaseServiceRef,gridServiceRef,log} = context
    switch (command.command_type) {        case 'bot_start': {
          const payload = command.payload as { bot: string }
          const store = useAutomationStore.getState()
          const started: string[] = []
          const alreadyRunning: string[] = []

          const startBot = (botKey: string, enableFn: () => void, currentState: boolean) => {
            if (currentState) {
              alreadyRunning.push(botKey)
            } else {
              enableFn()
              started.push(botKey)
            }
          }

          if (payload.bot === 'all' || payload.bot === 'autotrade') {
            startBot('autotrade', () => store.setAutoTradeEnabled(true), store.autoTradeEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'cancel') {
            startBot('cancel', () => store.setCancelBotEnabled(true), store.cancelBotEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'sltp') {
            startBot('sltp', () => store.setSltpBotEnabled(true), store.sltpBotEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'trailing') {
            startBot('trailing', () => store.setTrailingSLEnabled(true), store.trailingSLEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'mm') {
            startBot('mm', () => store.setMmBotEnabled(true), store.mmBotEnabled)
          }

          return {
            success: true,
            data: { started, already_running: alreadyRunning }
          }
        }

        case 'bot_stop': {
          const payload = command.payload as { bot: string }
          const store = useAutomationStore.getState()
          const stopped: string[] = []
          const alreadyStopped: string[] = []

          const stopBot = (botKey: string, disableFn: () => void, currentState: boolean) => {
            if (!currentState) {
              alreadyStopped.push(botKey)
            } else {
              disableFn()
              stopped.push(botKey)
            }
          }

          if (payload.bot === 'all' || payload.bot === 'autotrade') {
            stopBot('autotrade', () => store.setAutoTradeEnabled(false), store.autoTradeEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'cancel') {
            stopBot('cancel', () => store.setCancelBotEnabled(false), store.cancelBotEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'sltp') {
            stopBot('sltp', () => store.setSltpBotEnabled(false), store.sltpBotEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'trailing') {
            stopBot('trailing', () => store.setTrailingSLEnabled(false), store.trailingSLEnabled)
          }
          if (payload.bot === 'all' || payload.bot === 'mm') {
            stopBot('mm', () => store.setMmBotEnabled(false), store.mmBotEnabled)
          }

          return {
            success: true,
            data: { stopped, already_stopped: alreadyStopped }
          }
        }

        case 'bot_status': {
          const store = useAutomationStore.getState()
          
          return {
            success: true,
            data: {
              autotrade: {
                enabled: store.autoTradeEnabled,
                mode: store.activeMode,
                risk_level: store.riskLevel,
                position_size: store.positionSize
              },
              cancel: {
                enabled: store.cancelBotEnabled,
                timeout_minutes: store.cancelTimeout,
                limit_only: store.cancelLimitOnly
              },
              sltp: {
                enabled: store.sltpBotEnabled,
                auto_sl: store.autoSlEnabled,
                auto_tp: store.autoTpEnabled,
                sl_percent: store.defaultSlPercent,
                tp_percent: store.defaultTpPercent
              },
              trailing: {
                enabled: store.trailingSLEnabled,
                profit_trigger: store.trailingProfitTrigger,
                mode: store.trailingMode
              },
              mm: {
                enabled: store.mmBotEnabled,
                pricing_mode: store.mmPricingMode,
                active_pairs: Object.values(store.mmPairSettings).filter((p: any) => p.enabled).length
              }
            }
          }
        }

        // ====================================================================
        // Settings Commands
        // ====================================================================

        case 'get_autotrade_settings': {
          const store = useAutomationStore.getState()
          
          // Build active filters summary
          const activeFilters: string[] = []
          if (store.confidenceEnabled) activeFilters.push(`confidence>=${(store.minConfidence * 100).toFixed(0)}%`)
          if (store.rrEnabled) activeFilters.push(`R:R ${store.minRR}-${store.maxRR}`)
          if (store.tpDistanceEnabled) activeFilters.push(`TP ${store.minTpDistance}-${store.maxTpDistance}%`)
          if (store.slDistanceEnabled) activeFilters.push(`SL ${store.minSlDistance}-${store.maxSlDistance}%`)
          if (store.entryDistanceEnabled) activeFilters.push(`Entry ${store.minEntryDistance}-${store.maxEntryDistance}%`)
          activeFilters.push(`maxLongs:${store.maxLongs}`)
          activeFilters.push(`maxShorts:${store.maxShorts}`)

          // Build signal types
          const signalTypes: string[] = []
          if (store.rangingEnabled) signalTypes.push('ranging')
          if (store.liquidityEnabled) signalTypes.push('liquidity')
          if (store.enhancedEnabled) signalTypes.push('enhanced')
          if (store.v3Enabled) signalTypes.push('v3')

          return {
            success: true,
            data: {
              enabled: store.autoTradeEnabled,
              mode: store.activeMode,
              risk_level: store.riskLevel,
              position_size: store.positionSize,
              active_filters: activeFilters,
              signal_types: signalTypes,
              blacklist: store.blacklistedAssets,
              // Full settings
              settings: {
                confidence: { enabled: store.confidenceEnabled, min: store.minConfidence },
                rr: { enabled: store.rrEnabled, min: store.minRR, max: store.maxRR },
                tp_distance: { enabled: store.tpDistanceEnabled, min: store.minTpDistance, max: store.maxTpDistance },
                sl_distance: { enabled: store.slDistanceEnabled, min: store.minSlDistance, max: store.maxSlDistance },
                entry_distance: { enabled: store.entryDistanceEnabled, min: store.minEntryDistance, max: store.maxEntryDistance },
                position_limits: { max_longs: store.maxLongs, max_shorts: store.maxShorts },
                market_bias: {
                  long: { enabled: store.longBiasEnabled, value: store.longBias },
                  short: { enabled: store.shortBiasEnabled, value: store.shortBias }
                },
                order_sizing: {
                  scale_up: store.scaleUpSize,
                  layering: store.orderLayering,
                  cross_order: store.crossOrder
                }
              }
            }
          }
        }

        case 'set_autotrade_mode': {
          const payload = command.payload as { mode: 'volume' | 'advanced'; risk_level?: number }
          const store = useAutomationStore.getState()

          store.setActiveMode(payload.mode)
          if (payload.mode === 'volume' && payload.risk_level) {
            store.setRiskLevel(payload.risk_level)
          }

          return {
            success: true,
            data: {
              mode: payload.mode,
              risk_level: payload.mode === 'volume' ? (payload.risk_level || store.riskLevel) : null,
              message: `Mode set to ${payload.mode}${payload.mode === 'volume' ? ` (Risk Level ${payload.risk_level || store.riskLevel})` : ''}`
            }
          }
        }

        case 'set_position_size': {
          const payload = command.payload as { size: string }
          const store = useAutomationStore.getState()

          store.setPositionSize(payload.size)

          return {
            success: true,
            data: { position_size: payload.size, message: `Position size set to ${payload.size}` }
          }
        }

        case 'set_advanced_filters': {
          const payload = command.payload as any
          const store = useAutomationStore.getState()
          const updated: string[] = []

          // Apply each provided setting
          if (payload.confidence_enabled !== undefined) { store.setConfidenceEnabled(payload.confidence_enabled); updated.push('confidence_enabled') }
          if (payload.min_confidence !== undefined) { store.setMinConfidence(payload.min_confidence); updated.push('min_confidence') }
          if (payload.rr_enabled !== undefined) { store.setRrEnabled(payload.rr_enabled); updated.push('rr_enabled') }
          if (payload.min_rr !== undefined) { store.setMinRR(payload.min_rr); updated.push('min_rr') }
          if (payload.max_rr !== undefined) { store.setMaxRR(payload.max_rr); updated.push('max_rr') }
          if (payload.tp_distance_enabled !== undefined) { store.setTpDistanceEnabled(payload.tp_distance_enabled); updated.push('tp_distance_enabled') }
          if (payload.min_tp_distance !== undefined) { store.setMinTpDistance(payload.min_tp_distance); updated.push('min_tp_distance') }
          if (payload.max_tp_distance !== undefined) { store.setMaxTpDistance(payload.max_tp_distance); updated.push('max_tp_distance') }
          if (payload.sl_distance_enabled !== undefined) { store.setSlDistanceEnabled(payload.sl_distance_enabled); updated.push('sl_distance_enabled') }
          if (payload.min_sl_distance !== undefined) { store.setMinSlDistance(payload.min_sl_distance); updated.push('min_sl_distance') }
          if (payload.max_sl_distance !== undefined) { store.setMaxSlDistance(payload.max_sl_distance); updated.push('max_sl_distance') }
          if (payload.entry_distance_enabled !== undefined) { store.setEntryDistanceEnabled(payload.entry_distance_enabled); updated.push('entry_distance_enabled') }
          if (payload.min_entry_distance !== undefined) { store.setMinEntryDistance(payload.min_entry_distance); updated.push('min_entry_distance') }
          if (payload.max_entry_distance !== undefined) { store.setMaxEntryDistance(payload.max_entry_distance); updated.push('max_entry_distance') }
          if (payload.max_longs !== undefined) { store.setMaxLongs(payload.max_longs); updated.push('max_longs') }
          if (payload.max_shorts !== undefined) { store.setMaxShorts(payload.max_shorts); updated.push('max_shorts') }
          if (payload.long_bias_enabled !== undefined) { store.setLongBiasEnabled(payload.long_bias_enabled); updated.push('long_bias_enabled') }
          if (payload.short_bias_enabled !== undefined) { store.setShortBiasEnabled(payload.short_bias_enabled); updated.push('short_bias_enabled') }
          if (payload.long_bias !== undefined) { store.setLongBias(payload.long_bias); updated.push('long_bias') }
          if (payload.short_bias !== undefined) { store.setShortBias(payload.short_bias); updated.push('short_bias') }
          if (payload.ranging_enabled !== undefined) { store.setRangingEnabled(payload.ranging_enabled); updated.push('ranging_enabled') }
          if (payload.liquidity_enabled !== undefined) { store.setLiquidityEnabled(payload.liquidity_enabled); updated.push('liquidity_enabled') }
          if (payload.enhanced_enabled !== undefined) { store.setEnhancedEnabled(payload.enhanced_enabled); updated.push('enhanced_enabled') }
          if (payload.v3_enabled !== undefined) { store.setV3Enabled(payload.v3_enabled); updated.push('v3_enabled') }
          if (payload.scale_up_size !== undefined) { store.setScaleUpSize(payload.scale_up_size); updated.push('scale_up_size') }
          if (payload.order_layering !== undefined) { store.setOrderLayering(payload.order_layering); updated.push('order_layering') }
          if (payload.cross_order !== undefined) { store.setCrossOrder(payload.cross_order); updated.push('cross_order') }

          return {
            success: true,
            data: { updated, count: updated.length, message: `Updated ${updated.length} settings` }
          }
        }

        case 'set_blacklist': {
          const payload = command.payload as { action: string; assets?: string[] }
          const store = useAutomationStore.getState()

          switch (payload.action) {
            case 'add':
              if (payload.assets) {
                payload.assets.forEach(asset => store.addToBlacklist(asset))
              }
              break
            case 'remove':
              if (payload.assets) {
                payload.assets.forEach(asset => store.removeFromBlacklist(asset))
              }
              break
            case 'set':
              if (payload.assets) {
                store.setBlacklist(payload.assets)
              }
              break
            case 'clear':
              store.clearBlacklist()
              break
          }

          return {
            success: true,
            data: {
              action: payload.action,
              assets: payload.assets,
              blacklist: useAutomationStore.getState().blacklistedAssets,
              count: useAutomationStore.getState().blacklistedAssets.length
            }
          }
        }

        // ====================================================================
        // Logs Commands
        // ====================================================================

        case 'get_logs': {
          const payload = command.payload as { bot?: string; type?: string; limit?: number; search?: string }
          const store = useAutomationStore.getState()
          
          let logs = [...store.activityLog]

          // Apply filters
          if (payload.bot) {
            logs = logs.filter(log => log.bot === payload.bot)
          }
          if (payload.type) {
            logs = logs.filter(log => log.type === payload.type)
          }
          if (payload.search) {
            const searchLower = payload.search.toLowerCase()
            logs = logs.filter(log => log.message.toLowerCase().includes(searchLower))
          }

          // Apply limit
          const limit = payload.limit || 50
          const total = logs.length
          logs = logs.slice(0, limit)

          // Format for response
          const formattedLogs = logs.map(log => ({
            timestamp: new Date(log.timestamp).toISOString(),
            bot: log.bot,
            type: log.type,
            message: log.message
          }))

          return {
            success: true,
            data: {
              logs: formattedLogs,
              count: formattedLogs.length,
              total,
              filters: { bot: payload.bot, type: payload.type, search: payload.search, limit }
            }
          }
        }


        default: return undefined
    }
}
