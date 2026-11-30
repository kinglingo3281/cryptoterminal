import type { BotCommand, CommandResult } from '@/types/bot-commands'
import type { useQuickTrade } from '@/hooks/useQuickTrade'
import type { useUserStore } from '@/store/useUserStore'
import type { TradeSignal } from '@/hooks/useTradeDataManager'
import type { HyperliquidOrderClient } from '@/services/HyperliquidOrderClient'
import type { ChaseService } from '@/services/ChaseService'
import type { GridStrategyService } from '@/services/GridStrategyService'

export type CommandContext = {
    executeQuickTrade: ReturnType<typeof useQuickTrade>['executeQuickTrade']
    allTrades: TradeSignal[]
    user: ReturnType<typeof useUserStore.getState>['user']
    apiKeys: ReturnType<typeof useUserStore.getState>['apiKeys']
    orderClientRef: {current: HyperliquidOrderClient | null}
    chaseServiceRef: {current: ChaseService | null}
    gridServiceRef: {current: GridStrategyService | null}
    log: (...args: unknown[]) => void
}
export type CommandHandler = (command: BotCommand, context: CommandContext) => Promise<CommandResult | undefined>
