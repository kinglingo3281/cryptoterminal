import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SSEService } from '../sse-service';

class FakeEventSource {
    static instances: FakeEventSource[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: ((error: Event) => void) | null = null;
    close = vi.fn();
    constructor(public url: string) { FakeEventSource.instances.push(this); }
}

describe('SSE connection lifecycle', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubEnv('NEXT_PUBLIC_SSE_ACCESS_MODE', 'public');
        vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://example.test/');
        vi.stubGlobal('EventSource', FakeEventSource);
        FakeEventSource.instances = [];
    });
    afterEach(() => {
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });
    it('starts only one connection for concurrent callers and uses no browser gate in public mode', async () => {
        const service = new SSEService();
        await Promise.all([service.connect(), service.connect()]);
        expect(FakeEventSource.instances).toHaveLength(1);
        expect(FakeEventSource.instances[0].url).toBe('https://example.test/events');
        await service.disconnect();
    });
    it('does not reconnect after an explicit disconnect', async () => {
        const service = new SSEService();
        await service.connect();
        const source = FakeEventSource.instances[0];
        source.onerror?.(new Event('error'));
        await service.disconnect();
        await vi.advanceTimersByTimeAsync(60000);
        expect(FakeEventSource.instances).toHaveLength(1);
    });
    it('ignores stale errors and obtains one new connection after a failure', async () => {
        const service = new SSEService();
        await service.connect();
        const source = FakeEventSource.instances[0];
        source.onerror?.(new Event('error'));
        source.onerror?.(new Event('error'));
        await vi.advanceTimersByTimeAsync(5000);
        expect(FakeEventSource.instances).toHaveLength(2);
        await service.disconnect();
    });
});
