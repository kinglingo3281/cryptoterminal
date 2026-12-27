import { afterEach, expect, it, vi } from 'vitest'
import { InfoClient, HttpTransport } from '@nktkas/hyperliquid'
import { DualInfoClient } from './DualInfoClient'

afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
})

it('falls back after two consecutive failures, probes recovery and restores polling', async () => {
    vi.useFakeTimers()
    const primary = new InfoClient({ transport: new HttpTransport() })
    const backup = new InfoClient({ transport: new HttpTransport() })
    const query = vi.spyOn(primary, 'meta').mockRejectedValue(new Error('offline'))
    vi.spyOn(backup, 'meta').mockResolvedValue({ universe: [], marginTables: [], collateralToken: 0 })
    const client = new DualInfoClient(backup, primary, true)
    const changed = vi.fn()
    client.onFallbackChange(changed)
    await client.meta()
    expect(client.getPollingInterval()).toBe(2000)
    await client.meta()
    await client.meta()
    expect(query).toHaveBeenCalledTimes(2)
    expect(changed).toHaveBeenCalledWith(true, 15000)
    expect(client.getStats()).toMatchObject({ public: 3, fallbacks: 2 })
    query.mockResolvedValue({ universe: [], marginTables: [], collateralToken: 0 })
    await vi.advanceTimersByTimeAsync(30000)
    expect(changed).toHaveBeenLastCalledWith(false, 2000)
    expect(vi.getTimerCount()).toBe(0)
    await client.meta()
    expect(client.getStats().remote).toBe(1)
    client.destroy()
})
