import { describe, expect, it } from 'vitest'
import { OrderBuilder, validateOrderData } from './orderBuilders'
import type { OrderData } from './HyperliquidOrderClient'

const input: OrderData = { asset: 'BTC', orderSide: 'buy', orderType: 'limit', price: 100, size: 2, leverage: 3, isCrossMargin: true, reduceOnly: false, timeInForce: 'Gtc', tpslEnabled: true, tpPrice: 110, slPrice: 90 }
const builder = new OrderBuilder({
    getAssetIndex: async () => 1,
    generateCLOID: () => '0x' + '1'.repeat(32),
    roundToSizeDecimals: n => n,
    roundToTickSize: n => n,
    getBestBidAsk: async () => ({bestBid: 99, bestAsk: 101, mid: 100}),
})

describe('exchange payload construction without a network client', () => {
    it('preserves entry and reduce-only protective legs', async () => {
        const payload = await builder.buildSDKOrder(input)
        expect(payload.grouping).toBe('normalTpsl')
        expect(payload.orders).toHaveLength(3)
        expect(payload.orders[0]).toMatchObject({a: 1, b: true, p: '100', s: '2', r: false})
        expect(payload.orders[1]).toMatchObject({b: false, r: true, t: {trigger: {tpsl: 'tp', triggerPx: '110'}}})
        expect(payload.orders[2]).toMatchObject({b: false, r: true, t: {trigger: {tpsl: 'sl', triggerPx: '90'}}})
    })
    it('excludes protective grouping for spot and preserves IOC', async () => {
        const payload = await builder.buildSDKOrder({...input,asset:'@1',orderType:'market',price:null})
        expect(payload.grouping).toBe('na')
        expect(payload.orders).toHaveLength(1)
        expect(payload.orders[0].t).toEqual({ limit: { tif: 'Ioc' } })
    })
    it('rejects missing size', () => {
        expect(validateOrderData({...input,size:0}).isValid).toBe(false)
    })
})

describe('invalid numeric input', () => {
    it.each([NaN, Infinity, -1, 0])('rejects size %s', async size => {
        await expect(builder.buildSDKOrder({ ...input, size })).rejects.toThrow()
    })
    it('does not serialize a null tick as a price', async () => {
        const invalid = new OrderBuilder({
            getAssetIndex: async () => 0, generateCLOID: () => '0x1',
            roundToTickSize: () => null, roundToSizeDecimals: n => n,
            getBestBidAsk: async () => ({bestBid:99, bestAsk:101, mid:100})
        })
        await expect(invalid.buildSDKOrder({...input, orderType:'market'})).rejects.toThrow(/price/i)
    })
})

it('rejects empty spot batches and invalid protective prices', async () => {
    await expect(builder.buildSDKOrder({ ...input, asset: '@1', price: null })).rejects.toThrow(/price/i)
    await expect(builder.buildSDKOrder({ ...input, tpPrice: NaN })).rejects.toThrow(/profit/i)
    await expect(builder.buildSDKOrder({ ...input, slPrice: Infinity })).rejects.toThrow(/stop/i)
    await expect(builder.buildSDKOrder({ ...input, price: NaN })).rejects.toThrow(/price/i)
})
