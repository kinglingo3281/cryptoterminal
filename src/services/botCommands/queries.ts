import { useChaseStore } from '@/store/useChaseStore'
import { useTrackerStore } from '@/store/useTrackerStore'
import { useFundingStore } from '@/store/useFundingStore'
import { FundingService } from '@/services/FundingService'
import { atrService } from '@/services/ATRService'
import type { CommandHandler } from './types'

export const executeQueryCommand: CommandHandler = async (command, context) => {
    const {executeQuickTrade,allTrades,user,apiKeys,orderClientRef,chaseServiceRef,gridServiceRef,log} = context
    switch (command.command_type) {        case 'get_chases': {
          const payload = command.payload as { asset?: string; chase_id?: string }
          const activeChases = useChaseStore.getState().activeChases

          let chases: any[] = []

          if (payload.chase_id) {
            // Get specific chase
            const chase = activeChases.get(payload.chase_id)
            if (chase) chases = [chase]
          } else if (payload.asset) {
            // Filter by asset
            chases = Array.from(activeChases.values()).filter(c => c.asset === payload.asset)
          } else {
            // Get all active chases
            chases = Array.from(activeChases.values())
          }

          // Format for API response
          const formattedChases = chases.map(c => ({
            chase_id: c.chaseId,
            order_id: c.currentOid,
            original_order_id: c.originalOid,
            asset: c.asset,
            side: c.direction,
            size: c.size,
            original_price: c.originalPrice,
            current_price: c.currentPrice,
            status: c.status,
            modification_count: c.modificationCount,
            ticks_away: c.currentTicksAway,
            best_price: c.currentBestPrice,
            start_time: c.startTime,
            last_modification: c.lastModification,
            settings: {
              tick_distance: c.settings.tickDistance,
              percent_distance: c.settings.percentDistance,
              is_percent: c.settings.isPercent,
              frequency_min: c.settings.frequencyRangeMin,
              frequency_max: c.settings.frequencyRangeMax,
              range_price: c.settings.rangePrice,
              range_type: c.settings.rangeType,
              aggressive: c.settings.aggressive
            }
          }))

          return {
            success: true,
            data: {
              chases: formattedChases,
              count: formattedChases.length
            }
          }
        }

        case 'get_grids': {
          if (!gridServiceRef.current) {
            return { success: false, error: 'Grid service not initialized' }
          }

          const payload = command.payload as { asset?: string; grid_id?: string }
          let grids: any[] = []

          if (payload.grid_id) {
            // Get specific grid
            const grid = gridServiceRef.current.getGrid(payload.grid_id)
            if (grid) grids = [grid]
          } else if (payload.asset) {
            // Filter by asset
            grids = gridServiceRef.current.getGridsForAsset(payload.asset)
          } else {
            // Get all active grids
            grids = gridServiceRef.current.getActiveGrids()
          }

          // Format for API response
          const formattedGrids = grids.map(g => ({
            grid_id: g.gridId,
            asset: g.asset,
            levels: g.levels,
            status: g.status,
            start_time: g.startTime,
            size_per_level: g.sizePerLevel,
            base_tick_distance: g.baseTickDistance,
            base_percent_distance: g.basePercentDistance,
            is_percent: g.isPercent,
            anchor: g.anchor,
            orders: g.orders.map((o: any) => ({
              side: o.side,
              level: o.level,
              oid: o.oid,
              price: o.price,
              chase_id: o.chaseId,
              status: o.status,
              tick_distance: o.tickDistance,
              percent_distance: o.percentDistance
            })),
            order_count: g.orders.length,
            active_orders: g.orders.filter((o: any) => o.status === 'active').length
          }))

          return {
            success: true,
            data: {
              grids: formattedGrids,
              count: formattedGrids.length
            }
          }
        }

        // ====================================================================
        // Alpha Dashboard & Analytics Commands
        // ====================================================================

        case 'get_alpha_data': {
          const payload = command.payload as { symbol: string }
          if (!payload.symbol) {
            return { success: false, error: 'symbol is required' }
          }

          let trackerStore = useTrackerStore.getState()
          
          // Auto-connect if not connected
          if (!trackerStore.isConnected()) {
            log('[BotListener] Tracker not connected, triggering connection...')
            const walletAddress = user?.wallet_address || apiKeys?.hyperliquid?.publicAddress
            if (!walletAddress) {
              return { success: false, error: 'No wallet address available for tracker connection' }
            }
            const connected = await trackerStore.connectTracker(walletAddress)
            if (!connected) {
              return { success: false, error: 'Failed to connect to Alpha Dashboard tracker. Please try again.' }
            }
            // Re-read store after connection
            trackerStore = useTrackerStore.getState()
          }
          
          const symbolData = trackerStore.getSymbolData(payload.symbol.toUpperCase())

          if (!symbolData) {
            return { 
              success: false, 
              error: `No data available for ${payload.symbol}. Available symbols: ${trackerStore.getSymbolList().slice(0, 10).join(', ')}...` 
            }
          }

          // Format comprehensive alpha data
          const price = typeof symbolData.price === 'number' 
            ? symbolData.price 
            : (symbolData.price?.mark || symbolData.price?.current || 0)

          return {
            success: true,
            data: {
              symbol: payload.symbol.toUpperCase(),
              price,
              price_change: symbolData.price_change,
              generated_at: symbolData.generated_at,
              
              // EVFlow signal
              evflow: symbolData.evflow ? {
                score: symbolData.evflow.score,
                signal: symbolData.evflow.signal,
                confidence: symbolData.evflow.confidence,
                aligned: symbolData.evflow.aligned,
                diverging: symbolData.evflow.diverging,
                divergence_warning: symbolData.evflow.divergence_warning,
                components: symbolData.evflow.components
              } : null,

              // Flow Score
              flow_score: symbolData.flow_score ? {
                score: symbolData.flow_score.score,
                signal: symbolData.flow_score.signal,
                confidence: symbolData.flow_score.confidence,
                tier: symbolData.flow_score.tier,
                inputs: symbolData.flow_score.inputs
              } : null,

              // Smart/Dumb CVD
              smart_dumb_cvd: symbolData.smart_dumb_cvd ? {
                divergence_signal: symbolData.smart_dumb_cvd.divergence_signal,
                combined_score: symbolData.smart_dumb_cvd.combined_score,
                labeled_cvd_pct: symbolData.smart_dumb_cvd.labeled_cvd_pct,
                divergence_z: symbolData.smart_dumb_cvd.divergence_z,
                smart_cvd_pct: symbolData.smart_dumb_cvd.smart_cvd_pct,
                dumb_cvd_pct: symbolData.smart_dumb_cvd.dumb_cvd_pct,
                smart_cvd: symbolData.smart_dumb_cvd.smart_cvd,
                dumb_cvd: symbolData.smart_dumb_cvd.dumb_cvd,
                smart_volume: symbolData.smart_dumb_cvd.smart_volume,
                dumb_volume: symbolData.smart_dumb_cvd.dumb_volume,
                total_volume: symbolData.smart_dumb_cvd.total_volume,
                trade_count: symbolData.smart_dumb_cvd.trade_count,
                significance: symbolData.smart_dumb_cvd.significance,
                warm: symbolData.smart_dumb_cvd.warm
              } : null,

              // Multi-Exchange CVD
              cvd: symbolData.cvd ? {
                multi_exchange: symbolData.cvd.multi_exchange,
                hl_cvd_5m: symbolData.cvd.hl_cvd_5m,
                binance_cvd_5m: symbolData.cvd.binance_cvd_5m,
                cvd_divergence: symbolData.cvd.cvd_divergence,
                cvd_divergence_type: symbolData.cvd.cvd_divergence_type
              } : null,

              // Order Flow Metrics
              ofm: symbolData.ofm,

              // Perp Signals (strong signal indicators)
              perp_signals: symbolData.perp_signals,

              // Liquidation Heatmap
              liquidation_heatmap: symbolData.liquidation_heatmap ? {
                most_huntable_long: symbolData.liquidation_heatmap.most_huntable_long,
                most_huntable_short: symbolData.liquidation_heatmap.most_huntable_short,
                long_total_pnl: symbolData.liquidation_heatmap.long_total_pnl,
                short_total_pnl: symbolData.liquidation_heatmap.short_total_pnl,
                smart_long_pnl: symbolData.liquidation_heatmap.smart_long_pnl,
                smart_short_pnl: symbolData.liquidation_heatmap.smart_short_pnl,
                dumb_long_pnl: symbolData.liquidation_heatmap.dumb_long_pnl,
                dumb_short_pnl: symbolData.liquidation_heatmap.dumb_short_pnl,
                long_liquidations_count: symbolData.liquidation_heatmap.long_liquidations?.length || 0,
                short_liquidations_count: symbolData.liquidation_heatmap.short_liquidations?.length || 0,
                // Include top 10 liquidation levels each side
                top_long_liquidations: symbolData.liquidation_heatmap.long_liquidations?.slice(0, 10).map((l: any) => ({
                  price: l.price_bucket || l.price,
                  total_value: l.total_value,
                  total_pnl: l.total_pnl,
                  concentration: l.concentration
                })),
                top_short_liquidations: symbolData.liquidation_heatmap.short_liquidations?.slice(0, 10).map((l: any) => ({
                  price: l.price_bucket || l.price,
                  total_value: l.total_value,
                  total_pnl: l.total_pnl,
                  concentration: l.concentration
                }))
              } : null,

              // Orderbook Heatmap
              orderbook_heatmap: symbolData.orderbook_heatmap || null,

              // Position Alerts
              position_alerts: symbolData.position_alerts ? {
                signal: symbolData.position_alerts.signal,
                alert_count: symbolData.position_alerts.alert_count,
                smart_long: symbolData.position_alerts.smart_long,
                smart_short: symbolData.position_alerts.smart_short,
                dumb_long: symbolData.position_alerts.dumb_long,
                dumb_short: symbolData.position_alerts.dumb_short,
                alerts: symbolData.position_alerts.alerts || []
              } : null,

              // Fragile Wallets
              fragile_wallets: symbolData.fragile_wallets ? {
                count: symbolData.fragile_wallets.count,
                high_sensitivity_count: symbolData.fragile_wallets.high_sensitivity_count,
                wallets: symbolData.fragile_wallets.wallets || []
              } : null,

              // Breakdown tables (hot zone = root level, all = _all variants)
              breakdown: {
                by_label: symbolData.by_label || symbolData.breakdown?.by_label,
                by_cohort: symbolData.by_cohort || symbolData.breakdown?.by_cohort,
                by_size: symbolData.by_size || symbolData.breakdown?.by_size,
                by_label_all: (symbolData as any).by_label_all || symbolData.breakdown?.by_label_all || symbolData.by_label,
                by_cohort_all: (symbolData as any).by_cohort_all || symbolData.breakdown?.by_cohort_all || symbolData.by_cohort,
                by_size_all: (symbolData as any).by_size_all || symbolData.breakdown?.by_size_all || symbolData.by_size,
                hot_zone_pct: symbolData.summary?.hot_zone_pct || symbolData.breakdown?.hot_zone_pct,
                total_positions: symbolData.summary?.total_positions || symbolData.breakdown?.total_positions,
                filtered_positions: symbolData.summary?.filtered_positions || symbolData.breakdown?.filtered_positions,
                avg_leverage: symbolData.breakdown?.avg_leverage || (symbolData as any).summary?.avg_leverage,
                coverage_pct: symbolData.breakdown?.coverage_pct || (symbolData as any).summary?.coverage_pct
              },

              // Funding
              funding: symbolData.funding
            }
          }
        }

        case 'get_signal_details': {
          const payload = command.payload as { signal_id: string }
          if (!payload.signal_id) {
            return { success: false, error: 'signal_id is required' }
          }

          // Find signal in allTrades from SSE
          const signal = allTrades.find(t => t.id === payload.signal_id) as any

          if (!signal) {
            return { success: false, error: `Signal not found: ${payload.signal_id}` }
          }

          // Fetch enhanced data (clusters, positions) from API
          let enhancedData = null
          try {
            const enhancedResponse = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:3001'}/trade/${payload.signal_id}/enhanced`)
            if (enhancedResponse.ok) {
              const enhancedResult = await enhancedResponse.json()
              if (enhancedResult.success) {
                enhancedData = enhancedResult.data
              }
            }
          } catch (err) {
            log('[BotListener] Could not fetch enhanced data:', err)
          }

          // Return FULL signal data including cascade, bias, indicators, flow, CVD, volume, liquidity
          return {
            success: true,
            data: {
              signal: {
                // Basic signal data
                id: signal.id,
                asset: signal.asset,
                direction: signal.direction,
                entry_price: signal.entry_price,
                target_price: signal.target_price,
                stop_price: signal.stop_price,
                current_price: signal.current_price,
                confidence: signal.confidence,
                reward_risk: signal.reward_risk,
                signal_type: signal.signal_type,
                timestamp: signal.file_timestamp || signal.created_at || signal.timestamp,
                tp_pct: signal.tp_pct,
                sl_pct: signal.sl_pct,
                tp_range: signal.tp_range,
                
                // Cascade data
                overall_cascade_probability: signal.overall_cascade_probability,
                cascade_levels: signal.cascade_levels,
                cascade_reasoning: signal.cascade_reasoning,
                
                // Bias data
                dominant_bias: signal.dominant_bias,
                bias_score: signal.bias_score,
                bias_confidence: signal.bias_confidence,
                
                // Supporting data
                supporting_indicators: signal.supporting_indicators,
                trigger_reason: signal.trigger_reason,
                
                // Flow & CVD
                evflow_signal: signal.evflow_signal,
                evflow_score: signal.evflow_score,
                smart_dumb_signal: signal.smart_dumb_signal,
                smart_dumb_score: signal.smart_dumb_score,
                
                // Volume & Liquidity
                volume_24h: signal.volume_24h,
                liquidity_score: signal.liquidity_score,
                liquidity_rating: signal.liquidity_rating,
                
                // Position sizing
                recommended_size: signal.recommended_size,
                max_leverage: signal.max_leverage,
                
                // Additional metadata
                created_at: signal.created_at,
                file_timestamp: signal.file_timestamp
              },
              // Enhanced data with clusters and individual positions
              enhanced_data: enhancedData
            }
          }
        }

        case 'get_funding_pairs': {
          const payload = command.payload as { limit?: number; min_spread?: number; min_strength?: number }

          // Read from client's funding store
          let fundingStore = useFundingStore.getState()
          
          // Auto-fetch if store is empty
          if (fundingStore.pairs.length === 0) {
            log('[BotListener] Funding store empty, triggering fetch...')
            const success = await fundingStore.fetchFundingData()
            if (!success) {
              return { 
                success: false, 
                error: 'Failed to fetch funding data. Please try again.' 
              }
            }
            // Re-read store after fetch
            fundingStore = useFundingStore.getState()
          }

          let pairs = [...fundingStore.pairs]

          // Apply filters
          if (payload.min_spread) {
            pairs = pairs.filter(p => p.spread_1h_pct >= payload.min_spread!)
          }
          if (payload.min_strength) {
            pairs = pairs.filter(p => p.signal_strength >= payload.min_strength!)
          }
          if (payload.limit) {
            pairs = pairs.slice(0, payload.limit)
          }

          // Get strength class for each pair
          const getStrengthLabel = (s: number) => s >= 4 ? 'VERY_STRONG' : s >= 3 ? 'STRONG' : s >= 2 ? 'MODERATE' : 'WEAK'

          return {
            success: true,
            data: {
              pairs: pairs.map(p => ({
                long_symbol: p.long_symbol,
                short_symbol: p.short_symbol,
                long_rate_1h_pct: p.long_rate_1h_pct,
                short_rate_1h_pct: p.short_rate_1h_pct,
                spread_1h_pct: p.spread_1h_pct,
                annualized_pct: p.annualized_pct,
                signal_strength: p.signal_strength,
                strength_label: getStrengthLabel(p.signal_strength),
                recommendation: p.signal_strength >= 3 ? 'RECOMMENDED' : p.signal_strength >= 2 ? 'CONSIDER' : 'LOW_PRIORITY'
              })),
              count: pairs.length,
              total_pairs_available: fundingStore.pairs.length,
              assets_count: fundingStore.assets.length,
              next_funding: fundingStore.countdown || FundingService.getNextFundingCountdown(),
              last_update: fundingStore.lastFetch?.toISOString() || null,
              // Include top individual assets by rate
              top_positive_rates: fundingStore.assets
                .filter(a => a.rate_1h_pct > 0)
                .sort((a, b) => b.rate_1h_pct - a.rate_1h_pct)
                .slice(0, 10)
                .map(a => ({
                  symbol: a.symbol,
                  rate_1h_pct: a.rate_1h_pct,
                  volume_24h: a.volume_24h
                })),
              top_negative_rates: fundingStore.assets
                .filter(a => a.rate_1h_pct < 0)
                .sort((a, b) => a.rate_1h_pct - b.rate_1h_pct)
                .slice(0, 10)
                .map(a => ({
                  symbol: a.symbol,
                  rate_1h_pct: a.rate_1h_pct,
                  volume_24h: a.volume_24h
                }))
            }
          }
        }

        case 'get_atr': {
          const payload = command.payload as { asset: string; timeframe?: string }
          if (!payload.asset) {
            return { success: false, error: 'asset is required' }
          }

          try {
            const atrData = await atrService.getATR(payload.asset)

            if (!atrData) {
              return { success: false, error: `Could not calculate ATR for ${payload.asset}` }
            }

            // Also get TPSL recommendations for reference
            const tpslLong = atrService.getTPSLSync(payload.asset, atrData.price, true)
            const tpslShort = atrService.getTPSLSync(payload.asset, atrData.price, false)

            return {
              success: true,
              data: {
                asset: payload.asset,
                atr: atrData.atr,
                atr_pct: atrData.atrPct,
                price: atrData.price,
                timestamp: atrData.timestamp,
                // TPSL recommendations based on ATR
                recommendations: {
                  long: {
                    tp: tpslLong.tp,
                    sl: tpslLong.sl,
                    tp_pct: ((tpslLong.tp - atrData.price) / atrData.price * 100).toFixed(2) + '%',
                    sl_pct: ((atrData.price - tpslLong.sl) / atrData.price * 100).toFixed(2) + '%'
                  },
                  short: {
                    tp: tpslShort.tp,
                    sl: tpslShort.sl,
                    tp_pct: ((atrData.price - tpslShort.tp) / atrData.price * 100).toFixed(2) + '%',
                    sl_pct: ((tpslShort.sl - atrData.price) / atrData.price * 100).toFixed(2) + '%'
                  }
                }
              }
            }
          } catch (error: any) {
            return { success: false, error: `ATR calculation failed: ${error.message}` }
          }
        }

        case 'get_symbols': {
          let trackerStore = useTrackerStore.getState()
          
          // Auto-connect if not connected
          if (!trackerStore.isConnected()) {
            log('[BotListener] Tracker not connected for get_symbols, triggering connection...')
            const walletAddress = user?.wallet_address || apiKeys?.hyperliquid?.publicAddress
            if (!walletAddress) {
              return { success: false, error: 'No wallet address available for tracker connection' }
            }
            const connected = await trackerStore.connectTracker(walletAddress)
            if (!connected) {
              return { success: false, error: 'Failed to connect to Alpha Dashboard tracker. Please try again.' }
            }
            trackerStore = useTrackerStore.getState()
          }
          
          const symbols = trackerStore.getSymbolList()

          // Get summary data for each symbol
          const symbolSummaries = symbols.map(symbol => {
            const data = trackerStore.getSymbolData(symbol)
            if (!data) return { symbol, has_data: false }

            const price = typeof data.price === 'number' 
              ? data.price 
              : (data.price?.mark || data.price?.current || 0)

            return {
              symbol,
              has_data: true,
              price,
              evflow_signal: data.evflow?.signal,
              evflow_score: data.evflow?.score,
              smart_dumb_signal: data.smart_dumb_cvd?.divergence_signal,
              flow_score: data.flow_score?.score,
              updated_at: data.generated_at
            }
          })

          return {
            success: true,
            data: {
              symbols: symbolSummaries,
              count: symbols.length,
              connection_state: trackerStore.connectionState
            }
          }
        }

        // ====================================================================
        // Bot Control Commands
        // ====================================================================


        default: return undefined
    }
}
