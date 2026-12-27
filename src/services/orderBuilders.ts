import type { OrderBatch } from '../types/exchange'
type WireOrder = OrderBatch['orders'][number]
import type { OrderData } from './HyperliquidOrderClient'

export interface OrderBuilderDependencies {
    getAssetIndex(asset: string): Promise<number>
    generateCLOID(): string
    roundToSizeDecimals(size: number): number | null
    roundToTickSize(price: number): number | null
    getBestBidAsk(asset: string): Promise<{bestBid: number; bestAsk: number; mid: number}>
}

export function validateOrderData(orderData: OrderData): { isValid: boolean; errors: string[] } {
    const errors: string[] = []

    if (!orderData.asset) errors.push('Asset is required')
    if (!orderData.orderSide || !['buy', 'sell'].includes(orderData.orderSide)) {
        errors.push('Valid order side (buy/sell) is required')
    }
    if (!orderData.size || !Number.isFinite(orderData.size) || orderData.size <= 0) {
        errors.push('Valid order size is required')
    }
    if (!orderData.orderType || !['market', 'limit'].includes(orderData.orderType)) {
        errors.push('Valid order type is required')
    }

    // Price validation for limit orders
    if (orderData.orderType === 'limit') {
        const hasValidPrice = orderData.price && Number.isFinite(orderData.price) && orderData.price > 0
        const hasTpSlOrders = orderData.tpslEnabled && (orderData.tpPrice || orderData.slPrice)
        
        if (!hasValidPrice && (!hasTpSlOrders || orderData.asset?.startsWith('@') || orderData.price != null)) {
            errors.push('Price required for limit orders')
        }
    }

    // TP/SL validation
    if (orderData.tpslEnabled) {
        if (orderData.tpPrice != null && (!Number.isFinite(orderData.tpPrice) || orderData.tpPrice <= 0)) {
            errors.push('Take profit price must be positive')
        }
        if (orderData.slPrice != null && (!Number.isFinite(orderData.slPrice) || orderData.slPrice <= 0)) {
            errors.push('Stop loss price must be positive')
        }
        if (!orderData.tpPrice && !orderData.slPrice) {
            errors.push('At least one TP or SL price required when TP/SL enabled')
        }
    }

    return {
        isValid: errors.length === 0,
        errors
    }
}


export class OrderBuilder {
    constructor(private readonly dependencies: OrderBuilderDependencies) {}
    async buildSDKOrder(orderData: OrderData): Promise<OrderBatch> {
        const check = validateOrderData(orderData)
        if (!check.isValid) throw new Error(check.errors.join("; "))
        // Get asset index (caches szDecimals)
        const assetIndex = await this.dependencies.getAssetIndex(orderData.asset)
        const cloid = this.dependencies.generateCLOID()
        const orders: WireOrder[] = []
        const isSpotAsset = orderData.asset.startsWith('@')

        // Build entry order
        const hasValidPrice = orderData.price && Number.isFinite(orderData.price) && orderData.price > 0
        const isMarketOrder = orderData.orderType === 'market'

        if (isMarketOrder || hasValidPrice) {
            const entryOrder = await this.buildEntryOrder(orderData, assetIndex, cloid)
            orders.push(entryOrder)
        }

        // Add TP/SL orders (perps only — spot doesn't support TP/SL grouping)
        if (!isSpotAsset && orderData.tpslEnabled) {
            if (orderData.tpPrice) {
                const tpOrder = await this.buildTPOrder(orderData, assetIndex, cloid)
                orders.push(tpOrder)
            }
            if (orderData.slPrice) {
                const slOrder = await this.buildSLOrder(orderData, assetIndex, cloid)
                orders.push(slOrder)
            }
        }

        // Spot: grouping always 'na', builder fee on both sides
        // Perps: normal grouping with builder fee on both sides
        if (isSpotAsset) {
            return {
                orders: orders,
                grouping: 'na',
                builder: {
                    b: '0xC1A2f762F67aF72FD05e79afa23F8358A4d7dbaF',
                    f: 10
                }
            }
        }

        return {
            orders: orders,
            grouping: orderData.tpslEnabled ? 'normalTpsl' : 'na',
            builder: {
                b: '0xC1A2f762F67aF72FD05e79afa23F8358A4d7dbaF',
                f: 10
            }
        }
    }

    private async buildEntryOrder(orderData: OrderData, assetIndex: number, cloid: string): Promise<WireOrder> {
        const roundedSize = this.dependencies.roundToSizeDecimals(orderData.size)
        if (roundedSize === null || !Number.isFinite(roundedSize) || roundedSize <= 0) {
            throw new Error('Invalid order size')
        }

        const isSpot = orderData.asset.startsWith('@')

        const baseOrder = {
            a: assetIndex,
            b: orderData.orderSide === 'buy',
            s: String(roundedSize),
            // Spot buy: never reduceOnly. Spot sell: can be reduceOnly. Perps: as specified.
            r: isSpot ? (orderData.orderSide === 'sell' ? Boolean(orderData.reduceOnly) : false) : Boolean(orderData.reduceOnly),
            c: cloid
        }

        // Market order
        if (orderData.orderType === 'market') {
            const bidAsk = await this.dependencies.getBestBidAsk(orderData.asset)
            
            // Spot uses tighter slippage (3%) vs perps (10%)
            const slippageBuffer = isSpot ? 0.03 : 0.10
            const basePrice = orderData.orderSide === 'buy' 
                ? bidAsk.bestAsk
                : bidAsk.bestBid
            
            const priceWithSlippage = orderData.orderSide === 'buy' 
                ? basePrice * (1 + slippageBuffer)
                : basePrice * (1 - slippageBuffer)
            
            const price = this.checkedPrice(priceWithSlippage)
            // Spot market orders use Ioc (Immediate-or-Cancel), perps use Gtc
            return { ...baseOrder, p: price, t: { limit: { tif: isSpot ? 'Ioc' : 'Gtc' } } }
        }
        // Limit order
        else if (orderData.orderType === 'limit' && orderData.price) {
            return { ...baseOrder, p: this.checkedPrice(orderData.price), t: { limit: { tif: 'Gtc' } } }
        }
        throw new Error('Missing entry price')
    }

    private checkedPrice(value: number): string {
        const rounded = this.dependencies.roundToTickSize(value)
        if (rounded === null || !Number.isFinite(rounded) || rounded <= 0) {
            throw new Error('Price must remain positive after rounding')
        }
        return String(rounded)
    }

    private async buildTPOrder(orderData: OrderData, assetIndex: number, cloid: string): Promise<WireOrder> {
        const tpPrice = parseFloat(String(orderData.tpPrice))
        const roundedSize = this.dependencies.roundToSizeDecimals(orderData.size)
        if (roundedSize === null || !Number.isFinite(roundedSize) || roundedSize <= 0) {
            throw new Error('Failed to round order size')
        }

        const tpOrder: WireOrder = {
            a: assetIndex,
            b: orderData.orderSide !== 'buy',
            p: this.checkedPrice(tpPrice),
            s: String(roundedSize),
            r: true,
            t: {
                trigger: {
                    isMarket: orderData.tpIsLimit === false,
                    triggerPx: this.checkedPrice(tpPrice),
                    tpsl: 'tp'
                }
            },
            c: cloid
        }
        return tpOrder
    }

    private async buildSLOrder(orderData: OrderData, assetIndex: number, cloid: string): Promise<WireOrder> {
        const slPrice = parseFloat(String(orderData.slPrice))
        const roundedSize = this.dependencies.roundToSizeDecimals(orderData.size)
        if (roundedSize === null || !Number.isFinite(roundedSize) || roundedSize <= 0) {
            throw new Error('Failed to round order size')
        }

        const slOrder: WireOrder = {
            a: assetIndex,
            b: orderData.orderSide !== 'buy',
            p: this.checkedPrice(slPrice),
            s: String(roundedSize),
            r: true,
            t: {
                trigger: {
                    isMarket: orderData.slIsLimit === false,
                    triggerPx: this.checkedPrice(slPrice),
                    tpsl: 'sl'
                }
            },
            c: cloid
        }
        return slOrder
    }


}
