// Trade Data Manager - React hook for managing live signal data
import { useState, useEffect, useCallback, useRef } from 'react';
import { sseService } from '@/services/sse-service';
import { mergeTradeSignals } from '@/utils/mergeTradeSignals';

export interface TradeSignal {
    id: string;
    asset: string;
    direction: 'long' | 'short';
    entry_price: number;
    target_price: number;
    stop_price: number;
    confidence: number;
    reward_risk?: number;
    current_price?: number; tp_pct?: number; sl_pct?: number; tp_range?: string;
    overall_cascade_probability?: number; cascade_levels?: unknown; cascade_reasoning?: string;
    dominant_bias?: string; bias_score?: number; bias_confidence?: number;
    supporting_indicators?: unknown; trigger_reason?: string;
    evflow_signal?: string; evflow_score?: number; smart_dumb_signal?: string; smart_dumb_score?: number;
    volume_24h?: number; liquidity_score?: number; liquidity_rating?: string;
    recommended_size?: number; max_leverage?: number;
    signal_type?: string;
    strategy?: 'liquidation_continuation' | 'liquidation_reversal';
    entry_mode?: 'passive_limit' | 'breakout_candidate';
    liquidation_side?: 'long' | 'short';
    file_timestamp?: string;
    created_at?: string;
    timestamp?: string;
}

interface TradeDataState {
    allTrades: TradeSignal[];
    incomingTrades: TradeSignal[];
    allAssets: string[];
    isConnected: boolean;
    connectionState: string;
}

export function useTradeDataManager() {
    const [state, setState] = useState<TradeDataState>({
        allTrades: [],
        incomingTrades: [],
        allAssets: [],
        isConnected: false,
        connectionState: 'disconnected'
    });

    const incomingTradesRef = useRef<TradeSignal[]>([]);

    // Handle new trades data - merge into allTrades with 100 limit
    const handleNewTrades = useCallback((data: { trades: TradeSignal[] }) => {
        console.log('[📥 HOOK] handleNewTrades called with data:', data);
        
        if (!data || !data.trades) {
            console.warn('[⚠️ HOOK] No trades data received');
            return;
        }

        console.log('[📥 HOOK] Received', data.trades.length, 'new trades');

        setState(prev => {
            const limited = mergeTradeSignals(data.trades, prev.allTrades, 100);

            console.log('[📥 HOOK] After merge/dedupe/limit:', limited.length, 'trades (added', data.trades.length, 'new)');

            return {
                ...prev,
                allTrades: limited,
                incomingTrades: []
            };
        });
    }, []);

    // Handle all trades data (historical) - limit to 100 newest on initial load
    const handleAllTrades = useCallback((trades: TradeSignal[]) => {
        if (!trades || trades.length === 0) {
            setState(prev => ({ ...prev, allTrades: [] }));
            return;
        }

        const limited = mergeTradeSignals(trades, [], 100);

        console.log('[📥 HOOK] Received', trades.length, 'historical trades, limited to', limited.length);
        
        setState(prev => ({
            ...prev,
            allTrades: limited
        }));
    }, []);

    // Handle assets data
    const handleAssets = useCallback((assets: string[]) => {
        setState(prev => ({
            ...prev,
            allAssets: assets || []
        }));
    }, []);

    // Handle connection state changes
    const handleStateChange = useCallback((data: { state: string }) => {
        console.log('[🔄 HOOK] Connection state changed to:', data.state);
        setState(prev => ({
            ...prev,
            connectionState: data.state,
            isConnected: data.state === 'connected'
        }));
    }, []);

    // Connect to SSE on mount
    useEffect(() => {
        console.log('[🎣 HOOK] useTradeDataManager mounted - initializing SSE connection');
        
        // Setup event listeners
        console.log('[🎣 HOOK] Registering event listeners...');
        sseService.on('new-trades-data', handleNewTrades);
        sseService.on('trades-data', handleAllTrades);
        sseService.on('assets-data', handleAssets);
        sseService.on('state-change', handleStateChange);
        console.log('[🎣 HOOK] Event listeners registered');
        
        // Connect to SSE
        console.log('[🎣 HOOK] Calling sseService.connect()...');
        sseService.connect().catch(error => {
            console.error('[❌ HOOK] Failed to connect to SSE:', error);
        });

        // Cleanup on unmount
        return () => {
            console.log('[🎣 HOOK] useTradeDataManager unmounting - cleaning up listeners');
            sseService.off('new-trades-data', handleNewTrades);
            sseService.off('trades-data', handleAllTrades);
            sseService.off('assets-data', handleAssets);
            sseService.off('state-change', handleStateChange);
        };
    }, [handleNewTrades, handleAllTrades, handleAssets, handleStateChange]);

    // Manual reconnect function
    const reconnect = useCallback(async () => {
        try {
            await sseService.disconnect();
            await sseService.connect();
        } catch (error) {
            console.error('Failed to reconnect:', error);
        }
    }, []);

    // Clear incoming trades manually
    const clearIncomingTrades = useCallback(() => {
        incomingTradesRef.current = [];
        setState(prev => ({
            ...prev,
            incomingTrades: []
        }));
    }, []);

    return {
        ...state,
        reconnect,
        clearIncomingTrades,
        connectionInfo: sseService.getConnectionInfo()
    };
}
