export function compareValues(a: unknown, b: unknown): number {
    if (typeof a === 'number' && typeof b === 'number') {
        return a > b ? 1 : a < b ? -1 : 0
    }
    const left = String(a ?? '')
    const right = String(b ?? '')
    return left > right ? 1 : left < right ? -1 : 0
}
