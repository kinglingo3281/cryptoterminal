"use client"

import type { Dispatch, SetStateAction } from "react"
import { cn } from "@/lib/utils"
import type { TradingReadyState } from "@/hooks/useTradingReadiness"

export interface EVGridSettings {
    levels: 3 | 6 | 10
    baseTickDistance: number
    basePercentDistance: number
    isPercent: boolean
    sizePerLevel: number
    useAnchor: boolean
    anchor: number | undefined
    frequency: number
}

interface Props {
    tickSize: number
    currentPrice: number
    evGridSettings: EVGridSettings
    setEvGridSettings: Dispatch<SetStateAction<EVGridSettings>>
    sizePerLevelInput: string
    setSizePerLevelInput: Dispatch<SetStateAction<string>>
    uiName: string
    readyState: TradingReadyState
    isSubmitting: boolean
    orderClient: boolean
    side: 'long' | 'short'
    handleTradeAction: () => boolean
    handleSubmitOrder: () => Promise<void>
}

export function EVGridSettingsPanel({tickSize,currentPrice,evGridSettings,setEvGridSettings,sizePerLevelInput,setSizePerLevelInput,uiName,readyState,isSubmitting,orderClient,side,handleTradeAction,handleSubmitOrder}: Props) {
    return (
                    <div className="bg-secondary/30 border border-border rounded-lg p-3">
                        <div className="flex items-center justify-between mb-3">
                            <h4 className="text-xs font-medium text-muted-foreground">EV Grid Configuration</h4>
                            <span className="text-xs text-muted-foreground/60 font-mono">
                                1 tick = ${tickSize < 0.01 ? tickSize.toPrecision(2) : tickSize.toFixed(2)}
                            </span>
                        </div>
                        
                        <div className="space-y-3">
                            {/* Levels Selector */}
                            <div>
                                <label className="text-xs text-muted-foreground mb-1.5 block">Levels per Side</label>
                                <select
                                    value={evGridSettings.levels}
                                    onChange={(e) => setEvGridSettings(prev => ({ ...prev, levels: parseInt(e.target.value) as 3 | 6 | 10 }))}
                                    className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                >
                                    <option value="3">3 levels (6 orders)</option>
                                    <option value="6">6 levels (12 orders)</option>
                                    <option value="10">10 levels (20 orders)</option>
                                </select>
                            </div>

                            {/* Base Distance */}
                            <div>
                                <label className="text-xs text-muted-foreground mb-1.5 block">Base Tick/% Distance</label>
                                <input
                                    type="text"
                                    value={evGridSettings.isPercent ? `${evGridSettings.basePercentDistance}%` : evGridSettings.baseTickDistance}
                                    onChange={(e) => {
                                        const val = e.target.value.replace('%', '')
                                        const isPercent = e.target.value.includes('%')
                                        const num = parseFloat(val) || (isPercent ? 1 : 10)
                                        setEvGridSettings(prev => ({ ...prev, isPercent, baseTickDistance: isPercent ? 10 : num, basePercentDistance: isPercent ? num : 1 }))
                                    }}
                                    className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                    placeholder="10 or 1%"
                                />
                            </div>

                            {/* Levels Preview */}
                            <div className="text-xs text-muted-foreground bg-secondary/50 rounded p-2">
                                Levels: {Array.from({ length: evGridSettings.levels }, (_, i) => {
                                    const mult = i + 1
                                    return evGridSettings.isPercent 
                                        ? `${(evGridSettings.basePercentDistance * mult).toFixed(1)}%`
                                        : `${evGridSettings.baseTickDistance * mult}`
                                }).join(', ')}
                            </div>

                            {/* Size per Level */}
                            <div>
                                <label className="text-xs text-muted-foreground mb-1.5 block">Size per Level ({uiName})</label>
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    value={sizePerLevelInput}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        if (val === '' || /^\d*\.?\d*$/.test(val)) {
                                            setSizePerLevelInput(val);
                                            const num = parseFloat(val);
                                            setEvGridSettings(prev => ({ ...prev, sizePerLevel: isNaN(num) ? 0 : num }));
                                        }
                                    }}
                                    className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                    placeholder="0.0002"
                                />
                            </div>

                            {/* Anchor Price */}
                            <div>
                                <div className="flex items-center gap-2 mb-1.5">
                                    <input
                                        type="checkbox"
                                        id="evgrid-use-anchor"
                                        checked={evGridSettings.useAnchor}
                                        onChange={(e) => setEvGridSettings(prev => ({ ...prev, useAnchor: e.target.checked }))}
                                        className="rounded border-border"
                                    />
                                    <label htmlFor="evgrid-use-anchor" className="text-xs text-muted-foreground cursor-pointer">Use Anchor Price</label>
                                </div>
                                <input
                                    type="number"
                                    value={evGridSettings.anchor || ''}
                                    onChange={(e) => setEvGridSettings(prev => ({ ...prev, anchor: parseFloat(e.target.value) || undefined }))}
                                    disabled={!evGridSettings.useAnchor}
                                    className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange disabled:opacity-50"
                                    placeholder={`Mid price (~${currentPrice.toFixed(2)})`}
                                    step="any"
                                />
                            </div>

                            {/* Frequency */}
                            <div>
                                <label className="text-xs text-muted-foreground mb-1.5 block">Frequency (seconds)</label>
                                <input
                                    type="number"
                                    value={evGridSettings.frequency}
                                    onChange={(e) => setEvGridSettings(prev => ({ ...prev, frequency: parseInt(e.target.value) || 120 }))}
                                    className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                />
                            </div>

                            {/* Summary */}
                            <div className="text-xs bg-secondary/50 rounded p-2 space-y-1">
                                <div>• {evGridSettings.levels * 2} orders ({evGridSettings.levels} buy, {evGridSettings.levels} sell)</div>
                                <div>• Total size: {(evGridSettings.sizePerLevel * evGridSettings.levels * 2).toFixed(4)} {uiName}</div>
                                <div>• Range: ±{evGridSettings.isPercent ? `${evGridSettings.basePercentDistance * evGridSettings.levels}%` : `${evGridSettings.baseTickDistance * evGridSettings.levels} ticks`}</div>
                            </div>

                            {/* Start EV Grid Button */}
                            <button
                                onClick={() => {
                                    if (readyState !== 'ready') { handleTradeAction(); return }
                                    handleSubmitOrder()
                                }}
                                disabled={readyState === 'ready' && (isSubmitting || !orderClient || evGridSettings.sizePerLevel <= 0)}
                                className={cn(
                                    "w-full py-3.5 rounded-md font-bold text-sm btn-layered mt-2 uppercase tracking-wide transition-opacity",
                                    readyState !== 'ready'
                                        ? "bg-primary/10 text-primary border-primary/50 hover:bg-primary/20"
                                        : side === 'long'
                                            ? "bg-trade-green/10 text-trade-green border-trade-green/50 hover:bg-trade-green/20"
                                            : "bg-trade-red/10 text-trade-red border-trade-red/50 hover:bg-trade-red/20",
                                    readyState === 'ready' && (isSubmitting || !orderClient || evGridSettings.sizePerLevel <= 0) && "opacity-50 cursor-not-allowed"
                                )}
                            >
                                {readyState === 'not_logged_in' ? 'Login to Trade' :
                                 readyState === 'needs_setup' ? 'Enable Trading' :
                                 isSubmitting ? 'Starting...' : 'Start EV Grid'}
                            </button>
                        </div>
                    </div>
    )
}
