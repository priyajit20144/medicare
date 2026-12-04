import {
  base,
  getChainById,
  type Chain,
} from '@rozoai/intent-common/dist/chain';
import {
  baseUSDC,
  getKnownToken,
  normalizeTokenAddress,
  supportedPayoutTokens,
  supportedTokens,
  TokenSymbol,
  type Token,
} from '@rozoai/intent-common/dist/token';
import type { ApiVersion } from '@rozoai/intent-common/dist/api/base';
import { getAddress, isAddress } from 'viem';

export interface RozoSettlementRoute {
  chain: Chain;
  chainId: number;
  token: Token;
  tokenAddress: string;
  symbol: string;
  decimals: number;
}

const rawEnv: Record<string, string | undefined> =
  typeof import.meta !== 'undefined' && (import.meta as any).env
    ? ((import.meta as any).env as Record<string, string | undefined>)
    : {};

export const ROZO_SANDBOX_APP_ID = 'rozoSandbox';
export const ROZO_DEFAULT_SETTLEMENT_CHAIN_ID = base.chainId; // 8453
export const ROZO_DEFAULT_SETTLEMENT_TOKEN_ADDRESS = baseUSDC.token; // 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913

function parseBooleanEnv(value: string | undefined, fallback: boolean): boolean {
  if (value == null || value.trim() === '') return fallback;
  return value.trim().toLowerCase() === 'true';
}

function parseIntEnv(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isSdkPayoutSupported(chainId: number, tokenAddress: string): Token | undefined {
  const tokensForChain = supportedPayoutTokens.get(chainId);
  if (!tokensForChain || tokensForChain.length === 0) return undefined;
  const normalizedTarget = normalizeTokenAddress(chainId, tokenAddress);
  return tokensForChain.find(
    (entry) => normalizeTokenAddress(chainId, entry.token) === normalizedTarget
  );
}

/**
 * Parses merchant-allowlisted settlement routes from VITE_ROZO_ALLOWED_SETTLEMENT_ROUTES
 * (`"chainId:tokenAddress,..."`) and intersects them with @rozoai/intent-common's
 * SDK-supported payout matrix. Defaults strictly to Base (8453) USDC.
 */
export function parseAllowedSettlementRoutes(
  rawRoutes: string | undefined
): RozoSettlementRoute[] {
  const defaultRouteKey = `${ROZO_DEFAULT_SETTLEMENT_CHAIN_ID}:${ROZO_DEFAULT_SETTLEMENT_TOKEN_ADDRESS}`;
  const entries = (rawRoutes && rawRoutes.trim() ? rawRoutes : defaultRouteKey)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  const resolved: RozoSettlementRoute[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const colonIdx = entry.indexOf(':');
    if (colonIdx === -1) continue;
    const chainId = Number.parseInt(entry.slice(0, colonIdx).trim(), 10);
    const tokenRaw = entry.slice(colonIdx + 1).trim();
    if (!Number.isFinite(chainId) || !tokenRaw) continue;

    const matchedToken = isSdkPayoutSupported(chainId, tokenRaw);
    if (!matchedToken) continue;

    let chain: Chain;
    try {
      chain = getChainById(chainId);
    } catch {
      continue;
    }

    const dedupeKey = `${chainId}:${normalizeTokenAddress(chainId, matchedToken.token)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    resolved.push({
      chain,
      chainId,
      token: matchedToken,
      tokenAddress: matchedToken.token,
      symbol: matchedToken.symbol,
      decimals: matchedToken.decimals,
    });
  }

  if (resolved.length === 0) {
    resolved.push({
      chain: base,
      chainId: base.chainId,
      token: baseUSDC,
      tokenAddress: baseUSDC.token,
      symbol: baseUSDC.symbol,
      decimals: baseUSDC.decimals,
    });
  }

  return resolved;
}

/**
 * Parses optional merchant-allowed source pay-in chain IDs from VITE_ROZO_ALLOWED_PAYIN_CHAINS,
 * intersecting strictly with chains supported by @rozoai/intent-common.
 */
export function parseAllowedPayinChains(rawChains: string | undefined): number[] | undefined {
  if (!rawChains || !rawChains.trim()) return undefined;
  const ids = rawChains
    .split(',')
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((id) => Number.isFinite(id) && supportedTokens.has(id));

  return ids.length > 0 ? Array.from(new Set(ids)) : undefined;
}

export function normalizeRecipientAddress(chain: Chain, rawAddress: string | undefined): string {
  const trimmed = (rawAddress || '').trim();
  if (!trimmed) return '';
  if (chain.type === 'evm') {
    return isAddress(trimmed) ? getAddress(trimmed) : '';
  }
  return trimmed;
}

const allowedSettlementRoutes = parseAllowedSettlementRoutes(
  rawEnv.VITE_ROZO_ALLOWED_SETTLEMENT_ROUTES
);

const requestedChainId = parseIntEnv(
  rawEnv.VITE_ROZO_SETTLEMENT_CHAIN_ID,
  ROZO_DEFAULT_SETTLEMENT_CHAIN_ID
);
const requestedTokenAddress = (
  rawEnv.VITE_ROZO_SETTLEMENT_TOKEN || ROZO_DEFAULT_SETTLEMENT_TOKEN_ADDRESS
).trim();

/**
 * Resolves a requested settlement route only if BOTH the ROZO SDK and the
 * merchant account allowlist permit it; falls back safely to the first
 * merchant-allowed Base/SDK route.
 */
export function resolveRozoSettlementRoute(
  chainId: number = requestedChainId,
  tokenAddress: string = requestedTokenAddress
): RozoSettlementRoute {
  const normalizedToken = normalizeTokenAddress(chainId, tokenAddress);
  const allowedMatch = allowedSettlementRoutes.find(
    (route) =>
      route.chainId === chainId &&
      normalizeTokenAddress(route.chainId, route.tokenAddress) === normalizedToken
  );
  if (allowedMatch) {
    return allowedMatch;
  }

  // Fallback to primary allowlisted route (Base USDC by default)
  const baseDefault =
    allowedSettlementRoutes.find(
      (r) =>
        r.chainId === ROZO_DEFAULT_SETTLEMENT_CHAIN_ID &&
        normalizeTokenAddress(r.chainId, r.tokenAddress) ===
          normalizeTokenAddress(r.chainId, ROZO_DEFAULT_SETTLEMENT_TOKEN_ADDRESS)
    ) || allowedSettlementRoutes[0];

  return baseDefault;
}

const activeSettlementRoute = resolveRozoSettlementRoute();
const apiVersionEnv: ApiVersion = rawEnv.VITE_ROZO_API_VERSION === 'v1' ? 'v1' : 'v2';

export const rozoClientConfig = {
  appId: (rawEnv.VITE_ROZO_APP_ID || '').trim() || ROZO_SANDBOX_APP_ID,
  isSandboxAppId: !rawEnv.VITE_ROZO_APP_ID || rawEnv.VITE_ROZO_APP_ID.trim() === ROZO_SANDBOX_APP_ID,
  appName: (rawEnv.VITE_ROZO_APP_NAME || '').trim() || 'Medicare Pharmacy',
  appDescription:
    (rawEnv.VITE_ROZO_APP_DESCRIPTION || '').trim() ||
    'Trusted online pharmacy, prescriptions, and clinical healthcare payments.',
  appUrl:
    (rawEnv.VITE_ROZO_APP_URL || '').trim() ||
    (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'),
  merchantAddress: normalizeRecipientAddress(
    activeSettlementRoute.chain,
    rawEnv.VITE_ROZO_MERCHANT_ADDRESS
  ),
  settlementRoute: activeSettlementRoute,
  allowedSettlementRoutes,
  allowedPayinChains: parseAllowedPayinChains(rawEnv.VITE_ROZO_ALLOWED_PAYIN_CHAINS),
  apiVersion: apiVersionEnv,
  payApiUrl: (rawEnv.VITE_ROZO_PAY_API_URL || '').trim() || undefined,
  baseRpcUrl: (rawEnv.VITE_ROZO_BASE_RPC_URL || '').trim() || undefined,
  debugMode: parseBooleanEnv(rawEnv.VITE_ROZO_DEBUG, false),
  telemetry: parseBooleanEnv(rawEnv.VITE_ROZO_TELEMETRY, true),
};

export function isRozoClientConfigured(): boolean {
  return Boolean(
    rozoClientConfig.appId &&
      rozoClientConfig.merchantAddress &&
      getKnownToken(
        rozoClientConfig.settlementRoute.chainId,
        rozoClientConfig.settlementRoute.tokenAddress
      )
  );
}

/**
 * Returns supported source pay-in tokens filtered by merchant-allowed pay-in chains
 * (if configured) so callers never advertise unsupported routes.
 */
export function getAllowedRozoPayinTokens(): Token[] {
  const chainFilter = rozoClientConfig.allowedPayinChains;
  const result: Token[] = [];
  for (const [chainId, tokens] of supportedTokens.entries()) {
    if (chainFilter && !chainFilter.includes(chainId)) continue;
    result.push(...tokens);
  }
  return result;
}

export interface CryptoPaymentTokenOption {
  symbol: TokenSymbol;
  label: string;
  badge: string;
  description: string;
  chainsCount: number;
  isDefault: boolean;
}

/**
 * Computes selectable cryptocurrency pay-in options strictly permitted by
 * both the installed @rozoai/intent-common SDK matrix and merchant configuration.
 */
export function getSupportedCryptoPaymentOptions(
  allowedPayinChainIds: number[] | null | undefined = rozoClientConfig.allowedPayinChains,
  allowedSettlementRoutes: Array<{ symbol: string }> = rozoClientConfig.allowedSettlementRoutes
): CryptoPaymentTokenOption[] {
  const payinTokens: Token[] = [];
  for (const [chainId, tokens] of supportedTokens.entries()) {
    if (allowedPayinChainIds && allowedPayinChainIds.length > 0 && !allowedPayinChainIds.includes(chainId)) {
      continue;
    }
    payinTokens.push(...tokens);
  }

  const chainsBySymbol = new Map<string, Set<number>>();
  for (const t of payinTokens) {
    const upper = t.symbol.toUpperCase();
    if (!chainsBySymbol.has(upper)) chainsBySymbol.set(upper, new Set());
    chainsBySymbol.get(upper)!.add(t.chainId);
  }

  const options: CryptoPaymentTokenOption[] = [];

  if (chainsBySymbol.has('USDC')) {
    options.push({
      symbol: TokenSymbol.USDC,
      label: 'USDC (USD Coin)',
      badge: 'Recommended • Base Ready',
      description: 'Lowest-fee 1:1 USD stablecoin payment with instant Base USDC settlement.',
      chainsCount: chainsBySymbol.get('USDC')!.size,
      isDefault: true,
    });
  }

  if (chainsBySymbol.has('USDT')) {
    options.push({
      symbol: TokenSymbol.USDT,
      label: 'USDT (Tether)',
      badge: 'Multi-Chain',
      description: 'Pay with USDT across supported networks; settles in USDC on Base.',
      chainsCount: chainsBySymbol.get('USDT')!.size,
      isDefault: false,
    });
  }

  // Expose other SDK tokens ONLY when merchant settlement routes also permit them
  const merchantSettlementSymbols = new Set(
    allowedSettlementRoutes.map((r) => r.symbol.toUpperCase())
  );

  if (chainsBySymbol.has('EURC') && merchantSettlementSymbols.has('EURC')) {
    options.push({
      symbol: TokenSymbol.EURC,
      label: 'EURC (Euro Coin)',
      badge: 'Merchant Enabled',
      description: 'Pay with EURC on Base or Stellar through ROZO intent routing.',
      chainsCount: chainsBySymbol.get('EURC')!.size,
      isDefault: false,
    });
  }

  if (chainsBySymbol.has('USDT0') && merchantSettlementSymbols.has('USDT0')) {
    options.push({
      symbol: TokenSymbol.USDT0,
      label: 'USDT0',
      badge: 'Merchant Enabled',
      description: 'Pay using USDT0 when enabled by merchant route configuration.',
      chainsCount: chainsBySymbol.get('USDT0')!.size,
      isDefault: false,
    });
  }

  if (options.length === 0) {
    options.push({
      symbol: TokenSymbol.USDC,
      label: 'USDC (Base Network)',
      badge: 'Base • Chain 8453',
      description: 'Default Base (Chain ID 8453) USDC settlement route.',
      chainsCount: 1,
      isDefault: true,
    });
  }

  return options;
}

export function getChainDisplayName(chainId?: number | null): string {
  if (!chainId) return 'Blockchain';
  try {
    return getChainById(chainId).name || `Chain ${chainId}`;
  } catch {
    const fallback: Record<number, string> = {
      8453: 'Base',
      1: 'Ethereum',
      137: 'Polygon',
      42161: 'Arbitrum',
      56: 'BNB Smart Chain',
      10: 'Optimism',
      900: 'Solana',
      1500: 'Stellar',
    };
    return fallback[chainId] || `Chain ${chainId}`;
  }
}

export function getBlockExplorerTxUrl(chainId?: number | null, txHash?: string | null): string | null {
  const hash = (txHash || '').trim();
  if (!hash) return null;
  switch (chainId) {
    case 8453:
      return `https://basescan.org/tx/${hash}`;
    case 1:
      return `https://etherscan.io/tx/${hash}`;
    case 137:
      return `https://polygonscan.com/tx/${hash}`;
    case 42161:
      return `https://arbiscan.io/tx/${hash}`;
    case 56:
      return `https://bscscan.com/tx/${hash}`;
    case 10:
      return `https://optimistic.etherscan.io/tx/${hash}`;
    case 43114:
      return `https://snowtrace.io/tx/${hash}`;
    case 900:
      return `https://solscan.io/tx/${hash}`;
    case 1500:
      return `https://stellar.expert/explorer/public/tx/${hash}`;
    default:
      return `https://basescan.org/tx/${hash}`;
  }
}

