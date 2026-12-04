import crypto from 'crypto';
import { getRozoBackendConfig, RozoPayoutRouteSpec } from '../config/rozo';
import { IPayment, RozoPaymentStatus } from '../models/Payment';
import { IOrder } from '../models/Order';

const ROZO_SANDBOX_PUBLISHABLE_TOKEN = 'sb_publishable_V1FO0c9DkGyLvC_xzxer2A_VW2UOqYB';

export interface RozoRemotePayment {
  id: string;
  appId?: string;
  orderId?: string | null;
  externalId?: string | null;
  status: string;
  errorCode?: string | null;
  type?: string;
  amount?: number | string;
  currency?: string;
  isMerchant?: boolean;
  source?: {
    chainId?: number | string;
    tokenSymbol?: string;
    tokenAddress?: string;
    amount?: string;
    amountReceived?: string;
    receiverAddress?: string;
    senderAddress?: string;
    txHash?: string;
  };
  destination?: {
    chainId?: number | string;
    tokenSymbol?: string;
    tokenAddress?: string;
    amount?: string;
    receiverAddress?: string;
    txHash?: string;
  };
  metadata?: Record<string, any> | null;
  expiresAt?: string;
  source_tx_hash?: string | null;
  destination_tx_hash?: string | null;
}

export class RozoApiError extends Error {
  statusCode: number;
  retryable: boolean;

  constructor(message: string, statusCode = 502, retryable = false) {
    super(message);
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

const TRANSIENT_BOUNCE_CODES = new Set([
  'networkError',
  'providerError',
  'chainUnavailable',
  'serviceMaintenance',
]);

const TERMINAL_BOUNCE_CODES = new Set([
  'invalidRecipient',
  'amountTooLow',
  'amountTooHigh',
  'insufficientLiquidity',
  'missingTrustline',
]);

function buildRozoHeaders(includeApiKey = true): Record<string, string> {
  const cfg = getRozoBackendConfig();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  if (includeApiKey && cfg.apiKey) {
    headers['X-API-Key'] = cfg.apiKey;
  } else if (cfg.isSandbox) {
    headers['Authorization'] = `Bearer ${ROZO_SANDBOX_PUBLISHABLE_TOKEN}`;
  }

  return headers;
}

async function parseRozoResponse(res: Response): Promise<any> {
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const msg =
      json?.error?.message ||
      json?.message ||
      (text || `ROZO API error (${res.status})`);
    const isRetryable = res.status === 429 || res.status >= 500;
    const mappedStatus = res.status >= 400 && res.status < 500 ? 400 : 502;
    throw new RozoApiError(msg, mappedStatus, isRetryable);
  }
  return json;
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastErr: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const delayMs = 200 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err: any) {
      lastErr = err;
      if (attempt < maxRetries) {
        const delayMs = 200 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new RozoApiError(
    lastErr?.message || 'Failed to communicate with ROZO payment API after retries.',
    502,
    true
  );
}

/**
 * Calls ROZO Payment API `POST /` (`https://intentapiv4.rozo.ai/functions/v1/payment-api`)
 * using exact fields documented in apidoc.rozo.ai & `@rozoai/intent-common`.
 */
export async function createRozoRemotePayment(params: {
  orderNumber: string;
  mongoOrderId: string;
  userId: string;
  quotedUsdcAmount: string;
  settlementRoute: RozoPayoutRouteSpec;
  receivingWalletAddress: string;
  title?: string;
  description?: string;
}): Promise<RozoRemotePayment> {
  const cfg = getRozoBackendConfig();

  const body = {
    appId: cfg.appId,
    type: 'exactIn',
    orderId: params.orderNumber,
    source: {
      chainId: params.settlementRoute.chainId,
      tokenSymbol: params.settlementRoute.symbol,
      amount: params.quotedUsdcAmount,
      tokenAddress: params.settlementRoute.tokenAddress,
    },
    destination: {
      chainId: params.settlementRoute.chainId,
      receiverAddress: params.receivingWalletAddress,
      tokenSymbol: params.settlementRoute.symbol,
      amount: params.quotedUsdcAmount,
      tokenAddress: params.settlementRoute.tokenAddress,
    },
    display: {
      currency: 'USD',
      title: params.title || `Medicare Order ${params.orderNumber}`,
      description:
        params.description || `Pharmacy order #${params.orderNumber}`,
    },
    metadata: {
      appId: cfg.appId,
      mongoOrderId: params.mongoOrderId,
      orderNumber: params.orderNumber,
      userId: params.userId,
    },
  };

  const res = await fetchWithRetry(
    cfg.apiBaseUrl,
    {
      method: 'POST',
      headers: buildRozoHeaders(true),
      body: JSON.stringify(body),
    },
    1 // Single retry on POST to avoid duplicate upstream work if slow
  );
  const data = await parseRozoResponse(res);
  if (!data?.id) {
    throw new RozoApiError('ROZO payment API did not return a payment id.', 502);
  }
  return data as RozoRemotePayment;
}

/**
 * Fetches payment details directly from ROZO API (`GET /payments/{paymentId}`).
 */
export async function fetchRozoPaymentById(rozoPaymentId: string): Promise<RozoRemotePayment> {
  const cfg = getRozoBackendConfig();
  const url = `${cfg.apiBaseUrl}/payments/${encodeURIComponent(rozoPaymentId)}`;
  const res = await fetchWithRetry(url, {
    method: 'GET',
    headers: buildRozoHeaders(true),
  });
  return (await parseRozoResponse(res)) as RozoRemotePayment;
}

/**
 * Looks up a payment idempotently by appId & internal orderId (`GET /payments/order/{appId}/{orderId}`).
 */
export async function fetchRozoPaymentByOrderRef(
  appId: string,
  orderRef: string
): Promise<RozoRemotePayment | null> {
  const cfg = getRozoBackendConfig();
  const url = `${cfg.apiBaseUrl}/payments/order/${encodeURIComponent(appId)}/${encodeURIComponent(orderRef)}`;
  const res = await fetchWithRetry(url, {
    method: 'GET',
    headers: buildRozoHeaders(true),
  });
  if (res.status === 404) return null;
  return (await parseRozoResponse(res)) as RozoRemotePayment;
}

export function mapRozoStatusToLocalStatus(rozoStatus?: string): RozoPaymentStatus {
  switch ((rozoStatus || '').toLowerCase()) {
    case 'payment_payout_completed':
    case 'payment_completed':
    case 'payout_completed':
      return 'PAID';
    case 'payment_payin_completed':
    case 'payment_started':
      return 'PROCESSING';
    case 'payment_bounced':
    case 'payment_failed':
      return 'FAILED';
    case 'payment_expired':
      return 'EXPIRED';
    case 'payment_refunded':
      return 'REFUNDED';
    case 'payment_unpaid':
    default:
      return 'PENDING';
  }
}

function normalizeAddr(chainId: number, address?: string | null): string {
  const trimmed = String(address || '').trim();
  if (!trimmed) return '';
  if (![501, 900, 1500, 10001].includes(chainId)) {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

export function isValidDestinationTxHash(chainId: number, txHash?: string | null): boolean {
  const trimmed = String(txHash || '').trim();
  if (!trimmed) return false;
  if (chainId === 501 || chainId === 900) {
    return /^[1-9A-HJ-NP-Za-km-z]{32,128}$/.test(trimmed);
  }
  if (chainId === 1500 || chainId === 10001) {
    return /^[0-9a-fA-F]{64}$/.test(trimmed);
  }
  // EVM 32-byte transaction hash
  return /^0x[0-9a-fA-F]{64}$/.test(trimmed);
}

export interface RozoVerificationOptions {
  expectedRozoPaymentId?: string;
  requireSettlementProof?: boolean;
}

export interface RozoVerificationResult {
  valid: boolean;
  reason?: string;
  observedAmountUsd?: string;
  settlementConfirmed: boolean;
  settlementTxHash?: string;
  paymentTxHash?: string;
  evaluatedStatus: RozoPaymentStatus;
  bounceRecheckNote?: string;
}

/**
 * Production-grade verifier validating all 10 security & settlement invariants:
 * - ROZO payment ID & non-reuse identity
 * - MEDICARE order & customer association
 * - Receiving wallet address
 * - Destination blockchain chain ID
 * - Token contract address & token symbol
 * - Final settlement USDC amount >= locked quote
 * - ROZO application ID
 * - Final destination settlement TX hash before granting PAID status
 * - Lifecycle-aware handling of payin_completed, payout_completed, bounced, expired, refunded
 */
export function verifyRozoPaymentIntegrity(
  remote: RozoRemotePayment,
  localOrder: IOrder,
  localPayment: IPayment,
  options: RozoVerificationOptions = {}
): RozoVerificationResult {
  const fail = (reason: string): RozoVerificationResult => ({
    valid: false,
    reason,
    settlementConfirmed: false,
    evaluatedStatus: localPayment.status,
  });

  // 1. Validate ROZO payment ID
  const remoteId = String(remote?.id || '').trim();
  if (!remoteId) {
    return fail('ROZO payment response is missing a valid payment ID.');
  }
  if (options.expectedRozoPaymentId && remoteId !== options.expectedRozoPaymentId) {
    return fail('ROZO payment ID mismatch against requested payment ID.');
  }
  if (localPayment.rozoPaymentId && remoteId !== localPayment.rozoPaymentId) {
    return fail('ROZO payment ID does not match the payment ID assigned to this order.');
  }

  // 2. Validate ROZO application / merchant association
  if (remote.appId && remote.appId !== localPayment.rozoAppId) {
    return fail(`ROZO appId mismatch (expected ${localPayment.rozoAppId}, got ${remote.appId}).`);
  }
  if (remote.metadata?.appId && String(remote.metadata.appId) !== localPayment.rozoAppId) {
    return fail('ROZO metadata.appId does not match Medicare configured appId.');
  }

  // 3. Strictly validate MEDICARE order association
  const localMongoId = localOrder._id.toString();
  const localOrderNum = localOrder.orderNumber;
  const candidateOrderRefs = [
    remote.orderId,
    remote.externalId,
    remote.metadata?.mongoOrderId,
    remote.metadata?.orderNumber,
    remote.metadata?.externalId,
  ]
    .map((v) => (v ? String(v).trim() : ''))
    .filter(Boolean);

  if (candidateOrderRefs.length === 0) {
    return fail('ROZO payment lacks Medicare order association metadata/orderId.');
  }
  const hasMatchingOrderRef = candidateOrderRefs.some(
    (ref) => ref === localMongoId || ref === localOrderNum
  );
  const hasConflictingOrderRef = candidateOrderRefs.some(
    (ref) => ref !== localMongoId && ref !== localOrderNum
  );
  if (!hasMatchingOrderRef || hasConflictingOrderRef) {
    return fail('ROZO payment order association does not match this Medicare order.');
  }

  if (remote.metadata?.userId && String(remote.metadata.userId) !== localOrder.userId.toString()) {
    return fail('ROZO payment customer ownership metadata mismatch.');
  }

  // 4. Validate destination blockchain network (must be present and exact)
  const remoteChainId = Number(remote.destination?.chainId);
  if (!Number.isFinite(remoteChainId) || remoteChainId !== localPayment.chainId) {
    return fail(
      `Destination blockchain mismatch (expected ${localPayment.chainId}, got ${remote.destination?.chainId}).`
    );
  }

  // 5. Validate receiving wallet address (must be present and exact)
  const remoteReceiver = normalizeAddr(localPayment.chainId, remote.destination?.receiverAddress);
  const expectedWallet = normalizeAddr(localPayment.chainId, localPayment.receivingWalletAddress);
  if (!remoteReceiver || remoteReceiver !== expectedWallet) {
    return fail('Receiving wallet address does not match merchant settlement wallet.');
  }

  // 6. Validate BOTH token contract address AND token symbol
  const expectedTokenAddr = normalizeAddr(localPayment.chainId, localPayment.tokenContractAddress);
  const actualTokenAddr = normalizeAddr(localPayment.chainId, remote.destination?.tokenAddress);
  if (!actualTokenAddr || actualTokenAddr !== expectedTokenAddr) {
    return fail('Destination token contract address does not match expected settlement token.');
  }

  const actualSymbol = String(remote.destination?.tokenSymbol || '').trim().toUpperCase();
  if (!actualSymbol || actualSymbol !== localPayment.tokenSymbol.toUpperCase()) {
    return fail(`Destination token symbol mismatch (expected ${localPayment.tokenSymbol}).`);
  }

  // 7. Validate USDC amount against locked quote
  const rawAmt =
    remote.destination?.amount ??
    remote.amount ??
    remote.source?.amountReceived ??
    remote.source?.amount;
  const numericAmt = Number(rawAmt);
  if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
    return fail('ROZO payment response is missing a valid settlement amount.');
  }
  if (numericAmt < localPayment.quotedUsdcNumeric - 0.000001) {
    return fail(
      `Settlement amount (${rawAmt}) is below required USDC quote (${localPayment.quotedUsdcAmount}).`
    );
  }

  const observedAmountUsd = String(rawAmt);
  const paymentTxHash =
    String(remote.source?.txHash || remote.source_tx_hash || '').trim() || undefined;
  const settlementTxHash =
    String(remote.destination?.txHash || remote.destination_tx_hash || '').trim() || undefined;

  // 8. Evaluate lifecycle status & enforce destination settlement TX proof before granting PAID
  const mappedRaw = mapRozoStatusToLocalStatus(remote.status);
  let evaluatedStatus: RozoPaymentStatus = mappedRaw;
  let settlementConfirmed = false;
  let bounceRecheckNote: string | undefined;

  if (localPayment.status === 'PAID' && mappedRaw !== 'REFUNDED') {
    // Protect against out-of-order deliveries (e.g. payin_completed arriving after payout_completed)
    evaluatedStatus = 'PAID';
    settlementConfirmed = true;
    if (mappedRaw !== 'PAID') {
      bounceRecheckNote = `Ignored out-of-order '${remote.status}' update after verified PAID settlement.`;
    }
  } else if (mappedRaw === 'PAID') {
    const payoutAmt = Number(remote.destination?.amount ?? rawAmt);
    const payoutOk =
      Number.isFinite(payoutAmt) && payoutAmt >= localPayment.quotedUsdcNumeric - 0.000001;
    const txOk = isValidDestinationTxHash(localPayment.chainId, settlementTxHash);

    if (payoutOk && txOk) {
      settlementConfirmed = true;
      evaluatedStatus = 'PAID';
    } else {
      // Do not mark PAID or trigger order fulfillment without confirmed destination settlement TX proof
      settlementConfirmed = false;
      evaluatedStatus = 'PROCESSING';
      bounceRecheckNote =
        'ROZO reported completion without a valid destination settlement transaction hash; keeping PROCESSING until verified.';
    }
  } else if (mappedRaw === 'FAILED') {
    // payment_bounced protection: do NOT mark FAILED if error is transient/recoverable & quote active
    const errCode = String((remote as any).bounceCode || remote.errorCode || '').trim();
    const quoteNotExpired =
      !localPayment.quoteExpiresAt || Date.now() <= localPayment.quoteExpiresAt.getTime();
    const isTerminal = TERMINAL_BOUNCE_CODES.has(errCode);
    const isTransient = TRANSIENT_BOUNCE_CODES.has(errCode);

    if (!isTerminal && (isTransient || quoteNotExpired)) {
      evaluatedStatus = 'PROCESSING';
      bounceRecheckNote = `Provider reported '${remote.status}' (${errCode || 'pending retry'}); keeping PROCESSING because settlement can still complete.`;
    } else {
      evaluatedStatus = 'FAILED';
    }
  }

  return {
    valid: true,
    observedAmountUsd,
    settlementConfirmed,
    settlementTxHash,
    paymentTxHash,
    evaluatedStatus,
    bounceRecheckNote,
  };
}

/**
 * Strips configured ROZO secret values before logging or returning diagnostics.
 */
export function sanitizeRozoSecrets(message: string): string {
  let out = String(message || '');
  const cfg = getRozoBackendConfig();
  for (const secret of [cfg.webhookSecret, cfg.apiKey]) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

/**
 * Verifies incoming ROZO webhook HMAC-SHA256 signature (`X-Rozo-Signature`)
 * computed strictly over `${timestamp}.${rawBody}` per official ROZO docs
 * (`docs.rozo.ai/integration/api-doc/merchant-api/webhook`), protecting against
 * replay attacks with a 5-minute timestamp validation window and constant-time comparison.
 */
export function verifyRozoWebhookSignature(params: {
  rawBody: string | Buffer;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
  secret: string;
  toleranceSeconds?: number;
}): { valid: boolean; reason?: string } {
  const { rawBody, signatureHeader, timestampHeader, secret } = params;
  const toleranceSeconds = params.toleranceSeconds ?? 300;
  const toleranceMs = Math.min(toleranceSeconds, 300) * 1000;

  if (!secret || !secret.trim()) {
    return { valid: false, reason: 'Webhook signing secret is not configured.' };
  }
  if (!signatureHeader || !signatureHeader.trim()) {
    return { valid: false, reason: 'Missing X-Rozo-Signature header.' };
  }

  const tsRaw = (timestampHeader || '').trim();
  if (!tsRaw) {
    return { valid: false, reason: 'Missing X-Rozo-Timestamp header.' };
  }

  // Official ROZO header uses Unix timestamp in milliseconds; support seconds cleanly as well.
  if (!/^\d+$/.test(tsRaw)) {
    return { valid: false, reason: 'Invalid X-Rozo-Timestamp header format.' };
  }
  const tsNum = Number(tsRaw);
  if (!Number.isSafeInteger(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'Invalid X-Rozo-Timestamp header format.' };
  }
  const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;

  const nowMs = Date.now();
  if (Math.abs(nowMs - tsMs) > toleranceMs) {
    return { valid: false, reason: 'Webhook timestamp outside allowed 5-minute window.' };
  }

  const cleanedSig = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/i.test(cleanedSig)) {
    return { valid: false, reason: 'Malformed webhook signature digest.' };
  }

  const rawUtf8 = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expectedHex = crypto
    .createHmac('sha256', secret.trim())
    .update(`${tsRaw}.${rawUtf8}`, 'utf8')
    .digest('hex')
    .toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const receivedBuf = Buffer.from(cleanedSig, 'hex');

  if (expectedBuf.length !== receivedBuf.length) {
    return { valid: false, reason: 'Webhook HMAC signature mismatch.' };
  }

  if (!crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
    return { valid: false, reason: 'Webhook HMAC signature mismatch.' };
  }

  return { valid: true };
}
