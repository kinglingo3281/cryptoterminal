/**
 * Compatibility shim for the optional legacy read-stream gate.
 * NEXT_PUBLIC variables are delivered to every browser. Do not put secrets here.
 * Public shared streams do not need signing material.
 */
export const themeProcessor = {
    getPrimaryStyle(): string {
        const key = process.env.NEXT_PUBLIC_SSE_GATE_KEY;
        if (!key) throw new Error('Legacy SSE gate is not configured');
        return key;
    },
};
