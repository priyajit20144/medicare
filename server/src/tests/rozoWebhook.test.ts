import crypto from 'crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { ENV } from '../config/env';
import { generateToken } from '../utils/jwt';
import { User } from '../models/User';
import { Cart } from '../models/Cart';
import { Medicine } from '../models/Medicine';
import { Order } from '../models/Order';
import { Payment, PaymentWebhookEvent } from '../models/Payment';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { emailService } from '../services/emailService';
import { buildRozoWebhookEventKey } from '../services/rozoWebhookService';

describe('Official ROZO Webhook Integration Suite (POST /api/payments/rozo/webhook)', () => {
  const userId = new mongoose.Types.ObjectId('6abc6033e9e7e2d492856101');
  const medId = new mongoose.Types.ObjectId('6abc6033e9e7e2d492856201');
  const orderId = new mongoose.Types.ObjectId('6abc6033e9e7e2d492856301');
  const paymentId = new mongoose.Types.ObjectId('6abc6033e9e7e2d492856401');

  const merchantWallet = '0x1111111111111111111111111111111111111111';
  const baseUsdcAddr = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const webhookSecret = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
  const apiKey = 'rozo_live_secret_api_key_do_not_expose';
  const payinHash = `0x${'3'.repeat(64)}`;
  const payoutHash = `0x${'4'.repeat(64)}`;

  const origWallet = ENV.ROZO_MERCHANT_WALLET;
  const origWebhookSecret = ENV.ROZO_WEBHOOK_SECRET;
  const origApiKey = ENV.ROZO_API_KEY;
  const origAppId = ENV.ROZO_APP_ID;
  const origTolerance = ENV.ROZO_WEBHOOK_TOLERANCE_SECONDS;

  beforeEach(() => {
    ENV.ROZO_MERCHANT_WALLET = merchantWallet;
    ENV.ROZO_WEBHOOK_SECRET = webhookSecret;
    ENV.ROZO_API_KEY = apiKey;
    ENV.ROZO_APP_ID = 'rozoSandbox';
    ENV.ROZO_WEBHOOK_TOLERANCE_SECONDS = 300;
    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    vi.spyOn(Notification, 'create').mockResolvedValue({} as any);
    vi.spyOn(emailService, 'sendOrderConfirmation').mockResolvedValue(true as any);
    vi.spyOn(User, 'findById').mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: userId,
        email: 'patient@medicare.health',
        role: 'USER',
        isActive: true,
      }),
    } as any);
    vi.spyOn(PaymentWebhookEvent, 'find').mockResolvedValue([]);
    vi.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
    vi.spyOn(PaymentWebhookEvent, 'findOneAndUpdate').mockResolvedValue({} as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    ENV.ROZO_MERCHANT_WALLET = origWallet;
    ENV.ROZO_WEBHOOK_SECRET = origWebhookSecret;
    ENV.ROZO_API_KEY = origApiKey;
    ENV.ROZO_APP_ID = origAppId;
    ENV.ROZO_WEBHOOK_TOLERANCE_SECONDS = origTolerance;
  });

  function signRaw(rawBody: string, tsMs = String(Date.now()), secret = webhookSecret) {
    const digest = crypto
      .createHmac('sha256', secret)
      .update(`${tsMs}.${rawBody}`, 'utf8')
      .digest('hex');
    return { tsMs, headerSig: `sha256=${digest}`, rawDigest: digest };
  }

  function makeState(overrides: { payment?: any; order?: any } = {}) {
    const payment: any = {
      _id: paymentId,
      orderId,
      orderNumber: 'ORD-2026-880001',
      userId,
      attemptNumber: 1,
      provider: 'rozo',
      rozoAppId: 'rozoSandbox',
      rozoPaymentId: 'rozo_wh_test_1',
      originalAmountInr: 850,
      quotedUsdcAmount: '10.000000',
      quotedUsdcNumeric: 10,
      exchangeRateInrPerUsd: 85,
      rateSource: 'open_er_api',
      quoteExpiresAt: new Date(Date.now() + 900_000),
      blockchainNetwork: 'Base',
      chainId: 8453,
      tokenSymbol: 'USDC',
      tokenContractAddress: baseUsdcAddr,
      tokenDecimals: 6,
      receivingWalletAddress: merchantWallet,
      status: 'PENDING',
      statusHistory: [],
      save: vi.fn().mockResolvedValue(true),
      ...overrides.payment,
    };

    const order: any = {
      _id: orderId,
      orderNumber: 'ORD-2026-880001',
      userId,
      total: 850,
      status: 'PENDING_PAYMENT',
      prescriptionStatus: 'NOT_REQUIRED',
      items: [
        {
          medicineId: medId,
          name: 'Azithromycin 500',
          sku: 'AZI-500',
          quantity: 1,
          requiresPrescription: false,
        },
      ],
      shippingAddress: { addressLine1: '5 MG Road', city: 'Kolkata', state: 'WB' },
      payment: {
        provider: 'rozo',
        status: 'PENDING',
        rozoPaymentId: 'rozo_wh_test_1',
      },
      paymentHistory: [],
      fulfillment: { triggered: false, fulfillmentStatus: 'AWAITING_PAYMENT' },
      save: vi.fn().mockResolvedValue(true),
      ...overrides.order,
    };

    return { payment, order };
  }

  function remotePaymentPayload(overrides: Record<string, any> = {}) {
    return {
      id: 'rozo_wh_test_1',
      appId: 'rozoSandbox',
      orderId: 'ORD-2026-880001',
      status: 'payment_payout_completed',
      type: 'exactIn',
      source: {
        chainId: '137',
        tokenSymbol: 'USDC',
        txHash: payinHash,
        senderAddress: '0x2222222222222222222222222222222222222222',
        amountReceived: '10.000000',
      },
      destination: {
        chainId: '8453',
        receiverAddress: merchantWallet,
        tokenSymbol: 'USDC',
        tokenAddress: baseUsdcAddr,
        amount: '10.000000',
        txHash: payoutHash,
      },
      metadata: {
        appId: 'rozoSandbox',
        mongoOrderId: orderId.toString(),
        orderNumber: 'ORD-2026-880001',
        userId: userId.toString(),
      },
      ...overrides,
    };
  }

  it('verifies raw body HMAC BEFORE JSON.parse, rejects expired (>5m) & invalid signatures (401), and never exposes secrets', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const malformedBody = '{not valid json at all!!!';

    // 1. Malformed JSON with BAD signature -> must fail at signature verification (401), NOT JSON parse (400)!
    const resInvalidBeforeParse = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', String(Date.now()))
      .set('X-Rozo-Signature', `sha256=${'0'.repeat(64)}`)
      .send(malformedBody);

    expect(resInvalidBeforeParse.status).toBe(401);
    expect(resInvalidBeforeParse.body.message).toContain('signature mismatch');
    expect(JSON.stringify(resInvalidBeforeParse.body)).not.toContain(webhookSecret);
    expect(JSON.stringify(resInvalidBeforeParse.body)).not.toContain(apiKey);

    // 2. Malformed JSON with VALID signature -> signature passes first, then JSON parser returns 400
    const { tsMs, headerSig } = signRaw(malformedBody);
    const resValidSigBadJson = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', tsMs)
      .set('X-Rozo-Signature', headerSig)
      .send(malformedBody);

    expect(resValidSigBadJson.status).toBe(400);
    expect(resValidSigBadJson.body.message).toContain('Invalid JSON');

    // 3. Expired timestamp (> 5 minutes = 301s old) rejected as replay attack with 401
    const validRaw = JSON.stringify({
      event_id: 'evt_stale_1',
      type: 'payment_payout_completed',
      data: remotePaymentPayload(),
    });
    const staleTs = String(Date.now() - 301_000);
    const staleSig = signRaw(validRaw, staleTs);
    const resExpired = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', staleTs)
      .set('X-Rozo-Signature', staleSig.headerSig)
      .send(validRaw);

    expect(resExpired.status).toBe(401);
    expect(resExpired.body.message).toContain('5-minute window');

    // 4. Non-compact raw JSON with formatting whitespace signed on wire bytes passes raw middleware!
    const prettyRaw = `{\n  "event_id": "evt_pretty_raw_1",\n  "type": "payment_payin_completed",\n  "timestamp": "2026-12-04T09:00:00.000Z",\n  "data": ${JSON.stringify(
      remotePaymentPayload({
        status: 'payment_payin_completed',
        destination: {
          chainId: '8453',
          receiverAddress: merchantWallet,
          tokenSymbol: 'USDC',
          tokenAddress: baseUsdcAddr,
          amount: '10.000000',
          txHash: null,
        },
      })
    )}\n}`;
    const prettySigned = signRaw(prettyRaw);
    const { payment, order } = makeState();
    vi.spyOn(Payment, 'findOne').mockImplementation((f: any) => {
      if (f?.orderId?.$ne) return Promise.resolve(null) as any;
      return Promise.resolve(payment) as any;
    });
    vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(order);
    vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([
      { _id: new mongoose.Types.ObjectId(), processingStatus: 'PROCESSING' },
    ] as any);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify(
            remotePaymentPayload({
              status: 'payment_payin_completed',
              destination: {
                chainId: '8453',
                receiverAddress: merchantWallet,
                tokenSymbol: 'USDC',
                tokenAddress: baseUsdcAddr,
                amount: '10.000000',
                txHash: null,
              },
            })
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const prettyRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', prettySigned.tsMs)
      .set('X-Rozo-Signature', prettySigned.headerSig)
      .send(prettyRaw);

    expect(prettyRes.status).toBe(200);
    expect(prettyRes.body.data.paymentStatus).toBe('PROCESSING');
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(errSpy).not.toHaveBeenCalledWith(expect.stringContaining(webhookSecret));
  });

  it('retries previously stored unprocessed (FAILED/RECEIVED) webhooks instead of false duplicate-acknowledging, and dedupes only once PROCESSED', async () => {
    const { payment, order } = makeState({ payment: { status: 'PROCESSING' } });
    const remote = remotePaymentPayload({ status: 'payment_payout_completed' });
    const rawBodyDelivery1 = JSON.stringify({
      event_id: 'deliv_uuid_1',
      type: 'payment_payout_completed',
      timestamp: '2026-12-04T09:05:00.000Z',
      data: {
        id: 'rozo_wh_test_1',
        appId: 'rozoSandbox',
        orderId: null,
        status: 'payment_payout_completed',
      },
    });
    const rawBodyDelivery2 = JSON.stringify({
      event_id: 'deliv_uuid_2',
      type: 'payment_payout_completed',
      timestamp: '2026-12-04T09:06:00.000Z',
      data: {
        id: 'rozo_wh_test_1',
        appId: 'rozoSandbox',
        orderId: null,
        status: 'payment_payout_completed',
      },
    });

    const storedEventDoc: any = {
      _id: new mongoose.Types.ObjectId('6abc6033e9e7e2d492856777'),
      provider: 'rozo',
      eventKey: 'rozo_wh_test_1:payment_payout_completed',
      eventId: 'deliv_uuid_1',
      eventType: 'payment_payout_completed',
      rozoPaymentId: 'rozo_wh_test_1',
      processingStatus: 'PROCESSING',
      processingResult: 'PROCESSING',
      attemptCount: 1,
      deliveryCount: 1,
      lastAttemptAt: new Date(),
    };

    vi.spyOn(Payment, 'findOne').mockImplementation((f: any) => {
      if (f?.orderId?.$ne) return Promise.resolve(null) as any;
      return Promise.resolve(payment) as any;
    });
    vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(order);
    const stockSpy = vi
      .spyOn(Medicine, 'findOneAndUpdate')
      .mockResolvedValue({ _id: medId, stock: 9 } as any);
    vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);

    // Track PaymentWebhookEvent state transitions accurately across deliveries
    let eventExistsInDb = false;
    vi.spyOn(PaymentWebhookEvent, 'findOne').mockImplementation(async () =>
      eventExistsInDb ? storedEventDoc : null
    );
    vi.spyOn(PaymentWebhookEvent, 'create').mockImplementation(async () => {
      eventExistsInDb = true;
      return [storedEventDoc] as any;
    });
    vi.spyOn(PaymentWebhookEvent, 'findOneAndUpdate').mockImplementation(
      async (_filter: any, update: any) => {
        if (update?.$set) Object.assign(storedEventDoc, update.$set);
        if (update?.$inc?.attemptCount) storedEventDoc.attemptCount += update.$inc.attemptCount;
        if (update?.$inc?.deliveryCount) storedEventDoc.deliveryCount += update.$inc.deliveryCount;
        return storedEventDoc;
      }
    );

    // Attempt 1: Upstream ROZO API fails 502 -> event must stay FAILED (unprocessed) and return 502!
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('Upstream Bad Gateway', { status: 502 }))
    );

    const sig1 = signRaw(rawBodyDelivery1);
    const firstRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', sig1.tsMs)
      .set('X-Rozo-Signature', sig1.headerSig)
      .send(rawBodyDelivery1);

    expect(firstRes.status).toBe(502);
    expect(storedEventDoc.processingStatus).toBe('FAILED');
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(stockSpy).not.toHaveBeenCalled();

    // Attempt 2: ROZO redelivers with NEW event_id ('deliv_uuid_2') -> same eventKey IS in MongoDB as FAILED:
    // MUST retry processing instead of falsely acknowledging 200 deduplicated!
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify(remote), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const sig2 = signRaw(rawBodyDelivery2);
    const retryRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', sig2.tsMs)
      .set('X-Rozo-Signature', sig2.headerSig)
      .send(rawBodyDelivery2);

    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.deduplicated).toBe(false);
    expect(retryRes.body.data.retried).toBe(true);
    expect(retryRes.body.data.paymentStatus).toBe('PAID');
    expect(storedEventDoc.processingStatus).toBe('PROCESSED');
    expect(storedEventDoc.attemptCount).toBe(2);
    expect(order.status).toBe('PAID');
    expect(order.fulfillment.triggered).toBe(true);
    expect(stockSpy).toHaveBeenCalledTimes(1);

    // Attempt 3: Redelivery AFTER PROCESSED -> deduplicated cleanly with 200, NO second stock decrement!
    const sig3 = signRaw(rawBodyDelivery2);
    const replayRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', sig3.tsMs)
      .set('X-Rozo-Signature', sig3.headerSig)
      .send(rawBodyDelivery2);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.deduplicated).toBe(true);
    expect(stockSpy).toHaveBeenCalledTimes(1);
  });

  it('stores unmatched payment IDs cleanly (202 Accepted) and reconciles them after POST /api/payments/rozo/attach', async () => {
    const unmatchedRozoId = 'rozo_unmatched_early_999';
    const remoteBeforeAttach = remotePaymentPayload({
      id: unmatchedRozoId,
      orderId: null,
      status: 'payment_payout_completed',
      metadata: null,
    });

    const webhookBody = JSON.stringify({
      event_id: 'evt_unmatched_1',
      type: 'payment_payout_completed',
      timestamp: '2026-12-04T09:10:00.000Z',
      data: {
        id: unmatchedRozoId,
        appId: 'rozoSandbox',
        orderId: null,
        status: 'payment_payout_completed',
        source: remoteBeforeAttach.source,
        destination: remoteBeforeAttach.destination,
      },
    });

    const storedUnmatchedDoc: any = {
      _id: new mongoose.Types.ObjectId('6abc6033e9e7e2d492856888'),
      provider: 'rozo',
      eventKey: `${unmatchedRozoId}:payment_payout_completed`,
      eventId: 'evt_unmatched_1',
      eventType: 'payment_payout_completed',
      rozoPaymentId: unmatchedRozoId,
      processingStatus: 'PROCESSING',
      processingResult: 'PROCESSING',
      attemptCount: 1,
      deliveryCount: 1,
      receivedAt: new Date(),
    };

    vi.spyOn(Payment, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(null);
    vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([storedUnmatchedDoc] as any);
    vi.spyOn(PaymentWebhookEvent, 'findOneAndUpdate').mockImplementation(
      async (_filter: any, update: any) => {
        if (update?.$set) Object.assign(storedUnmatchedDoc, update.$set);
        if (update?.$inc?.attemptCount) storedUnmatchedDoc.attemptCount += update.$inc.attemptCount;
        return storedUnmatchedDoc;
      }
    );
    // ROZO API also doesn't associate a Medicare order yet -> genuinely unmatched
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(remoteBeforeAttach), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const signed = signRaw(webhookBody);
    const unmatchedRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Timestamp', signed.tsMs)
      .set('X-Rozo-Signature', signed.headerSig)
      .send(webhookBody);

    expect(unmatchedRes.status).toBe(202);
    expect(unmatchedRes.body.data.matched).toBe(false);
    expect(unmatchedRes.body.data.processingStatus).toBe('UNMATCHED');
    expect(storedUnmatchedDoc.processingStatus).toBe('UNMATCHED');

    // Now the customer attaches the ROZO payment via POST /api/payments/rozo/attach
    const { payment, order } = makeState({
      payment: { rozoPaymentId: undefined, status: 'PENDING' },
      order: { payment: { provider: 'rozo', status: 'PENDING', rozoPaymentId: undefined } },
    });
    const remoteLinked = remotePaymentPayload({
      id: unmatchedRozoId,
      orderId: order.orderNumber,
      status: 'payment_payout_completed',
    });

    vi.spyOn(User, 'findById').mockImplementation(async () => ({
      _id: userId,
      email: 'patient@medicare.health',
      role: 'USER',
      isActive: true,
    }) as any);
    vi.spyOn(Order, 'findById').mockResolvedValue(order);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.rozoPaymentId) return Promise.resolve(null) as any;
      return { sort: vi.fn().mockResolvedValue(payment) } as any;
    });
    vi.spyOn(PaymentWebhookEvent, 'find').mockResolvedValue([storedUnmatchedDoc] as any);
    const stockSpy = vi
      .spyOn(Medicine, 'findOneAndUpdate')
      .mockResolvedValue({ _id: medId, stock: 7 } as any);
    vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);
    const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(remoteLinked), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const token = generateToken({
      userId: userId.toString(),
      email: 'patient@medicare.health',
      role: 'USER',
    });

    const attachRes = await request(app)
      .post('/api/payments/rozo/attach')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderId: orderId.toString(),
        rozoPaymentId: unmatchedRozoId,
        paymentTxHash: payinHash,
      });

    expect(attachRes.status).toBe(200);
    expect(attachRes.body.data.reconciledWebhookEvents).toBe(1);
    expect(payment.status).toBe('PAID');
    expect(order.status).toBe('PAID');
    expect(order.fulfillment.triggered).toBe(true);
    expect(stockSpy).toHaveBeenCalledTimes(1);
    expect(storedUnmatchedDoc.processingStatus).toBe('PROCESSED');
    expect(storedUnmatchedDoc.reconciledBy).toBe('ATTACH');
    expect(storedUnmatchedDoc.orderId).toEqual(orderId);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ROZO_UNMATCHED_WEBHOOKS_RECONCILED' })
    );
  });

  it('uses (data.id, type) keys for completion events and distinct per-delivery keys for repeatable payment_bounced events', () => {
    const c1 = buildRozoWebhookEventKey({
      eventType: 'payment_payout_completed',
      rozoPaymentId: 'pay_abc',
      eventId: 'evt_1',
      payloadHash: 'hash1',
    });
    const c2 = buildRozoWebhookEventKey({
      eventType: 'payment_payout_completed',
      rozoPaymentId: 'pay_abc',
      eventId: 'evt_2',
      payloadHash: 'hash2',
    });
    expect(c1).toBe('pay_abc:payment_payout_completed');
    expect(c2).toBe(c1);

    const b1 = buildRozoWebhookEventKey({
      eventType: 'payment_bounced',
      rozoPaymentId: 'pay_abc',
      eventId: 'evt_bounce_1',
      payloadHash: 'hash_b1',
    });
    const b2 = buildRozoWebhookEventKey({
      eventType: 'payment_bounced',
      rozoPaymentId: 'pay_abc',
      eventId: 'evt_bounce_2',
      payloadHash: 'hash_b2',
    });
    expect(b1).not.toBe(b2);
  });
});

