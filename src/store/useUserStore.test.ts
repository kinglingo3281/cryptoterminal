import { expect, it } from 'vitest'
import { useUserStore } from './useUserStore'

it('removes only the selected provider and clears the last empty key set', () => {
    const state = useUserStore.getState()
    state.addAPIKey('one', { publicAddress: 'first' })
    state.addAPIKey('two', { publicAddress: 'second' })
    state.removeAPIKey('one')
    expect(useUserStore.getState().apiKeys).toEqual({ two: { publicAddress: 'second' } })
    state.removeAPIKey('two')
    expect(useUserStore.getState().apiKeys).toBeNull()
})
