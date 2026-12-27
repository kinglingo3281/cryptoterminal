export interface TradeSignal {
    _accumulatedAt?: number
    id: string
    asset: string
    direction: 'long' | 'short'
    entry_price: number
    target_price: number
    stop_price: number
    current_price?: number
    confidence?: number
    signal_type?: string
    strategy?: 'liquidation_continuation' | 'liquidation_reversal'
    entry_mode?: 'passive_limit' | 'breakout_candidate'
    file_timestamp?: string
    created_at?: string
}

export interface Position {
    asset: string
    side: 'long' | 'short'
    size: number
    entryPx: number
}

export interface OpenOrder {
    asset: string
    side: 'long' | 'short'
    size: number
    price: number
    oid: number
}
