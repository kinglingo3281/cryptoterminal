import type { InfoClient } from '@nktkas/hyperliquid'
import type { useAutomationStore } from '@/store/useAutomationStore'
export type AssetMeta = Awaited<ReturnType<InfoClient['meta']>>
export type SpotMeta = Awaited<ReturnType<InfoClient['spotMeta']>>
export type DexList = Awaited<ReturnType<InfoClient['perpDexs']>>
export type AutomationSettings = ReturnType<typeof useAutomationStore.getState>
export type ClearingState = Awaited<ReturnType<InfoClient['clearinghouseState']>>
export type RawPosition = ClearingState['assetPositions'][number]
export type RawOrder = Awaited<ReturnType<InfoClient['openOrders']>>[number] & {
    isHip3?: boolean
    orderId?: number
    price?: string
    px?: string
    size?: string
    dex?: string
    isPositionTpsl?: boolean
    isTrigger?: boolean
    triggerPx?: string
    orderType?: string
    triggerCondition?: string
}
export type Fill = Awaited<ReturnType<InfoClient['userFillsByTime']>>[number] & {builderFee?:string}
type Subscription = import('@nktkas/hyperliquid').SubscriptionClient
export type Book = Parameters<Parameters<Subscription['l2Book']>[1]>[0]
export type Candle = Parameters<Parameters<Subscription['candle']>[1]>[0]
export type Prints = Parameters<Parameters<Subscription['trades']>[1]>[0]
export type Feed = Awaited<ReturnType<Subscription['l2Book']>>
export type OrderBatch = Parameters<import('@nktkas/hyperliquid').ExchangeClient['order']>[0]

export type ExchangeWallet = Extract<
    ConstructorParameters<typeof import('@nktkas/hyperliquid').ExchangeClient>[0],
    { wallet: unknown }
>['wallet']
