import { ENV } from './env';

export type RozoChainType = 'evm' | 'solana' | 'stellar';

export interface RozoPayoutRouteSpec {
  chainId: number;
  chainName: string;
  chainType: RozoChainType;
  tokenAddress: string;
  symbol: string;
  decimals: number;
}

export const ROZO_SANDBOX_APP_ID = 'rozoSandbox';
export const ROZO_BASE_CHAIN_ID = 8453;
export const ROZO_BASE_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

/**
 * Mirrors `@rozoai/intent-common` `supportedPayoutTokens` (v0.1.43).
 * Only routes in this official SDK matrix AND enabled by the merchant's
 * ROZO_ALLOWED_SETTLEMENT_ROUTES configuration may be used for settlement.
 */
export const ROZO_SDK_SUPPORTED_PAYOUT_ROUTES: RozoPayoutRouteSpec[] = [
  {
    chainId: 8453,
    chainName: 'Base',
    chainType: 'evm',
    tokenAddress: ROZO_BASE_USDC_ADDRESS,
    symbol: 'USDC',
    decimals: 6,
  },
  {
    chainId: 8453,
    chainName: 'Base',
    chainType: 'evm',
    tokenAddress: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
    symbol: 'EURC',
    decimals: 6,
  },
  {
    chainId: 42161,
    chainName: 'Arbitrum',
    chainType: 'evm',
    tokenAddress: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
    symbol: 'USDC',
    decimals: 6,
  },
  {
    chainId: 1,
    chainName: 'Ethereum',
    chainType: 'evm',
    tokenAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    symbol: 'USDC',
    decimals: 6,
  },
  {
    chainId: 56,
    chainName: 'BNB',
    chainType: 'evm',
    tokenAddress: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
    symbol: 'USDC',
    decimals: 18,
  },
  {
    chainId: 137,
    chainName: 'Polygon',
    chainType: 'evm',
    tokenAddress: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
    symbol: 'USDC',
    decimals: 6,
  },
  {
    chainId: 999,
    chainName: 'HyperEVM',
    chainType: 'evm',
    tokenAddress: '0xb88339CB7199b77E23DB6E890353E22632Ba630f',
    symbol: 'USDC',
    decimals: 6,
  },
  {
    chainId: 900,
    chainName: 'Solana',
    chainType: 'solana',
    tokenAddress: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    symbol: 'USDC',
    decimals: 6,
  },
  {
    chainId: 1500,
    chainName: 'Stellar',
    chainType: 'stellar',
    tokenAddress: 'USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    symbol: 'USDC',
    decimals: 7,
  },
  {
    chainId: 1500,
    chainName: 'Stellar',
    chainType: 'stellar',
    tokenAddress: 'EURC:GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2',
    symbol: 'EURC',
    decimals: 6,
  },
  {
    chainId: 1500,
    chainName: 'Stellar',
    chainType: 'stellar',
    tokenAddress: 'USDT0:GATISXX6BZ6NC7IKQBY37CJD4SOZL3CYZJWXEDG6JVIY4WBS6KXJHN6Q',
    symbol: 'USDT0',
    decimals: 7,
  },
];

/**
 * Chain IDs accepted for pay-in by `@rozoai/intent-common` `supportedTokens`.
 */
export const ROZO_SDK_SUPPORTED_PAYIN_CHAIN_IDS = new Set<number>([
  42161, // Arbitrum
  8453, // Base
  56, // BSC
  1, // Ethereum
  137, // Polygon
  999, // HyperEVM
  501, // Solana
  900, // Rozo Solana
  1500, // Rozo Stellar
]);

function normalizeTokenKey(chainType: RozoChainType, address: string): string {
  const trimmed = address.trim();
  return chainType === 'evm' ? trimmed.toLowerCase() : trimmed;
}

export function findSdkPayoutRoute(
  chainId: number,
  tokenAddress: string
): RozoPayoutRouteSpec | undefined {
  return ROZO_SDK_SUPPORTED_PAYOUT_ROUTES.find(
    (route) =>
      route.chainId === chainId &&
      normalizeTokenKey(route.chainType, route.tokenAddress) ===
        normalizeTokenKey(route.chainType, tokenAddress)
  );
}

export function parseMerchantAllowedSettlementRoutes(
  rawRoutes: string = ENV.ROZO_ALLOWED_SETTLEMENT_ROUTES
): RozoPayoutRouteSpec[] {
  const defaultSpec = `${ROZO_BASE_CHAIN_ID}:${ROZO_BASE_USDC_ADDRESS}`;
  const rawList = (rawRoutes && rawRoutes.trim() ? rawRoutes : defaultSpec)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const allowed: RozoPayoutRouteSpec[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const colonIdx = item.indexOf(':');
    if (colonIdx === -1) continue;
    const chainId = Number.parseInt(item.slice(0, colonIdx).trim(), 10);
    const tokenAddress = item.slice(colonIdx + 1).trim();
    if (!Number.isFinite(chainId) || !tokenAddress) continue;

    const spec = findSdkPayoutRoute(chainId, tokenAddress);
    if (!spec) continue;

    const key = `${spec.chainId}:${normalizeTokenKey(spec.chainType, spec.tokenAddress)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    allowed.push(spec);
  }

  if (allowed.length === 0) {
    const baseUsdc = findSdkPayoutRoute(ROZO_BASE_CHAIN_ID, ROZO_BASE_USDC_ADDRESS)!;
    allowed.push(baseUsdc);
  }

  return allowed;
}

export function parseMerchantAllowedPayinChains(
  rawChains: string = ENV.ROZO_ALLOWED_PAYIN_CHAINS
): number[] | undefined {
  if (!rawChains || !rawChains.trim()) return undefined;
  const parsed = rawChains
    .split(',')
    .map((id) => Number.parseInt(id.trim(), 10))
    .filter((id) => Number.isFinite(id) && ROZO_SDK_SUPPORTED_PAYIN_CHAIN_IDS.has(id));
  return parsed.length > 0 ? Array.from(new Set(parsed)) : undefined;
}

export function resolveBackendSettlementRoute(
  requestedChainId: number = ENV.ROZO_SETTLEMENT_CHAIN_ID,
  requestedToken: string = ENV.ROZO_SETTLEMENT_TOKEN,
  allowedRoutes: RozoPayoutRouteSpec[] = parseMerchantAllowedSettlementRoutes()
): RozoPayoutRouteSpec {
  const match = allowedRoutes.find(
    (route) =>
      route.chainId === requestedChainId &&
      normalizeTokenKey(route.chainType, route.tokenAddress) ===
        normalizeTokenKey(route.chainType, requestedToken)
  );
  if (match) return match;

  return (
    allowedRoutes.find(
      (route) =>
        route.chainId === ROZO_BASE_CHAIN_ID &&
        normalizeTokenKey(route.chainType, route.tokenAddress) ===
          normalizeTokenKey('evm', ROZO_BASE_USDC_ADDRESS)
    ) || allowedRoutes[0]
  );
}

export function getRozoBackendConfig() {
  const allowedSettlementRoutes = parseMerchantAllowedSettlementRoutes();
  const settlementRoute = resolveBackendSettlementRoute(
    ENV.ROZO_SETTLEMENT_CHAIN_ID,
    ENV.ROZO_SETTLEMENT_TOKEN,
    allowedSettlementRoutes
  );
  const allowedPayinChainIds = parseMerchantAllowedPayinChains();
  const merchantWallet = ENV.ROZO_MERCHANT_WALLET.trim();
  const isSandbox = !ENV.ROZO_APP_ID || ENV.ROZO_APP_ID.trim() === ROZO_SANDBOX_APP_ID;
  const hasApiKey = Boolean(ENV.ROZO_API_KEY.trim());
  const hasWebhookSecret = Boolean(ENV.ROZO_WEBHOOK_SECRET.trim());
  const hasMerchantWallet = Boolean(merchantWallet);

  return {
    apiBaseUrl: ENV.ROZO_API_BASE_URL.replace(/\/$/, ''),
    appId: ENV.ROZO_APP_ID.trim() || ROZO_SANDBOX_APP_ID,
    apiKey: ENV.ROZO_API_KEY.trim(),
    webhookSecret: ENV.ROZO_WEBHOOK_SECRET.trim(),
    merchantWallet,
    settlementRoute,
    allowedSettlementRoutes,
    allowedPayinChainIds,
    webhookToleranceSeconds: Number.isFinite(ENV.ROZO_WEBHOOK_TOLERANCE_SECONDS)
      ? ENV.ROZO_WEBHOOK_TOLERANCE_SECONDS
      : 300,
    inrPerUsdFallback:
      Number.isFinite(ENV.ROZO_INR_PER_USD_FALLBACK) && ENV.ROZO_INR_PER_USD_FALLBACK > 0
        ? ENV.ROZO_INR_PER_USD_FALLBACK
        : 85,
    isSandbox,
    hasApiKey,
    hasWebhookSecret,
    hasMerchantWallet,
    isLiveReady: !isSandbox && hasApiKey && hasWebhookSecret && hasMerchantWallet,
  };
}

/**
 * Returns non-secret ROZO merchant capabilities safe to expose to the client.
 * Never includes `ROZO_API_KEY` or `ROZO_WEBHOOK_SECRET`.
 */
export function getPublicRozoConfig() {
  const cfg = getRozoBackendConfig();
  return {
    appId: cfg.appId,
    isSandbox: cfg.isSandbox,
    configured: cfg.hasMerchantWallet,
    liveReady: cfg.isLiveReady,
    merchantWallet: cfg.merchantWallet || undefined,
    settlementRoute: cfg.settlementRoute,
    allowedSettlementRoutes: cfg.allowedSettlementRoutes,
    allowedPayinChainIds: cfg.allowedPayinChainIds ?? null,
  };
}

