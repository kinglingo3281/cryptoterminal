'use client'

/**
 * Bot Command Listener Hook
 * Listens for commands from Clawdbot via Supabase Realtime
 * Executes trades locally in browser with user's keys
 */

import { useEffect, useCallback, useRef } from 'react'
import { dispatchBotCommand } from '@/services/botCommands/dispatch'
import { getBrowserSupabaseClient } from '@/lib/supabaseBrowserClient'
import { useQuickTrade } from '@/hooks/useQuickTrade'
import { useUserStore } from '@/store/useUserStore'
import { useSSEData } from '@/providers/SSEProvider'
import { HyperliquidOrderClient } from '@/services/HyperliquidOrderClient'
import { ChaseService } from '@/services/ChaseService'
import { GridStrategyService } from '@/services/GridStrategyService'
import type { BotCommand, CommandResult } from '@/types/bot-commands'
import type { ChaseSettings } from '@/types/chase'

const LOG_BOT_LISTENER = false

const log = (...args: unknown[]) => {
  if (LOG_BOT_LISTENER) {
    console.log(...args)
  }
}

export function useBotCommandListener() {
  const { executeQuickTrade, isReady } = useQuickTrade()
  const { apiKeys, user } = useUserStore()
  const { allTrades } = useSSEData()
  const orderClientRef = useRef<HyperliquidOrderClient | null>(null)
  const chaseServiceRef = useRef<ChaseService | null>(null)
  const gridServiceRef = useRef<GridStrategyService | null>(null)
  const supabaseRef = useRef<import('@supabase/supabase-js').SupabaseClient | null>(null)

  // Initialize order client for direct orders
  useEffect(() => {
    if (!apiKeys?.hyperliquid?.apiKey) {
      orderClientRef.current = null
      return
    }

    let cancelled = false
    const client = new HyperliquidOrderClient()
    client.initialize(apiKeys.hyperliquid.apiKey).then(ready => {
      if (cancelled || !ready) return
      orderClientRef.current = client
      
      // Initialize chase service
      chaseServiceRef.current = new ChaseService(client)
      
      // Initialize grid service (needs chase tracker functions)
      const chaseTracker = {
        startChase: async (orderId: string, orderData: import('@/types/positions').Order, settings: ChaseSettings) => {
          return chaseServiceRef.current?.startChase(orderId, orderData, settings)
        },
        stopChase: async (chaseId: string) => {
          return chaseServiceRef.current?.stopChase(chaseId, 'bot_stopped')
        }
      }
      gridServiceRef.current = new GridStrategyService(client, chaseTracker)
      
      log('[BotListener] Order client, Chase service, and Grid service initialized')
    }).catch(error => console.error('[BotListener] Client initialization failed:', error))

    return () => {
      cancelled = true
      if (chaseServiceRef.current) {
        chaseServiceRef.current.cleanup()
        chaseServiceRef.current = null
      }
      gridServiceRef.current = null
      orderClientRef.current = null
    }
  }, [apiKeys?.hyperliquid?.apiKey])

  // Update command status in Supabase
  const updateCommandStatus = useCallback(async (
    commandId: string, 
    status: 'received' | 'executed' | 'failed',
    result?: CommandResult
  ) => {
    if (!supabaseRef.current) return

    try {
      await supabaseRef.current
        .from('bot_commands')
        .update({ 
          status, 
          result,
          executed_at: status === 'executed' || status === 'failed' ? new Date().toISOString() : null
        })
        .eq('id', commandId)
    } catch (error) {
      console.error('[BotListener] Failed to update command status:', error)
    }
  }, [])

  // Domain handlers contain order, query and automation logic; the hook owns subscriptions.
  const executeCommand = useCallback((command: BotCommand) => dispatchBotCommand(command, {
    executeQuickTrade, allTrades, user, apiKeys, orderClientRef, chaseServiceRef, gridServiceRef, log
  }), [executeQuickTrade, allTrades, user, apiKeys])

  // Handle incoming command
  const handleCommand = useCallback(async (command: BotCommand) => {
    log('[BotListener] Received command:', command.id, command.command_type)

    // Mark as received
    await updateCommandStatus(command.id, 'received')

    // Execute
    const result = await executeCommand(command)

    // Update status
    await updateCommandStatus(
      command.id, 
      result.success ? 'executed' : 'failed',
      result
    )

    log('[BotListener] Command result:', result)
  }, [executeCommand, updateCommandStatus])

  // Subscribe to Supabase Realtime
  useEffect(() => {
    if (!user?.privy_id || !apiKeys?.hyperliquid?.apiKey) {
      log('[BotListener] Not ready - missing user or API key')
      return
    }

    // Create Supabase client
    const supabase = getBrowserSupabaseClient()
    supabaseRef.current = supabase

    log('[BotListener] Subscribing to bot_commands for user:', user.privy_id)

    // Subscribe to new commands for this user
    const channel = supabase
      .channel('bot_commands')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'bot_commands',
          filter: `user_id=eq.${user.privy_id}`
        },
        (payload) => {
          const command = payload.new as BotCommand
          if (command.status === 'pending') {
            handleCommand(command)
          }
        }
      )
      .subscribe((status) => {
        log('[BotListener] Subscription status:', status)
      })

    // Also check for any pending commands on load
    const checkPendingCommands = async () => {
      const { data: pending } = await supabase
        .from('bot_commands')
        .select('*')
        .eq('user_id', user.privy_id)
        .eq('status', 'pending')
        .order('created_at', { ascending: true })

      if (pending && pending.length > 0) {
        log('[BotListener] Found pending commands:', pending.length)
        for (const cmd of pending) {
          await handleCommand(cmd)
        }
      }
    }

    checkPendingCommands()

    return () => {
      log('[BotListener] Unsubscribing')
      supabase.removeChannel(channel)
    }
  }, [user?.privy_id, apiKeys?.hyperliquid?.apiKey, handleCommand])

  return {
    isListening: !!user?.privy_id && !!apiKeys?.hyperliquid?.apiKey,
    isReady
  }
}
