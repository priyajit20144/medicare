import React, { useState } from 'react';
import { RozoPayProvider } from '@rozoai/intent-pay';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { rozoClientConfig } from '../config/rozo';
import { createMedicareWagmiConfig } from '../config/rozoWagmi';

export interface RozoWeb3ProviderProps {
  children: React.ReactNode;
  queryClient: QueryClient;
}

/**
 * Root Web3 + TanStack Query + ROZO Intent Pay provider setup matching
 * @rozoai/intent-pay documentation while sharing Medicare's single QueryClient.
 */
export const RozoWeb3Provider: React.FC<RozoWeb3ProviderProps> = ({
  children,
  queryClient,
}) => {
  const [wagmiConfig] = useState(() => createMedicareWagmiConfig());

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RozoPayProvider
          theme="soft"
          mode="light"
          apiVersion={rozoClientConfig.apiVersion}
          payApiUrl={rozoClientConfig.payApiUrl}
          debugMode={rozoClientConfig.debugMode}
          telemetry={rozoClientConfig.telemetry}
          options={{
            avoidLayoutShift: true,
            bufferPolyfill: true,
            enforceSupportedChains: false,
          }}
        >
          {children}
        </RozoPayProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
};

