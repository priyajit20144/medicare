import crypto from 'crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { ENV } from '../config/env';
import { generateToken } from '../utils/jwt';
import { clearFxRateCacheForTests } from '../utils/fxRate';
import { User } from '../models/User';
import { Cart } from '../models/Cart';
import { Medicine } from '../models/Medicine';
import { Order } from '../models/Order';
import { Payment, PaymentWebhookEvent } from '../models/Payment';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { emailService } from '../services/emailService';

describe('ROZO Pay Backend Endpoints & Security Tests', () => {
  const userIdA = new mongoose.Types.ObjectId('6abc4033e9e7e2d492854101');
  const userIdB = new mongoose.Types.ObjectId('6abc4033e9e7e2d492854102');
  const medId = new mongoose.Types.ObjectId('6abc4033e9e7e2d492854201');
  const orderId = new mongoose.Types.ObjectId('6abc4033e9e7e2d492854301');
  const paymentId = new mongoose.Types.ObjectId('6abc4033e9e7e2d492854401');

  const merchantWallet = '0x1111111111111111111111111111111111111111';
  const webhookSecret = 'whsec_test_rozo_secret_key_2026';

  const origWallet = ENV.ROZO_MERCHANT_WALLET;
  const origWebhookSecret = ENV.ROZO_WEBHOOK_SECRET;
  const origAppId = ENV.ROZO_APP_ID;

  beforeEach(() => {
    clearFxRateCacheForTests();
    ENV.ROZO_MERCHANT_WALLET = merchantWallet;
    ENV.ROZO_WEBHOOK_SECRET = webhookSecret;
    ENV.ROZO_APP_ID = 'rozoSandbox';
    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    vi.spyOn(PaymentWebhookEvent, 'find').mockResolvedValue([]);
    vi.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
    vi.spyOn(PaymentWebhookEvent, 'findOneAndUpdate').mockResolvedValue({} as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    ENV.ROZO_MERCHANT_WALLET = origWallet;
    ENV.ROZO_WEBHOOK_SECRET = origWebhookSecret;
    ENV.ROZO_APP_ID = origAppId;
  });

  function mockAuthUser(userId: mongoose.Types.ObjectId, role: 'USER' | 'ADMIN' = 'USER') {
    const userDoc = {
      _id: userId,
      fullName: 'Patient User',
      email: 'patient@medicare.health',
      role,
      phone: '+919999999999',
      isActive: true,
    };
    vi.spyOn(User, 'findById').mockResolvedValue(userDoc as any);
    return generateToken({
      userId: userId.toString(),
      email: userDoc.email,
      role,
    });
  }

  it('requires JWT authentication on create-order, attach, status, and history endpoints', async () => {
    const [r1, r2, r3, r4] = await Promise.all([
      request(app).post('/api/payments/rozo/create-order').send({}),
      request(app).post('/api/payments/rozo/attach').send({}),
      request(app).get(`/api/payments/rozo/status/${orderId.toString()}`),
      request(app).get('/api/payments/rozo/history'),
    ]);

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(401);
    expect(r4.status).toBe(401);
  });

  it('POST /api/payments/rozo/create-order ignores client prices, locks DB INR->USDC quote, and creates PENDING order', async () => {
    const token = mockAuthUser(userIdA);

    const authoritativeMed: any = {
      _id: medId,
      name: 'CardioCare Softgels',
      sku: 'CARDIO-100',
      price: 500,
      discountPrice: 400,
      stock: 25,
      requiresPrescription: false,
      status: 'ACTIVE',
      images: [],
    };

    const cartDoc: any = {
      userId: userIdA,
      items: [{ medicineId: authoritativeMed, quantity: 2 }],
      save: vi.fn().mockResolvedValue(true),
    };
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Cart, 'findOne').mockReturnValue({
      populate: vi.fn().mockResolvedValue(cartDoc),
    } as any);

    // INR 840 total (500*2 subtotal = 1000 -> free delivery; discount=200 -> taxable=800; tax 5%=40; total=840)
    // With mocked INR/USD = 84.0 => exact 10.000000 USDC
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('open.er-api.com')) {
        return new Response(JSON.stringify({ result: 'success', rates: { INR: 84.0 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('intentapiv4.rozo.ai')) {
        return new Response(
          JSON.stringify({
            id: 'rozo_pay_created_1',
            appId: 'rozoSandbox',
            status: 'payment_unpaid',
            source: { receiverAddress: '0x2222222222222222222222222222222222222222' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const createdOrderObj: any = {
      _id: orderId,
      orderNumber: 'ORD-2026-123456',
      userId: userIdA,
      total: 840,
      status: 'PENDING_PAYMENT',
      payment: { provider: 'rozo', status: 'PENDING' },
      paymentHistory: [],
      save: vi.fn().mockResolvedValue(true),
    };
    const createdPaymentObj: any = {
      _id: paymentId,
      orderId,
      orderNumber: 'ORD-2026-123456',
      userId: userIdA,
      rozoAppId: 'rozoSandbox',
      blockchainNetwork: 'Base',
      chainId: 8453,
      tokenSymbol: 'USDC',
      tokenContractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      receivingWalletAddress: merchantWallet,
      originalAmountInr: 840,
      quotedUsdcAmount: '10.000000',
      quotedUsdcNumeric: 10,
      exchangeRateInrPerUsd: 84,
      rateSource: 'open_er_api',
      quoteExpiresAt: new Date(Date.now() + 900_000),
      status: 'PENDING',
      statusHistory: [],
      save: vi.fn().mockResolvedValue(true),
    };

    vi.spyOn(Order, 'create').mockResolvedValue([createdOrderObj] as any);
    vi.spyOn(Payment, 'create').mockResolvedValue([createdPaymentObj] as any);
    vi.spyOn(Order, 'findById').mockResolvedValue(createdOrderObj);
    vi.spyOn(Payment, 'findById').mockResolvedValue(createdPaymentObj);
    vi.spyOn(Payment, 'findOne').mockResolvedValue(null);
    vi.spyOn(Notification, 'create').mockResolvedValue({} as any);
    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    const medDeductSpy = vi.spyOn(Medicine, 'findOneAndUpdate');

    const res = await request(app)
      .post('/api/payments/rozo/create-order')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-rozo-key-1')
      .send({
        shippingAddress: {
          fullName: 'Anita Roy',
          phone: '+919999999999',
          addressLine1: '12 Park Street',
          city: 'Kolkata',
          state: 'WB',
          postalCode: '700016',
        },
        // Attempted client-side price tampering:
        items: [{ medicineId: medId.toString(), quantity: 2, price: 1, discountPrice: 1 }],
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.order.status).toBe('PENDING_PAYMENT');
    expect(res.body.data.order.payment.status).toBe('PENDING');
    expect(res.body.data.rozo.originalAmountInr).toBe(840);
    expect(res.body.data.rozo.exchangeRateInrPerUsd).toBe(84);
    expect(res.body.data.rozo.toUnits).toBe('10.000000');
    expect(res.body.data.rozo.toChain).toBe(8453);
    expect(res.body.data.rozo.rozoPaymentId).toBe('rozo_pay_created_1');
    expect(medDeductSpy).not.toHaveBeenCalled();

    // Idempotent replay with identical Idempotency-Key
    vi.spyOn(Order, 'findOne').mockResolvedValue(createdOrderObj);
    vi.spyOn(Payment, 'findOne').mockReturnValue({
      sort: vi.fn().mockResolvedValue(createdPaymentObj),
    } as any);

    const replayRes = await request(app)
      .post('/api/payments/rozo/create-order')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'idem-rozo-key-1')
      .send({ shippingAddress: { fullName: 'Anita Roy', addressLine1: '12 Park Street', city: 'Kolkata' } });

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.idempotentReplay).toBe(true);
  });

  it('POST /api/payments/rozo/attach prevents ownership violation (403), reuse across orders (409), and underpayment (400)', async () => {
    const tokenB = mockAuthUser(userIdB);
    const orderOwnedByA: any = {
      _id: orderId,
      orderNumber: 'ORD-2026-123456',
      userId: userIdA,
      status: 'PENDING_PAYMENT',
    };
    vi.spyOn(Order, 'findById').mockResolvedValue(orderOwnedByA);

    const forbiddenRes = await request(app)
      .post('/api/payments/rozo/attach')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ orderId: orderId.toString(), rozoPaymentId: 'rozo_foreign_id' });

    expect(forbiddenRes.status).toBe(403);

    // Switch to owner A -> test reuse prevention (409)
    const tokenA = mockAuthUser(userIdA);
    const otherOrderId = new mongoose.Types.ObjectId('6abc4033e9e7e2d492854999');
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.rozoPaymentId) {
        return Promise.resolve({
          orderId: otherOrderId,
          rozoPaymentId: 'rozo_reused_id',
        }) as any;
      }
      return {
        sort: vi.fn().mockResolvedValue({
          _id: paymentId,
          orderId,
          userId: userIdA,
          rozoAppId: 'rozoSandbox',
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenContractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
          receivingWalletAddress: merchantWallet,
          quotedUsdcAmount: '10.000000',
          quotedUsdcNumeric: 10,
          status: 'PENDING',
          statusHistory: [],
        }),
      } as any;
    });
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);

    const reuseRes = await request(app)
      .post('/api/payments/rozo/attach')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ orderId: orderId.toString(), rozoPaymentId: 'rozo_reused_id' });

    expect(reuseRes.status).toBe(409);

    // Verify mismatched USDC payment amount from ROZO API is rejected (400)
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.rozoPaymentId) return Promise.resolve(null) as any;
      return {
        sort: vi.fn().mockResolvedValue({
          _id: paymentId,
          orderId,
          userId: userIdA,
          rozoAppId: 'rozoSandbox',
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenContractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
          receivingWalletAddress: merchantWallet,
          quotedUsdcAmount: '10.000000',
          quotedUsdcNumeric: 10,
          status: 'PENDING',
          statusHistory: [],
        }),
      } as any;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            id: 'rozo_underpaid_1',
            appId: 'rozoSandbox',
            orderId: 'ORD-2026-123456',
            status: 'payment_payout_completed',
            destination: {
              chainId: 8453,
              receiverAddress: merchantWallet,
              tokenSymbol: 'USDC',
              tokenAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
              amount: '1.00', // Tampered underpayment
              txHash: `0x${'f'.repeat(64)}`,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const underpaidRes = await request(app)
      .post('/api/payments/rozo/attach')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ orderId: orderId.toString(), rozoPaymentId: 'rozo_underpaid_1' });

    expect(underpaidRes.status).toBe(400);
    expect(underpaidRes.body.message).toContain('below required USDC quote');
  });

  it('GET /api/payments/rozo/status/:orderId & /history enforce strict customer scoping', async () => {
    const tokenB = mockAuthUser(userIdB);
    vi.spyOn(Order, 'findById').mockResolvedValue({
      _id: orderId,
      userId: userIdA,
      orderNumber: 'ORD-2026-123456',
      status: 'PENDING_PAYMENT',
    } as any);

    const statusRes = await request(app)
      .get(`/api/payments/rozo/status/${orderId.toString()}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(statusRes.status).toBe(403);

    const findChain: any = {
      populate: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    };
    const findSpy = vi.spyOn(Payment, 'find').mockReturnValue(findChain);
    vi.spyOn(Payment, 'countDocuments').mockResolvedValue(0);

    const historyRes = await request(app)
      .get('/api/payments/rozo/history')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(historyRes.status).toBe(200);
    expect(findSpy).toHaveBeenCalledWith(expect.objectContaining({ userId: userIdB }));
  });

  it('POST /api/payments/rozo/webhook verifies HMAC-SHA256 signature, independently re-queries ROZO API, rejects invalid/replayed events, and settles PAID orders once', async () => {
    const payinTxHash = `0x${'a'.repeat(64)}`;
    const payoutTxHash = `0x${'b'.repeat(64)}`;
    const payload = {
      eventId: 'evt_rozo_payout_777',
      type: 'payment_payout_completed',
      data: {
        id: 'rozo_pay_777',
        appId: 'rozoSandbox',
        orderId: 'ORD-2026-777777',
        status: 'payment_payout_completed',
        source: {
          chainId: 137,
          tokenSymbol: 'USDC',
          amountReceived: '10.00',
          txHash: payinTxHash,
          senderAddress: '0xpayer_777',
        },
        destination: {
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
          receiverAddress: merchantWallet,
          amount: '10.000000',
          txHash: payoutTxHash,
        },
      },
    };
    const rawBody = JSON.stringify(payload);
    const ts = String(Date.now());
    const validSig = `sha256=${crypto
      .createHmac('sha256', webhookSecret)
      .update(`${ts}.${rawBody}`, 'utf8')
      .digest('hex')}`;

    // 1. Reject bad signature
    const badSigRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('X-Rozo-Timestamp', ts)
      .set('X-Rozo-Signature', 'deadbeef')
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(badSigRes.status).toBe(401);

    // 2. Valid HMAC signature -> verify payment via independent ROZO API fetch + settle order once
    const mockPayment: any = {
      _id: paymentId,
      orderId,
      orderNumber: 'ORD-2026-777777',
      rozoAppId: 'rozoSandbox',
      rozoPaymentId: 'rozo_pay_777',
      originalAmountInr: 850,
      quotedUsdcAmount: '10.000000',
      quotedUsdcNumeric: 10,
      chainId: 8453,
      tokenSymbol: 'USDC',
      tokenContractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      receivingWalletAddress: merchantWallet,
      status: 'PENDING',
      statusHistory: [],
      save: vi.fn().mockResolvedValue(true),
    };
    const mockOrder: any = {
      _id: orderId,
      orderNumber: 'ORD-2026-777777',
      userId: userIdA,
      total: 850,
      status: 'PENDING_PAYMENT',
      prescriptionStatus: 'NOT_REQUIRED',
      items: [{ medicineId: medId, name: 'Test Med', quantity: 1, requiresPrescription: false }],
      shippingAddress: { addressLine1: '12 Park St', city: 'Kolkata', state: 'WB' },
      payment: { provider: 'rozo', status: 'PENDING', rozoPaymentId: 'rozo_pay_777' },
      paymentHistory: [],
      fulfillment: { triggered: false, fulfillmentStatus: 'AWAITING_PAYMENT' },
      save: vi.fn().mockResolvedValue(true),
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify(payload.data), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
      return Promise.resolve(mockPayment) as any;
    });
    vi.spyOn(Payment, 'findById').mockResolvedValue(mockPayment);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(mockOrder);
    const webhookEvtId = new mongoose.Types.ObjectId('6abc4033e9e7e2d492854888');
    vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([
      {
        _id: webhookEvtId,
        provider: 'rozo',
        eventKey: 'rozo_pay_777:payment_payout_completed',
        processingStatus: 'PROCESSING',
      },
    ] as any);
    const stockSpy = vi.spyOn(Medicine, 'findOneAndUpdate').mockResolvedValue({ _id: medId } as any);
    vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);
    vi.spyOn(Notification, 'create').mockResolvedValue({} as any);
    vi.spyOn(User, 'findById').mockReturnValue({
      select: vi.fn().mockResolvedValue({ email: 'patient@medicare.health' }),
    } as any);
    vi.spyOn(emailService, 'sendOrderConfirmation').mockResolvedValue(true as any);

    const okRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('X-Rozo-Timestamp', ts)
      .set('X-Rozo-Signature', validSig)
      .set('Content-Type', 'application/json')
      .send(rawBody);

    expect(okRes.status).toBe(200);
    expect(okRes.body.data.paymentStatus).toBe('PAID');
    expect(mockOrder.status).toBe('PAID');
    expect(mockOrder.fulfillment.triggered).toBe(true);
    expect(stockSpy).toHaveBeenCalledTimes(1);

    // 3. Replayed event already PROCESSED -> deduplicated safely & stock NOT decremented again
    vi.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue({
      _id: webhookEvtId,
      paymentId,
      processingStatus: 'PROCESSED',
      processingResult: 'PROCESSED',
    } as any);

    const replayRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('X-Rozo-Timestamp', ts)
      .set('X-Rozo-Signature', validSig)
      .set('Content-Type', 'application/json')
      .send(rawBody);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.data.deduplicated).toBe(true);
    expect(stockSpy).toHaveBeenCalledTimes(1);
  });
});

