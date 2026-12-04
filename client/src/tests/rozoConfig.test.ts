import { describe, it, expect } from 'vitest';
import { base } from '@rozoai/intent-common/dist/chain';
import { baseUSDC, polygonUSDC } from '@rozoai/intent-common/dist/token';
import {
  ROZO_DEFAULT_SETTLEMENT_CHAIN_ID,
  ROZO_DEFAULT_SETTLEMENT_TOKEN_ADDRESS,
  parseAllowedPayinChains,
  parseAllowedSettlementRoutes,
  resolveRozoSettlementRoute,
  rozoClientConfig,
} from '../config/rozo';

describe('ROZO Intent Pay Client Configuration', () => {
  it('defaults initial settlement route to Base (Chain ID 8453) USDC', () => {
    expect(ROZO_DEFAULT_SETTLEMENT_CHAIN_ID).toBe(base.chainId);
    expect(ROZO_DEFAULT_SETTLEMENT_CHAIN_ID).toBe(8453);
    expect(ROZO_DEFAULT_SETTLEMENT_TOKEN_ADDRESS).toBe(baseUSDC.token);
    expect(rozoClientConfig.settlementRoute.chainId).toBe(8453);
    expect(rozoClientConfig.settlementRoute.symbol).toBe('USDC');
    expect(rozoClientConfig.appId).toBeTruthy();
  });

  it('allows additional SDK-supported payout routes only when explicitly allowlisted and supported', () => {
    const routes = parseAllowedSettlementRoutes(
      `8453:${baseUSDC.token},137:${polygonUSDC.token},999999:0x0000000000000000000000000000000000000000`
    );
    expect(routes.map((r) => `${r.chainId}:${r.symbol}`)).toEqual(['8453:USDC', '137:USDC']);
  });

  it('rejects unallowlisted or unsupported settlement routes and falls back to Base USDC', () => {
    const resolved = resolveRozoSettlementRoute(999999, '0x0000000000000000000000000000000000000000');
    expect(resolved.chainId).toBe(8453);
    expect(resolved.tokenAddress).toBe(baseUSDC.token);
  });

  it('intersects allowed pay-in chains against SDK supportedTokens', () => {
    const parsed = parseAllowedPayinChains('8453,137,999999');
    expect(parsed).toEqual([8453, 137]);
  });
});

