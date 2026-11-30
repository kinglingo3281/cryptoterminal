"use client"

import type { Dispatch, SetStateAction } from "react"
import { cn } from "@/lib/utils"
import type { ChaseSettings } from "@/types/chase"

interface Props {
    tickSize: number
    currentPrice: number
    chaseSettings: ChaseSettings
    setChaseSettings: Dispatch<SetStateAction<ChaseSettings>>
    chasePrice: string
    setChasePrice: Dispatch<SetStateAction<string>>
    reduceOnly: boolean
    setReduceOnly: Dispatch<SetStateAction<boolean>>
}

export function ChaseSettingsPanel({tickSize,currentPrice,chaseSettings,setChaseSettings,chasePrice,setChasePrice,reduceOnly,setReduceOnly}: Props) {
    return (
                    <div className="bg-secondary/30 border border-border rounded-lg p-3">
                        <div className="flex items-center justify-between mb-3">
                            <h4 className="text-xs font-medium text-muted-foreground">Chase Settings</h4>
                            <span className="text-xs text-muted-foreground/60 font-mono">
                                1 tick = ${tickSize < 0.01 ? tickSize.toPrecision(2) : tickSize.toFixed(2)}
                            </span>
                        </div>
                        
                        <div className="space-y-3">
                            {/* Tick/Percent Toggle */}
                            <div className="grid grid-cols-2 bg-black/20 rounded-md p-0.5 border border-border/30">
                                <button
                                    onClick={() => setChaseSettings(prev => ({ ...prev, isPercent: false }))}
                                    className={cn("py-1.5 rounded text-xs font-medium transition-all", !chaseSettings.isPercent ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}
                                >
                                    Ticks
                                </button>
                                <button
                                    onClick={() => setChaseSettings(prev => ({ ...prev, isPercent: true }))}
                                    className={cn("py-1.5 rounded text-xs font-medium transition-all", chaseSettings.isPercent ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}
                                >
                                    Percent
                                </button>
                            </div>

                            {/* Distance Input */}
                            <div>
                                <label className="text-xs text-muted-foreground mb-1.5 block">Distance</label>
                                <input
                                    type="number"
                                    value={chaseSettings.isPercent ? chaseSettings.percentDistance : chaseSettings.tickDistance}
                                    onChange={(e) => {
                                        const val = parseFloat(e.target.value) || 0
                                        setChaseSettings(prev => chaseSettings.isPercent ? { ...prev, percentDistance: val } : { ...prev, tickDistance: val })
                                    }}
                                    className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                    placeholder={chaseSettings.isPercent ? "1.0%" : "10 ticks"}
                                />
                            </div>

                            {/* Frequency Range */}
                            <div className="grid grid-cols-2 gap-2">
                                <div>
                                    <label className="text-xs text-muted-foreground mb-1.5 block">Freq Min (s)</label>
                                    <input
                                        type="number"
                                        value={chaseSettings.frequencyRangeMin}
                                        onChange={(e) => setChaseSettings(prev => ({ ...prev, frequencyRangeMin: parseInt(e.target.value) || 5 }))}
                                        className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                    />
                                </div>
                                <div>
                                    <label className="text-xs text-muted-foreground mb-1.5 block">Freq Max (s)</label>
                                    <input
                                        type="number"
                                        value={chaseSettings.frequencyRangeMax}
                                        onChange={(e) => setChaseSettings(prev => ({ ...prev, frequencyRangeMax: parseInt(e.target.value) || 60 }))}
                                        className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                    />
                                </div>
                            </div>

                            {/* Price Input */}
                            <div>
                                <label className="text-xs text-muted-foreground mb-1.5 block">Limit Price (USD)</label>
                                <input
                                    type="number"
                                    value={chasePrice}
                                    onChange={(e) => setChasePrice(e.target.value)}
                                    className="w-full bg-secondary border border-border rounded px-3 py-2 text-sm text-foreground focus:outline-none focus:border-trade-orange"
                                    placeholder={currentPrice > 0 ? currentPrice.toFixed(2) : "0.00"}
                                    step="0.01"
                                />
                            </div>

                            {/* Reduce Only Checkbox */}
                            <div
                                className="flex items-center gap-2 cursor-pointer"
                                onClick={() => setReduceOnly(!reduceOnly)}
                            >
                                <div className={cn(
                                    "h-4 w-4 rounded border flex items-center justify-center transition-colors",
                                    reduceOnly 
                                        ? "border-trade-orange bg-trade-orange" 
                                        : "border-muted-foreground/50 bg-transparent hover:border-foreground"
                                )}>
                                    {reduceOnly && <div className="h-2 w-2 rounded-full bg-white" />}
                                </div>
                                <span className="text-xs text-muted-foreground/80">Reduce Only</span>
                            </div>
                        </div>
                    </div>
    )
}
