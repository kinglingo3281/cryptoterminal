import {describe,it,expect} from 'vitest'
import {applyFiltersWithStats,applyIntraBatchFiltering} from './filters'
import type {TradeSignal} from './types'
import {useAutomationStore} from '../../store/useAutomationStore'
const store={...useAutomationStore.getState(),blacklistedAssets:[],liquidityEnabled:true,enhancedEnabled:true,orderLayering:false,maxLongs:5,maxShorts:5}
const base:TradeSignal={id:'a',asset:'TEST',direction:'long',entry_price:95,target_price:105,stop_price:90,current_price:100,signal_type:'ta_based',confidence:.7,entry_mode:'passive_limit'}
const context={positions:[],openOrders:[],pendingOrders:new Map(),log:()=>{}}
describe('pure auto trade filtering',()=>{
 it('rejects breakout candidates and stale market information before order placement',()=>{
  const bad={...base,id:'b',entry_mode:'breakout_candidate'} as TradeSignal
  const missing={...base,id:'c',current_price:undefined}
  const result=applyFiltersWithStats([base,bad,missing],store,context)
  expect(result.passed.map(s=>s.id)).toEqual(['a'])
  expect(result.failed).toHaveLength(2)
 })
 it('preserves layering and blacklist rules',()=>{
  expect(applyIntraBatchFiltering([base,{...base,id:'b',confidence:.9}],store).map(s=>s.id)).toEqual(['b'])
  expect(applyFiltersWithStats([base],{...store,blacklistedAssets:['test']},context).passed).toEqual([])
 })
})
