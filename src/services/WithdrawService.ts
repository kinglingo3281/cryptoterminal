import { errorMessage, errorCode } from '@/utils/errorMessage'
import * as hl from '@nktkas/hyperliquid'
import type { WalletClient } from 'viem'

export class WithdrawService {
  /**
   * Withdraw USDC from Hyperliquid to Arbitrum
   * Uses the HL exchange API withdraw3 (L1 signed action)
   * @param walletClient - Viem wallet client
   * @param amount - Amount in USD (e.g., 100.5 for $100.50)
   * @returns Success status
   */
  static async withdrawFromHyperliquid(
    walletClient: WalletClient,
    amount: number
  ): Promise<{
    success: boolean
    error?: string
  }> {
    try {
      console.log('[Withdraw] Starting withdrawal for:', amount, 'USDC')

      if (!walletClient.account) {
        return { success: false, error: 'No wallet account found' }
      }

      const userAddress = walletClient.account.address
      console.log('[Withdraw] Destination:', userAddress)

      // Create HTTP transport for Hyperliquid
      const transport = new hl.HttpTransport({ isTestnet: false })

      // Create ExchangeClient with user's wallet (signs the EIP-712 withdrawal request)
      const hlClient = new hl.ExchangeClient({
        transport,
        wallet: walletClient as unknown as import('@/types/exchange').ExchangeWallet
      })

      // Initiate withdrawal - sends USDC back to user's Arbitrum address
      const response = await hlClient.withdraw3({
        destination: userAddress,
        amount: amount.toString()
      })

      console.log('[Withdraw] Response:', response)

      const responseData = response

      if (responseData && responseData.status === 'ok') {
        return { success: true }
      } else {
        return {
          success: false,
          error: 'Withdrawal failed'
        }
      }
    } catch (error) {
      console.error('[Withdraw] Error:', error)

      let errorMsg = 'Withdrawal failed'

      if (errorMessage(error)?.includes('User rejected') || errorCode(error) === 4001) {
        errorMsg = 'Transaction rejected by user'
      } else if (errorMessage(error)?.includes('insufficient')) {
        errorMsg = 'Insufficient balance for withdrawal'
      } else if (errorMessage(error)) {
        errorMsg = errorMessage(error)
      }

      return {
        success: false,
        error: errorMsg
      }
    }
  }
}
