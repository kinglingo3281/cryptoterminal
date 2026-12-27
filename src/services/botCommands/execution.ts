import { usePositionsStore } from '@/store/usePositionsStore'
import { firstStatus } from '@/utils/orderStatus'
import { useChaseStore } from '@/store/useChaseStore'
import type { ChaseSettings } from '@/types/chase'
import type { GridConfig } from '@/types/grid'
import type { CommandHandler } from './types'

export const executeTradingCommand: CommandHandler = async (command, context) => {
    const { executeQuickTrade, allTrades, user, orderClientRef, chaseServiceRef, gridServiceRef, log } = context
    switch (command.command_type) {
        case 'execute': {
          // Execute from signal - supports ID or criteria-based lookup
          const payload = command.payload as {
            signal_id?: string
            asset?: string
            direction?: 'long' | 'short'
            position_size?: string
            scale_up?: boolean
            select?: 'newest' | 'highest_confidence' | 'best_rr'
          }
          
          let signal = null
          
          // Option 1: Find by exact ID
          if (payload.signal_id) {
            signal = allTrades.find(t => t.id === payload.signal_id)
            if (!signal) {
              return { success: false, error: `Signal not found: ${payload.signal_id}` }
            }
          }
          // Option 2: Find by criteria
          else if (payload.asset || payload.direction) {
            let candidates = [...allTrades]
            
            if (payload.asset) {
              candidates = candidates.filter(t => t.asset === payload.asset)
            }
            if (payload.direction) {
              candidates = candidates.filter(t => t.direction === payload.direction)
            }
            
            if (candidates.length === 0) {
              return { success: false, error: `No signals found for criteria: asset=${payload.asset}, direction=${payload.direction}` }
            }
            
            // Select based on criteria
            const selectMode = payload.select || 'newest'
            switch (selectMode) {
              case 'newest':
                // Already sorted newest first
                signal = candidates[0]
                break
              case 'highest_confidence':
                signal = candidates.reduce((best, s) => (s.confidence || 0) > (best.confidence || 0) ? s : best)
                break
              case 'best_rr':
                const calcRR = (s: import('@/hooks/useTradeDataManager').TradeSignal) => {
                  const entry = s.entry_price || 0
                  const tp = s.target_price || 0
                  const sl = s.stop_price || 0
                  if (!entry || !tp || !sl) return 0
                  const reward = Math.abs(tp - entry)
                  const risk = Math.abs(entry - sl)
                  return risk === 0 ? 0 : reward / risk
                }
                signal = candidates.reduce((best, s) => calcRR(s) > calcRR(best) ? s : best)
                break
            }
          }
          else {
            return { success: false, error: 'Must provide signal_id or asset/direction criteria' }
          }

          const result = await executeQuickTrade(
            signal,
            payload.position_size || '2.5%',
            payload.scale_up !== false
          )

          return {
            success: result.success,
            data: result.success ? { 
              orderId: result.orderId, 
              size: result.size,
              signal_id: signal.id,
              asset: signal.asset,
              direction: signal.direction
            } : undefined,
            error: result.error
          }
        }

        case 'order': {
          // Direct order
          if (!orderClientRef.current) {
            return { success: false, error: 'Order client not initialized' }
          }

          const payload = command.payload as {
            asset: string
            side: 'buy' | 'sell'
            type: 'market' | 'limit'
            size: number
            price?: number
            leverage?: number
            reduce_only?: boolean
            tp_price?: number
            sl_price?: number
          }

          log('[BotListener] Order payload received:', payload)

          const result = await orderClientRef.current.executeTradingOrder({
            asset: payload.asset,
            orderSide: payload.side,
            orderType: payload.type,
            size: payload.size,
            price: payload.price || null,
            leverage: payload.leverage || null,
            isCrossMargin: true,
            reduceOnly: payload.reduce_only || false,
            timeInForce: 'GTC',
            tpslEnabled: !!(payload.tp_price || payload.sl_price),
            tpPrice: payload.tp_price || null,
            slPrice: payload.sl_price || null,
            tpIsLimit: true,
            slIsLimit: false
          })

          return {
            success: result.success,
            data: result.success ? { oid: result.oid } : undefined,
            error: result.error
          }
        }

        case 'cancel': {
          if (!orderClientRef.current) {
            return { success: false, error: 'Order client not initialized' }
          }

          const payload = command.payload as { order_id: string | number; asset: string }
          const result = await orderClientRef.current.cancelOrder(payload.order_id, payload.asset)

          return {
            success: result.success,
            data: result.success ? { message: 'Order cancelled' } : undefined,
            error: result.error
          }
        }

        case 'close': {
          if (!orderClientRef.current || !user?.wallet_address) {
            return { success: false, error: 'Order client not initialized or no wallet' }
          }

          const payload = command.payload as { asset: string }
          const result = await orderClientRef.current.closePosition(payload.asset, user.wallet_address)

          return {
            success: result.success,
            data: result.success ? { message: 'Position closed' } : undefined,
            error: result.error
          }
        }

        case 'cancel_all': {
          if (!orderClientRef.current || !user?.wallet_address) {
            return { success: false, error: 'Order client not initialized or no wallet' }
          }

          const payload = command.payload as { asset?: string }
          const orders = usePositionsStore.getState().orders
          
          let ordersToCancel = orders.map(o => ({
            orderId: String(o.oid),
            asset: o.coin,
            reduceOnly: o.reduceOnly || false
          }))
          
          if (payload.asset) {
            ordersToCancel = ordersToCancel.filter(o => o.asset === payload.asset)
          }

          if (ordersToCancel.length === 0) {
            return { success: true, data: { message: 'No orders to cancel', cancelled: 0 } }
          }

          const result = await orderClientRef.current.cancelMultipleOrders(ordersToCancel)

          return {
            success: result.success,
            data: { 
              message: `Cancelled ${result.successCount}/${result.totalOrders} orders`,
              cancelled: result.successCount,
              total: result.totalOrders,
              errors: result.errors
            },
            error: result.errors.length > 0 ? result.errors.join(', ') : undefined
          }
        }

        case 'close_all': {
          if (!orderClientRef.current || !user?.wallet_address) {
            return { success: false, error: 'Order client not initialized or no wallet' }
          }

          const payload = command.payload as { method: 'market' | 'limit'; asset?: string }
          const positions = usePositionsStore.getState().positions
          
          let positionsToClose = positions.map(p => ({
            asset: p.coin,
            userAddress: user.wallet_address!
          }))
          
          if (payload.asset) {
            positionsToClose = positionsToClose.filter(p => p.asset === payload.asset)
          }

          if (positionsToClose.length === 0) {
            return { success: true, data: { message: 'No positions to close', closed: 0 } }
          }

          const result = payload.method === 'limit' 
            ? await orderClientRef.current.closeMultiplePositionsLimit(positionsToClose)
            : await orderClientRef.current.closeMultiplePositions(positionsToClose)

          return {
            success: result.success,
            data: { 
              message: `Closed ${result.successCount}/${result.totalPositions} positions`,
              closed: result.successCount,
              total: result.totalPositions,
              method: payload.method,
              errors: result.errors
            },
            error: result.errors.length > 0 ? result.errors.join(', ') : undefined
          }
        }

        case 'start_chase': {
          if (!chaseServiceRef.current || !orderClientRef.current) {
            return { success: false, error: 'Chase service not initialized' }
          }

          const payload = command.payload as {
            order_id: number | string
            asset: string
            tick_distance?: number
            percent_distance?: number
            frequency_min?: number
            frequency_max?: number
            range_price?: number
            range_type?: 'upper' | 'lower'
            anchor_price?: number
            use_anchor?: boolean
            aggressive?: boolean
          }

          const orders = usePositionsStore.getState().orders
          const order = orders.find(o => String(o.oid) === String(payload.order_id))

          if (!order) {
            return { success: false, error: `Order not found: ${payload.order_id}` }
          }

          const chaseSettings: ChaseSettings = {
            tickDistance: payload.tick_distance,
            percentDistance: payload.percent_distance,
            isPercent: !!payload.percent_distance,
            frequencyRangeMin: payload.frequency_min || 5,
            frequencyRangeMax: payload.frequency_max || 15,
            rangePrice: payload.range_price,
            rangeType: payload.range_type,
            anchorPrice: payload.anchor_price,
            useAnchor: payload.use_anchor || false,
            aggressive: payload.aggressive || false
          }

          const result = await chaseServiceRef.current.startChase(
            String(payload.order_id),
            order,
            chaseSettings
          )

          return {
            success: result.success,
            data: result.success ? { chase_id: result.chaseId, order_id: payload.order_id } : undefined,
            error: result.error
          }
        }

        case 'stop_chase': {
          if (!chaseServiceRef.current) {
            return { success: false, error: 'Chase service not initialized' }
          }

          const payload = command.payload as { chase_id?: string; asset?: string }
          const activeChases = useChaseStore.getState().activeChases

          if (payload.chase_id) {
            const result = await chaseServiceRef.current.stopChase(payload.chase_id, 'bot_stopped')
            return {
              success: result.success,
              data: { message: `Chase ${payload.chase_id} stopped` }
            }
          }

          if (payload.asset) {
            let stoppedCount = 0
            for (const [chaseId, chase] of activeChases) {
              if (chase.asset === payload.asset) {
                await chaseServiceRef.current.stopChase(chaseId, 'bot_stopped')
                stoppedCount++
              }
            }
            return {
              success: true,
              data: { message: `Stopped ${stoppedCount} chases for ${payload.asset}`, stopped: stoppedCount }
            }
          }

          return { success: false, error: 'Must provide chase_id or asset' }
        }

        case 'stop_all_chases': {
          if (!chaseServiceRef.current) {
            return { success: false, error: 'Chase service not initialized' }
          }

          const activeChases = useChaseStore.getState().activeChases
          let stoppedCount = 0

          for (const [chaseId] of activeChases) {
            await chaseServiceRef.current.stopChase(chaseId, 'bot_stopped')
            stoppedCount++
          }

          return {
            success: true,
            data: { message: `Stopped ${stoppedCount} chases`, stopped: stoppedCount }
          }
        }

        case 'start_grid': {
          if (!gridServiceRef.current) {
            return { success: false, error: 'Grid service not initialized' }
          }

          const payload = command.payload as {
            asset: string
            levels: 3 | 6 | 10
            base_tick_distance?: number
            base_percent_distance?: number
            size_per_level: number
            leverage?: number
            is_cross_margin?: boolean
            anchor?: number
            chase_frequency_min?: number
            chase_frequency_max?: number
          }

          const gridConfig: GridConfig = {
            asset: payload.asset,
            levels: payload.levels,
            baseTickDistance: payload.base_tick_distance || 10,
            basePercentDistance: payload.base_percent_distance,
            isPercent: !!payload.base_percent_distance,
            sizePerLevel: payload.size_per_level,
            leverage: payload.leverage || 20,
            isCrossMargin: payload.is_cross_margin !== false,
            anchor: payload.anchor,
            useAnchor: !!payload.anchor,
            frequency: payload.chase_frequency_min || 5,
            chaseSettings: {
              frequencyRangeMin: payload.chase_frequency_min || 5,
              frequencyRangeMax: payload.chase_frequency_max || 15,
              isPercent: !!payload.base_percent_distance,
              useAnchor: false,
              aggressive: false
            }
          }

          const result = await gridServiceRef.current.startGrid(gridConfig)

          return {
            success: result.success,
            data: result.success ? { 
              grid_id: result.gridId, 
              orders_placed: result.ordersPlaced 
            } : undefined,
            error: result.error
          }
        }

        case 'stop_grid': {
          if (!gridServiceRef.current) {
            return { success: false, error: 'Grid service not initialized' }
          }

          const payload = command.payload as { grid_id: string }
          const result = await gridServiceRef.current.stopGrid(payload.grid_id)

          return {
            success: result.success,
            data: result.success ? { message: `Grid ${payload.grid_id} stopped` } : undefined,
            error: result.error
          }
        }

        case 'modify_order': {
          if (!orderClientRef.current || !user?.wallet_address) {
            return { success: false, error: 'Order client not initialized or no wallet' }
          }

          const payload = command.payload as {
            order_id: number | string
            asset: string
            new_price: number
            new_size: number
            tp_price?: number
            tp_is_market?: boolean
            sl_price?: number
            sl_is_market?: boolean
          }

          const orders = usePositionsStore.getState().orders
          const order = orders.find(o => String(o.oid) === String(payload.order_id))

          if (!order) {
            return { success: false, error: `Order not found: ${payload.order_id}` }
          }

          // Step 1: Cancel the old order first
          const cancelResult = await orderClientRef.current.cancelOrder(String(payload.order_id), payload.asset)
          if (!cancelResult.success) {
            return { success: false, error: `Failed to cancel old order: ${cancelResult.error}` }
          }

          // Step 2: Place new order with updated params
          // Convert LONG/SHORT to BUY/SELL for the API
          const sideStr = order.side as string
          const apiSide: 'buy' | 'sell' = (sideStr === 'LONG' || sideStr === 'BUY') ? 'buy' : 'sell'

          const newOrderResult = await orderClientRef.current.executeTradingOrder({
            asset: payload.asset,
            orderSide: apiSide,
            orderType: 'limit',
            size: payload.new_size,
            price: payload.new_price,
            leverage: 20,
            isCrossMargin: true,
            reduceOnly: order.reduceOnly || false,
            timeInForce: 'GTC',
            tpslEnabled: !!(payload.tp_price || payload.sl_price),
            tpPrice: payload.tp_price || null,
            slPrice: payload.sl_price || null
          })

          return {
            success: newOrderResult.success,
            data: newOrderResult.success ? { 
              message: 'Order modified',
              new_oid: newOrderResult.oid
            } : undefined,
            error: newOrderResult.error
          }
        }

        case 'modify_tpsl': {
          if (!orderClientRef.current || !user?.wallet_address) {
            return { success: false, error: 'Order client not initialized or no wallet' }
          }

          const payload = command.payload as {
            asset: string
            tp_price?: number
            tp_is_market?: boolean
            sl_price?: number
            sl_is_market?: boolean
          }

          const positions = usePositionsStore.getState().positions
          const position = positions.find(p => p.coin === payload.asset)

          if (!position) {
            return { success: false, error: `Position not found for: ${payload.asset}` }
          }

          const result = await orderClientRef.current.setTPSL({
            asset: payload.asset,
            positionSize: Math.abs(position.size),
            side: position.side as 'LONG' | 'SHORT',
            userAddress: user.wallet_address,
            tp: payload.tp_price ? { price: payload.tp_price, isMarket: payload.tp_is_market || false } : undefined,
            sl: payload.sl_price ? { price: payload.sl_price, isMarket: payload.sl_is_market || false } : undefined
          })

          return {
            success: result.success,
            data: result.success ? { message: 'TP/SL modified' } : undefined,
            error: result.error
          }
        }

        case 'chase_order': {
          if (!orderClientRef.current || !chaseServiceRef.current) {
            return { success: false, error: 'Order client or chase service not initialized' }
          }

          const payload = command.payload as {
            asset: string
            side: 'buy' | 'sell'
            size: number
            price: number
            leverage?: number
            tick_distance?: number
            percent_distance?: number
            frequency_min?: number
            frequency_max?: number
            range_price?: number
            range_type?: 'upper' | 'lower'
            aggressive?: boolean
          }

          // Step 1: Place the limit order
          const orderResult = await orderClientRef.current.executeTradingOrder({
            asset: payload.asset,
            orderSide: payload.side,
            size: payload.size,
            price: payload.price,
            orderType: 'limit',
            timeInForce: 'GTC',
            reduceOnly: false,
            leverage: payload.leverage || 20,
            isCrossMargin: true,
            tpslEnabled: false,
            tpPrice: null,
            slPrice: null
          })

          if (!orderResult.success) {
            return { success: false, error: orderResult.error || 'Failed to place order' }
          }

          // Extract order ID
          const oid = firstStatus(orderResult).resting
          if (!oid) {
            return { success: false, error: 'Order placed but no OID returned' }
          }

          // Construct order object directly (don't wait for store)
          const botIsHip3 = payload.asset.includes(':')
          const orderForChase = {
            oid: Number(oid),
            coin: payload.asset,
            side: payload.side.toUpperCase() as 'BUY' | 'SELL',
            size: payload.size,
            limitPx: payload.price,
            isPositionTpsl: false,
            reduceOnly: false,
            dex: botIsHip3 ? payload.asset.split(':')[0] : 'main',
            isHip3: botIsHip3
          }

          // Step 2: Start chase immediately
          const chaseSettings: ChaseSettings = {
            tickDistance: payload.tick_distance,
            percentDistance: payload.percent_distance,
            isPercent: !!payload.percent_distance,
            frequencyRangeMin: payload.frequency_min || 10,
            frequencyRangeMax: payload.frequency_max || 20,
            rangePrice: payload.range_price,
            rangeType: payload.range_type,
            useAnchor: false,
            aggressive: payload.aggressive || false
          }

          const chaseResult = await chaseServiceRef.current.startChase(
            String(oid),
            orderForChase,
            chaseSettings
          )

          return {
            success: true,
            data: {
              order_id: oid,
              chase_id: chaseResult.chaseId,
              chase_started: chaseResult.success,
              message: chaseResult.success ? 'Order placed and chase started' : `Order placed but chase failed: ${chaseResult.error}`
            }
          }
        }


        default: return undefined
    }
}
