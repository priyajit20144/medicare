import { getDefaultConfig } from '@rozoai/intent-pay';
import { base } from '@rozoai/intent-common/dist/chain';
import { createConfig, http } from 'wagmi';
import { rozoClientConfig } from './rozo';

/**
 * Creates Wagmi configuration using @rozoai/intent-pay's `getDefaultConfig` helper
 * so all SDK REQUIRED_CHAINS (including Base Chain ID 8453) are registered cleanly.
 */
export function createMedicareWagmiConfig() {
  return createConfig(
    getDefaultConfig({
      appName: rozoClientConfig.appName,
      appDescription: rozoClientConfig.appDescription,
      appUrl: rozoClientConfig.appUrl,
      ssr: false,
      ...(rozoClientConfig.baseRpcUrl
        ? {
            transports: {
              [base.chainId]: http(rozoClientConfig.baseRpcUrl),
            },
          }
        : {}),
    })
  );
}

