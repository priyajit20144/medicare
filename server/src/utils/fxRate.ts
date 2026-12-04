import { getRozoBackendConfig } from '../config/rozo';

export interface InrUsdRateQuote {
  inrPerUsd: number;
  rateSource: 'open_er_api' | 'exchangerate_fun' | 'fallback_env';
  fetchedAt: Date;
}

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache to prevent external rate-limit spikes
let cachedRate: { quote: InrUsdRateQuote; expiresAtMs: number } | null = null;

async function fetchJsonWithTimeout(url: string, timeoutMs = 4000): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function clearFxRateCacheForTests(): void {
  cachedRate = null;
}

/**
 * Fetches live INR-per-USD exchange rate from reliable public FX feeds with
 * short-TTL caching and explicit fallback when offline.
 */
export async function getInrPerUsdRate(): Promise<InrUsdRateQuote> {
  const nowMs = Date.now();
  if (cachedRate && cachedRate.expiresAtMs > nowMs) {
    return cachedRate.quote;
  }

  // Primary: open.er-api.com
  try {
    const data = await fetchJsonWithTimeout('https://open.er-api.com/v6/latest/USD');
    const rate = Number(data?.rates?.INR);
    if (data?.result === 'success' && Number.isFinite(rate) && rate > 1) {
      const quote: InrUsdRateQuote = {
        inrPerUsd: rate,
        rateSource: 'open_er_api',
        fetchedAt: new Date(),
      };
      cachedRate = { quote, expiresAtMs: nowMs + CACHE_TTL_MS };
      return quote;
    }
  } catch {
    // Fall through to backup provider
  }

  // Backup: api.exchangerate.fun
  try {
    const data = await fetchJsonWithTimeout('https://api.exchangerate.fun/latest?base=USD');
    const rate = Number(data?.rates?.INR);
    if (Number.isFinite(rate) && rate > 1) {
      const quote: InrUsdRateQuote = {
        inrPerUsd: rate,
        rateSource: 'exchangerate_fun',
        fetchedAt: new Date(),
      };
      cachedRate = { quote, expiresAtMs: nowMs + CACHE_TTL_MS };
      return quote;
    }
  } catch {
    // Fall through to configured fallback
  }

  const cfg = getRozoBackendConfig();
  return {
    inrPerUsd: cfg.inrPerUsdFallback,
    rateSource: 'fallback_env',
    fetchedAt: new Date(),
  };
}

/**
 * Converts an INR total into a fixed-precision USDC decimal string (6 decimals max).
 */
export function convertInrToUsdcQuote(
  amountInr: number,
  inrPerUsd: number,
  decimals = 6
): { quotedUsdcAmount: string; quotedUsdcNumeric: number } {
  if (!Number.isFinite(amountInr) || amountInr <= 0) {
    throw new Error('Order total must be greater than zero to compute a USDC quote.');
  }
  if (!Number.isFinite(inrPerUsd) || inrPerUsd <= 0) {
    throw new Error('Invalid INR/USD exchange rate.');
  }

  const clampedDecimals = Math.min(Math.max(decimals, 2), 6);
  const factor = 10 ** clampedDecimals;
  // Round up smallest unit safely so merchant payout never under-settles INR value
  const rawUsdc = amountInr / inrPerUsd;
  const ceiled = Math.ceil(rawUsdc * factor) / factor;
  const quotedUsdcAmount = ceiled.toFixed(clampedDecimals);

  return {
    quotedUsdcAmount,
    quotedUsdcNumeric: Number(quotedUsdcAmount),
  };
}

