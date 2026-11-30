import type { BotCommand, CommandResult } from '@/types/bot-commands'
import type { CommandContext } from './types'
import { executeTradingCommand } from './execution'
import { executeQueryCommand } from './queries'
import { executeAutomationCommand } from './automation'

export async function dispatchBotCommand(command: BotCommand, context: CommandContext): Promise<CommandResult> {
    try {
        for (const handler of [executeTradingCommand, executeQueryCommand, executeAutomationCommand]) {
            const result = await handler(command, context)
            if (result !== undefined) return result
        }
        return {success:false,error:`Unknown command type: ${command.command_type}`}
    } catch (error) {
        console.error('[BotListener] Command execution error:', error)
        return {success:false,error:error instanceof Error ? error.message : 'Execution failed'}
    }
}
