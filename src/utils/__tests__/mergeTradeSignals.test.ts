import { describe, it, expect } from 'vitest';
import { mergeTradeSignals } from '../mergeTradeSignals';

describe('mergeTradeSignals', () => {
    it('prefers incoming updates, deduplicates and sorts without mutating inputs', () => {
        const existing = [{ id: 'a', created_at: '2025-01-01', value: 1 },
                          { id: 'b', created_at: '2025-01-02', value: 2 }];
        const incoming = [{ id: 'a', created_at: '2025-01-03', value: 3 }];
        expect(mergeTradeSignals(incoming, existing)).toEqual([incoming[0], existing[1]]);
        expect(existing[0].value).toBe(1);
    });
    it('handles invalid timestamps and explicit history limits', () => {
        const rows = [{ id: 'a', created_at: 'invalid' }, { id: 'b', created_at: '2025-01-02' }];
        expect(mergeTradeSignals(rows, [], 1).map(r => r.id)).toEqual(['b']);
        expect(mergeTradeSignals(rows, [], 0)).toEqual([]);
    });
    it('preserves arrival order when timestamps tie', () => {
        const rows = [{ id: 'b' }, { id: 'a' }, { id: 'b' }];
        expect(mergeTradeSignals(rows).map(r => r.id)).toEqual(['b', 'a']);
    });
});
