import { useEffect, useRef, useMemo, useCallback } from 'react'
import { useTradeHistoryStore } from '@/store/useTradeHistoryStore'
import { TradeHistoryService } from '@/services/TradeHistoryService'
import type { TradeHistoryCache } from '@/types/trade-history'
import * as hl from '@nktkas/hyperliquid'

export function useTradeHistory(userAddress: string | null) {
  const store = useTradeHistoryStore()
  const infoClient = useMemo(() => new hl.InfoClient({
    transport: new hl.HttpTransport({ isTestnet: false })
  }), [])
  const active = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    if (!userAddress || active.current !== userAddress) {
      console.warn('[useTradeHistory] Cannot refresh: missing client or address')
      return
    }

    const store = useTradeHistoryStore.getState()
    store.setLoading(true)
    try {
      const cache = TradeHistoryService.loadCache(userAddress)
      const { newFills } = await TradeHistoryService.fetchNewFills(
        infoClient,
        userAddress,
        cache
      )

      if (active.current !== userAddress) return
      if (newFills.length > 0) {
        store.addFills(newFills)
        store.updateStats()
      }

      const currentFills = useTradeHistoryStore.getState().fills
      const updatedCache: TradeHistoryCache = {
        version: 1,
        fills: currentFills.slice(0, 10000),
        lastCheckTimestamp: Date.now(),
        newestFillTime: currentFills[0]?.time || null,
        userAddress
      }
      TradeHistoryService.saveCache(updatedCache)
      
      console.log('[useTradeHistory] Refresh complete')
    } catch (error) {
      console.error('[useTradeHistory] Refresh error:', error)
    } finally {
      if (active.current === userAddress) store.setLoading(false)
    }
  }, [infoClient, userAddress])

  const fullRefresh = useCallback(async () => {
    if (!userAddress || active.current !== userAddress) {
      console.warn('[useTradeHistory] Cannot full refresh: missing client or address')
      return
    }

    const store = useTradeHistoryStore.getState()
    store.setLoading(true)
    try {
      const fills = await TradeHistoryService.fullRefresh(infoClient, userAddress)
      if (active.current !== userAddress) return
      store.setFills(fills)
      store.updateStats()

      const cache: TradeHistoryCache = {
        version: 1,
        fills: fills.slice(0, 10000),
        lastCheckTimestamp: Date.now(),
        newestFillTime: fills[0]?.time || null,
        userAddress
      }
      TradeHistoryService.saveCache(cache)
      
      console.log('[useTradeHistory] Full refresh complete')
    } catch (error) {
      console.error('[useTradeHistory] Full refresh error:', error)
    } finally {
      if (active.current === userAddress) store.setLoading(false)
    }
  }, [infoClient, userAddress])

  useEffect(() => {
    active.current = userAddress
    const state = useTradeHistoryStore.getState()
    const cache = userAddress ? TradeHistoryService.loadCache(userAddress) : null
    state.setLoading(false)
    state.setFills(cache?.fills ?? [])
    state.updateStats()
    if (userAddress && !cache?.fills.length) void refresh()
    return () => { active.current = null }
  }, [userAddress, refresh])

  return {
    fills: store.fills,
    stats: store.stats,
    isLoading: store.isLoading,
    refresh,
    fullRefresh
  }
}
