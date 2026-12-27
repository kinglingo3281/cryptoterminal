/** Acknowledgements may be strings while the exchange waits for a trigger. */
function field(value: unknown, name: string): unknown {
    return value && typeof value === 'object' && Object.hasOwn(value, name)
        ? Reflect.get(value, name) : undefined
}
function orderId(value: unknown): string | undefined {
    if (typeof value === 'string' && /^\d+$/.test(value)) return value
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
}
export function firstStatus(value: unknown) {
    const wrapped = field(value, 'result') ?? value
    const data = field(field(wrapped, 'response'), 'data')
    const statuses = field(data, 'statuses')
    const status = Array.isArray(statuses) ? statuses[0] : undefined
    const resting = orderId(field(field(status, 'resting'), 'oid'))
    const filled = orderId(field(field(status, 'filled'), 'oid'))
    const error = field(status, 'error')
    const hash = field(field(status, 'tx'), 'hash')
    return {
        oid: orderId(field(value,'oid')) ?? orderId(field(value,'orderId')) ?? resting ?? filled ??
            orderId(field(status,'oid')) ?? orderId(field(field(value,'data'),'oid')),
        txHash: typeof hash === 'string' ? hash : undefined,
        resting, filled, error: typeof error === 'string' ? error : undefined
    }
}
