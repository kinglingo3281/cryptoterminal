type SignalIdentity = { id: string; file_timestamp?: string; created_at?: string; timestamp?: string };

function timestamp(signal: SignalIdentity): number {
    const time = Date.parse(signal.file_timestamp || signal.created_at || signal.timestamp || '');
    return Number.isFinite(time) ? time : 0;
}

/** Incoming records win duplicate IDs. Preserve stable order for timestamp ties. */
export function mergeTradeSignals<T extends SignalIdentity>(
    incoming: readonly T[], existing: readonly T[] = [], limit?: number
): T[] {
    const unique = new Map<string, T>();
    for (const batch of [incoming, existing]) {
        for (const signal of batch) {
            if (!unique.has(signal.id)) unique.set(signal.id, signal);
        }
    }
    const sorted = Array.from(unique.values(), signal => ({ signal, time: timestamp(signal) }))
        .sort((a, b) => b.time - a.time).map(row => row.signal);
    return limit === undefined ? sorted : sorted.slice(0, Math.max(0, limit));
}
