type Candidate = {
    direction: unknown;
    entry_price: unknown;
    stop_price: unknown;
    target_price: unknown;
    entry_mode?: string;
    signal_type?: string;
};
type Validation = { valid: boolean; reason?: string };

function finitePositive(value: unknown): number | null {
    if (value === null || value === undefined || typeof value === 'boolean' || (typeof value === 'string' && !value.trim())) return null;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : null;
}

/** The current automated order path only supports passive GTC entries. */
export function validatePassiveCandidate(signal: Candidate, market: unknown): Validation {
    if (signal.signal_type === 'analysis_only') return { valid: false, reason: 'Analysis is not an executable signal' };
    if (signal.entry_mode && signal.entry_mode !== 'passive_limit') {
        return { valid: false, reason: 'Candidate requires a different order-entry mechanism' };
    }
    if (signal.direction !== 'long' && signal.direction !== 'short') return { valid: false, reason: 'Invalid direction' };
    const current = finitePositive(market);
    const entry = finitePositive(signal.entry_price);
    const stop = finitePositive(signal.stop_price);
    const take = finitePositive(signal.target_price);
    if (current === null || entry === null || stop === null || take === null) {
        return { valid: false, reason: 'Missing or invalid market, entry, stop or take-profit price' };
    }
    const long = signal.direction === 'long';
    if (long ? !(stop < entry && entry < take) : !(take < entry && entry < stop)) {
        return { valid: false, reason: 'Invalid stop/entry/take-profit geometry' };
    }
    const entryDistance = (long ? current - entry : entry - current) / current * 100;
    const stopDistance = Math.abs(entry - stop) / entry * 100;
    if (entryDistance < 0.1) return { valid: false, reason: 'Passive entry is too close to market or would immediately fill' };
    if (stopDistance < 0.15) return { valid: false, reason: 'Stop is too close to entry' };
    return { valid: true };
}
