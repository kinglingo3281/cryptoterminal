import { expect, it } from 'vitest'
import { firstStatus } from '../orderStatus'

it('keeps filled and resting acknowledgements distinct', () => {
    const filled = firstStatus({result:{response:{data:{statuses:[{filled:{oid:123}}]}}}})
    expect(filled).toMatchObject({oid:'123',filled:'123',resting:undefined})
    expect(firstStatus({response:{data:{statuses:[{resting:{oid:'9007199254740993'}}]}}}).resting).toBe('9007199254740993')
})
it('rejects unsafe numeric identifiers and handles pending responses', () => {
    expect(firstStatus({oid:Number.MAX_SAFE_INTEGER + 1}).oid).toBeUndefined()
    expect(firstStatus({response:{data:{statuses:['waitingForTrigger']}}}).oid).toBeUndefined()
    expect(firstStatus(null).oid).toBeUndefined()
})
