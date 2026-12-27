"use client"

import { useHydrated } from '@/hooks/useHydrated';
import { usePositionsPolling } from '@/hooks/usePositionsPolling';
import { useUserStore } from '@/store/useUserStore';

interface PositionsProviderProps {
  children: React.ReactNode;
}

export function PositionsProvider({ children }: PositionsProviderProps) {
  const { user, apiKeys } = useUserStore();
  const hydrated = useHydrated();
  
  // Extract user wallet address
  const userAddress = user?.wallet_address || null;
  
  // Check if user has any API keys (trading credentials)
  const hasApiKeys = !!(apiKeys && Object.keys(apiKeys).length > 0);
  
  const remoteNodeUrl = hydrated && localStorage.getItem('useRemoteNode') === 'true'
    ? localStorage.getItem('remoteNodeUrl') : null;
  
  // Start polling only when user has wallet address AND API keys
  usePositionsPolling({
    userAddress,
    remoteNodeUrl,
    enabled: !!userAddress && hasApiKeys
  });
  
  return <>{children}</>;
}
