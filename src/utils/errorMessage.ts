/** Some wallet providers reject with a plain object instead of an Error. */
export function errorMessage(reason: unknown): string {
    if (typeof reason === 'string') return reason
    if (reason && typeof reason === 'object' && 'message' in reason && typeof reason.message === 'string') {
        return reason.message
    }
    return ''
}

export function errorCode(reason: unknown): unknown {
    return reason && typeof reason === 'object' && 'code' in reason ? reason.code : undefined
}
