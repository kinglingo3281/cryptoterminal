import {describe,it,expect} from 'vitest'
import {roundPerpPrice,roundAssetQuantity,nextClientOrderId} from '../orderMath'
import {maximumOrderQuantity,priceFromExitPercent,exitPercent,orderValueAndMargin} from '../tradeFormMath'
describe('order and form math',()=>{
 it('applies price significant digits and asset precision',()=>{
   expect(roundPerpPrice(123.456789,4)).toBe(123.46)
   expect(roundAssetQuantity(1.23456,3)).toBe(1.235)
   expect(roundPerpPrice(Infinity,3)).toBeNull()
   expect(roundAssetQuantity(NaN,3)).toBeNull()
 })
 it('keeps client order identifiers unique',()=>{
   const values=Array.from({length:100},nextClientOrderId)
   expect(new Set(values).size).toBe(100)
   expect(values.every(v=>/^0x[0-9a-f]{32}$/.test(v))).toBe(true)
 })
 it('keeps spot and perp quantities distinct',()=>{
   expect(maximumOrderQuantity(100,20,5,false,'long')).toBe(1)
   expect(maximumOrderQuantity(100,20,5,true,'short')).toBe(20)
   expect(orderValueAndMargin('2',100,5,false)).toEqual({value:200,margin:40})
 })
 it('converts exit percentages in both directions',()=>{
   for(const side of ['long','short'] as const) for(const kind of ['gain','loss'] as const) {
      expect(exitPercent(priceFromExitPercent(5,100,side,kind),100,side,kind)).toBeCloseTo(5)
   }
 })
})
