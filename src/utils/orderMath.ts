/** Exchange decimal formatting shared by manual and automated order clients. */
export function roundPerpPrice(value: number, priceDecimals: number): number | null {
    const price = typeof value === 'string' ? Number(value) : value
    if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(priceDecimals)) return null
    const places = Math.max(0, Math.min(priceDecimals, 5 - Math.floor(Math.log10(price)) - 1))
    const multiplier = 10 ** places
    const result = Math.round(price * multiplier) / multiplier
    return Number.isFinite(result) ? result : null
}
export function roundAssetQuantity(value: number, decimals: number): number | null {
    const size = typeof value === 'string' ? Number(value) : value
    if (!Number.isFinite(size) || size <= 0 || !Number.isInteger(decimals) || decimals < 0 || decimals > 100) return null
    return Number(size.toFixed(decimals))
}
// Generate across both order clients, not just within each instance. A random
// 128-bit CLOID avoids same-millisecond collisions and blocking spin loops.
export function nextClientOrderId(): string {
    return '0x' + globalThis.crypto.randomUUID().replace(/-/g, '')
}
