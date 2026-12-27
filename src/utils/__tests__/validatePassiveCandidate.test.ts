import { describe, expect, it } from 'vitest';
import { validatePassiveCandidate } from '../validatePassiveCandidate';

const long = { direction: 'long', entry_price: 95, stop_price: 92, target_price: 103, entry_mode: 'passive_limit' };
const short = { direction: 'short', entry_price: 105, stop_price: 108, target_price: 97, entry_mode: 'passive_limit' };

describe('passive order candidate validation', () => {
    it('accepts valid passive entries in both directions', () => {
        expect(validatePassiveCandidate(long, 100).valid).toBe(true);
        expect(validatePassiveCandidate(short, 100).valid).toBe(true);
    });
    it('rejects breakout candidates even if later market movement makes them passive', () => {
        expect(validatePassiveCandidate({...long, entry_mode: 'breakout_candidate'}, 100).valid).toBe(false);
    });
    it('rejects unknown and analysis-only candidates', () => {
        expect(validatePassiveCandidate({...long, direction: 'unknown'}, 100).valid).toBe(false);
        expect(validatePassiveCandidate({...long, signal_type: 'analysis_only'}, 100).valid).toBe(false);
    });
    it('fails closed on missing or nonfinite prices', () => {
        for (const price of [undefined, null, NaN, Infinity, 0, '100bad', [100], { valueOf: () => 100 }]) {
            expect(validatePassiveCandidate(long, price).valid).toBe(false);
        }
        expect(validatePassiveCandidate({...long, target_price: Infinity}, 100).valid).toBe(false);
    });
    it('rejects crossed entries and malformed stops', () => {
        expect(validatePassiveCandidate(long, 94).valid).toBe(false);
        expect(validatePassiveCandidate(short, 106).valid).toBe(false);
        expect(validatePassiveCandidate({...long, stop_price: 96}, 100).valid).toBe(false);
    });
});
