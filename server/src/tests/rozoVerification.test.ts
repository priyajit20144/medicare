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
import {
  reconcileExpiredRozoPayments,
  verifyAndReconcileWithRozo,
  RozoVerificationError,
} from '../services/rozoVerificationService';

describe('Production-Grade ROZO Payment Verification & Full Lifecycle Suite', () => {
  const customerId = new mongoose.Types.ObjectId('6abc5033e9e7e2d492855101');
  const adminId = new mongoose.Types.ObjectId('6abc5033e9e7e2d492855102');
  const medId = new mongoose.Types.ObjectId('6abc5033e9e7e2d492855201');
  const orderId = new mongoose.Types.ObjectId('6abc5033e9e7e2d492855301');
  const paymentId = new mongoose.Types.ObjectId('6abc5033e9e7e2d492855401');

  const merchantWallet = '0x1111111111111111111111111111111111111111';
  const baseUsdcAddr = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const webhookSecret = 'whsec_test_verification_secret_2026';
  const validPayinHash = `0x${'1'.repeat(64)}`;
  const validPayoutHash = `0x${'2'.repeat(64)}`;

  const origWallet = ENV.ROZO_MERCHANT_WALLET;
  const origWebhookSecret = ENV.ROZO_WEBHOOK_SECRET;
  const origAppId = ENV.ROZO_APP_ID;

  beforeEach(() => {
    clearFxRateCacheForTests();
    ENV.ROZO_MERCHANT_WALLET = merchantWallet;
    ENV.ROZO_WEBHOOK_SECRET = webhookSecret;
    ENV.ROZO_APP_ID = 'rozoSandbox';
    vi.spyOn(Notification, 'create').mockResolvedValue({} as any);
    vi.spyOn(User, 'findById').mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: customerId,
        email: 'patient@medicare.health',
        role: 'USER',
        isActive: true,
      }),
    } as any);
    vi.spyOn(emailService, 'sendOrderConfirmation').mockResolvedValue(true as any);
    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    vi.spyOn(PaymentWebhookEvent, 'find').mockResolvedValue([]);
    vi.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue(null);
    vi.spyOn(PaymentWebhookEvent, 'findOneAndUpdate').mockResolvedValue({
      _id: new mongoose.Types.ObjectId(),
      processingStatus: 'PROCESSING',
    } as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    ENV.ROZO_MERCHANT_WALLET = origWallet;
    ENV.ROZO_WEBHOOK_SECRET = origWebhookSecret;
    ENV.ROZO_APP_ID = origAppId;
  });

  function signWebhook(body: Record<string, any>) {
    const rawBody = JSON.stringify(body);
    const ts = String(Date.now());
    const sig = `sha256=${crypto
      .createHmac('sha256', webhookSecret)
      .update(`${ts}.${rawBody}`, 'utf8')
      .digest('hex')}`;
    return { rawBody, ts, sig };
  }

  function makeAuthToken(userId: mongoose.Types.ObjectId, role: 'USER' | 'ADMIN' = 'USER') {
    vi.spyOn(User, 'findById').mockImplementation((id: any) => {
      if (String(id) === adminId.toString()) {
        return Promise.resolve({
          _id: adminId,
          email: 'admin@medicare.health',
          role: 'ADMIN',
          isActive: true,
        }) as any;
      }
      return {
        _id: customerId,
        email: 'patient@medicare.health',
        role: 'USER',
        isActive: true,
        select: vi.fn().mockResolvedValue({ email: 'patient@medicare.health' }),
      } as any;
    });
    return generateToken({
      userId: userId.toString(),
      email: role === 'ADMIN' ? 'admin@medicare.health' : 'patient@medicare.health',
      role,
    });
  }

  function buildOrderAndPayment(overrides: { payment?: any; order?: any } = {}) {
    const payment: any = {
      _id: paymentId,
      orderId,
      orderNumber: 'ORD-2026-900001',
      userId: customerId,
      attemptNumber: 1,
      provider: 'rozo',
      rozoAppId: 'rozoSandbox',
      rozoPaymentId: 'rozo_pay_lifecycle_1',
      originalAmountInr: 850,
      quotedUsdcAmount: '10.000000',
      quotedUsdcNumeric: 10,
      exchangeRateInrPerUsd: 85,
      rateSource: 'open_er_api',
      quoteExpiresAt: new Date(Date.now() + 900_000),
      blockchainNetwork: 'base',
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
      orderNumber: 'ORD-2026-900001',
      userId: customerId,
      subtotal: 850,
      discount: 0,
      tax: 0,
      deliveryFee: 0,
      total: 850,
      status: 'PENDING_PAYMENT',
      prescriptionStatus: 'NOT_REQUIRED',
      items: [
        {
          medicineId: medId,
          name: 'Paracetamol 650mg',
          sku: 'PARA-650',
          price: 850,
          quantity: 2,
          requiresPrescription: false,
        },
      ],
      shippingAddress: {
        fullName: 'Aarav Sen',
        phone: '+919999999999',
        addressLine1: '10 Salt Lake',
        city: 'Kolkata',
        state: 'WB',
        postalCode: '700091',
        country: 'India',
      },
      payment: {
        provider: 'rozo',
        status: 'PENDING',
        rozoPaymentId: 'rozo_pay_lifecycle_1',
      },
      paymentHistory: [],
      fulfillment: {
        triggered: false,
        fulfillmentStatus: 'AWAITING_PAYMENT',
      },
      save: vi.fn().mockResolvedValue(true),
      ...overrides.order,
    };

    return { payment, order };
  }

  function makeRemotePayment(overrides: Record<string, any> = {}) {
    return {
      id: 'rozo_pay_lifecycle_1',
      appId: 'rozoSandbox',
      orderId: 'ORD-2026-900001',
      externalId: orderId.toString(),
      status: 'payment_payout_completed',
      source: {
        chainId: 137,
        tokenSymbol: 'USDC',
        amountReceived: '10.000000',
        senderAddress: '0x2222222222222222222222222222222222222222',
        txHash: validPayinHash,
      },
      destination: {
        chainId: 8453,
        tokenSymbol: 'USDC',
        tokenAddress: baseUsdcAddr,
        receiverAddress: merchantWallet,
        amount: '10.000000',
        txHash: validPayoutHash,
      },
      metadata: {
        appId: 'rozoSandbox',
        mongoOrderId: orderId.toString(),
        orderNumber: 'ORD-2026-900001',
        userId: customerId.toString(),
      },
      ...overrides,
    };
  }

  it('payment_payin_completed transitions payment to PROCESSING and does NOT mark order PAID or trigger fulfillment', async () => {
    const { payment, order } = buildOrderAndPayment();
    const remote = makeRemotePayment({
      status: 'payment_payin_completed',
      destination: {
        chainId: 8453,
        tokenSymbol: 'USDC',
        tokenAddress: baseUsdcAddr,
        receiverAddress: merchantWallet,
        amount: '10.000000',
        // Destination payout TX does not exist yet
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(remote), { status: 200, headers: { 'Content-Type': 'application/json' } })
      )
    );
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
      return Promise.resolve(payment) as any;
    });
    vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(order);
    vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([{}] as any);
    const stockSpy = vi.spyOn(Medicine, 'findOneAndUpdate');
    const cartSpy = vi.spyOn(Cart, 'findOneAndUpdate');
    const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

    const webhookBody = {
      eventId: 'evt_payin_1',
      type: 'payment_payin_completed',
      data: remote,
    };
    const { rawBody, ts, sig } = signWebhook(webhookBody);

    const res = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('X-Rozo-Timestamp', ts)
      .set('X-Rozo-Signature', sig)
      .set('Content-Type', 'application/json')
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(payment.status).toBe('PROCESSING');
    expect(payment.paymentTxHash).toBe(validPayinHash);
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(order.payment.status).toBe('PROCESSING');
    expect(order.fulfillment.triggered).toBe(false);
    expect(stockSpy).not.toHaveBeenCalled();
    expect(cartSpy).not.toHaveBeenCalled();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ROZO_PAYMENT_PROCESSING' })
    );
  });

  it('rejects payout completion without valid destination settlement TX hash (never trusts client or incomplete webhook)', async () => {
    const token = makeAuthToken(customerId, 'USER');
    const { payment, order } = buildOrderAndPayment({ payment: { status: 'PROCESSING' } });
    const spoofedNoTxRemote = makeRemotePayment({
      status: 'payment_payout_completed',
      destination: {
        chainId: 8453,
        tokenSymbol: 'USDC',
        tokenAddress: baseUsdcAddr,
        receiverAddress: merchantWallet,
        amount: '10.000000',
        txHash: 'not-a-valid-evm-hash',
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(spoofedNoTxRemote), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    vi.spyOn(Order, 'findById').mockResolvedValue(order);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
      return { sort: vi.fn().mockResolvedValue(payment) } as any;
    });
    vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
    const stockSpy = vi.spyOn(Medicine, 'findOneAndUpdate');

    // Client sends success attach callback hoping backend trusts it
    const res = await request(app)
      .post('/api/payments/rozo/attach')
      .set('Authorization', `Bearer ${token}`)
      .send({
        orderId: orderId.toString(),
        rozoPaymentId: 'rozo_pay_lifecycle_1',
        paymentTxHash: validPayinHash,
      });

    expect(res.status).toBe(200);
    expect(payment.status).toBe('PROCESSING');
    expect(order.status).toBe('PENDING_PAYMENT');
    expect(order.fulfillment.triggered).toBe(false);
    expect(stockSpy).not.toHaveBeenCalled();
  });

  it('payment_payout_completed independently fetches ROZO, marks PAID, and triggers fulfillment strictly once', async () => {
    const { payment, order } = buildOrderAndPayment({ payment: { status: 'PROCESSING' } });
    const authoritativeRemote = makeRemotePayment({ status: 'payment_payout_completed' });

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify(authoritativeRemote), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
      return Promise.resolve(payment) as any;
    });
    vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(order);
    vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([{}] as any);
    const stockSpy = vi
      .spyOn(Medicine, 'findOneAndUpdate')
      .mockResolvedValue({ _id: medId, stock: 18 } as any);
    const cartSpy = vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);
    const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

    // Send slightly stale webhook body; controller must independently query ROZO API
    const webhookBody = {
      eventId: 'evt_payout_complete_1',
      type: 'payment_payout_completed',
      data: {
        id: 'rozo_pay_lifecycle_1',
        appId: 'rozoSandbox',
        orderId: 'ORD-2026-900001',
        status: 'payment_payout_completed',
      },
    };
    const { rawBody, ts, sig } = signWebhook(webhookBody);

    const res = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('X-Rozo-Timestamp', ts)
      .set('X-Rozo-Signature', sig)
      .set('Content-Type', 'application/json')
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(payment.status).toBe('PAID');
    expect(payment.settlementTxHash).toBe(validPayoutHash);
    expect(payment.verifiedAt).toBeInstanceOf(Date);
    expect(order.status).toBe('PAID');
    expect(order.payment.status).toBe('COMPLETED');
    expect(order.fulfillment.triggered).toBe(true);
    expect(order.fulfillment.fulfillmentStatus).toBe('QUEUED');
    expect(order.trackingNumber).toMatch(/^TRK-/);
    expect(stockSpy).toHaveBeenCalledTimes(1);
    expect(cartSpy).toHaveBeenCalledTimes(1);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ROZO_ORDER_FULFILLMENT_TRIGGERED' })
    );

    // Second reconciliation call after PAID must NEVER re-trigger stock decrement or fulfillment
    const secondCheck = await verifyAndReconcileWithRozo({
      order,
      payment,
      expectedRozoPaymentId: 'rozo_pay_lifecycle_1',
      actorType: 'SYSTEM',
    });
    expect(secondCheck.transition?.alreadyPaid).toBe(true);
    expect(stockSpy).toHaveBeenCalledTimes(1);
    expect(cartSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects and audits forged receiver wallet, wrong chain, wrong token symbol/contract, and order mismatch', async () => {
    const scenarios = [
      {
        name: 'wrong receiver wallet',
        patch: {
          destination: {
            chainId: 8453,
            tokenSymbol: 'USDC',
            tokenAddress: baseUsdcAddr,
            receiverAddress: '0x9999999999999999999999999999999999999999',
            amount: '10.000000',
            txHash: validPayoutHash,
          },
        },
        expectedMsg: 'Receiving wallet address does not match',
      },
      {
        name: 'wrong destination blockchain',
        patch: {
          destination: {
            chainId: 137,
            tokenSymbol: 'USDC',
            tokenAddress: baseUsdcAddr,
            receiverAddress: merchantWallet,
            amount: '10.000000',
            txHash: validPayoutHash,
          },
        },
        expectedMsg: 'Destination blockchain mismatch',
      },
      {
        name: 'wrong token symbol even when contract matches',
        patch: {
          destination: {
            chainId: 8453,
            tokenSymbol: 'FAKE',
            tokenAddress: baseUsdcAddr,
            receiverAddress: merchantWallet,
            amount: '10.000000',
            txHash: validPayoutHash,
          },
        },
        expectedMsg: 'Destination token symbol mismatch',
      },
      {
        name: 'wrong token contract address',
        patch: {
          destination: {
            chainId: 8453,
            tokenSymbol: 'USDC',
            tokenAddress: '0x000000000000000000000000000000000000dead',
            receiverAddress: merchantWallet,
            amount: '10.000000',
            txHash: validPayoutHash,
          },
        },
        expectedMsg: 'Destination token contract address does not match',
      },
      {
        name: 'missing order association',
        patch: {
          orderId: null,
          externalId: null,
          metadata: { appId: 'rozoSandbox' },
        },
        expectedMsg: 'lacks Medicare order association',
      },
    ];

    for (const s of scenarios) {
      const { payment, order } = buildOrderAndPayment();
      const tampered = makeRemotePayment(s.patch);
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(tampered), { status: 200, headers: { 'Content-Type': 'application/json' } })
        )
      );
      vi.spyOn(Payment, 'findOne').mockResolvedValue(null);
      vi.spyOn(Order, 'findOne').mockResolvedValue(null);
      const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

      let caught: any;
      try {
        await verifyAndReconcileWithRozo({
          order,
          payment,
          expectedRozoPaymentId: 'rozo_pay_lifecycle_1',
          actorType: 'WEBHOOK',
        });
      } catch (e) {
        caught = e;
      }

      expect(caught, `Scenario "${s.name}" should fail`).toBeInstanceOf(RozoVerificationError);
      expect(caught.message).toContain(s.expectedMsg);
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ROZO_PAYMENT_VERIFICATION_FAILED' })
      );
    }
  });

  it('payment_bounced rechecks ROZO API and preserves PROCESSING when recoverable, settles if payout landed, or marks FAILED on terminal error + expired quote', async () => {
    // A. Recoverable bounce (networkError + active quote) -> stays PROCESSING (NOT FAILED)
    {
      const { payment, order } = buildOrderAndPayment({ payment: { status: 'PROCESSING' } });
      const bouncedRemote = makeRemotePayment({
        status: 'payment_bounced',
        errorCode: 'networkError',
        destination: {
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenAddress: baseUsdcAddr,
          receiverAddress: merchantWallet,
          amount: '10.000000',
        },
      });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(bouncedRemote), { status: 200, headers: { 'Content-Type': 'application/json' } })
        )
      );
      vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
        if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
        return Promise.resolve(payment) as any;
      });
      vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
      vi.spyOn(Order, 'findOne').mockResolvedValue(null);
      vi.spyOn(Order, 'findById').mockResolvedValue(order);
      vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([{}] as any);
      const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

      const { rawBody, ts, sig } = signWebhook({
        eventId: 'evt_bounce_transient_1',
        type: 'payment_bounced',
        data: bouncedRemote,
      });

      const res = await request(app)
        .post('/api/payments/rozo/webhook')
        .set('X-Rozo-Timestamp', ts)
        .set('X-Rozo-Signature', sig)
        .set('Content-Type', 'application/json')
        .send(rawBody);

      expect(res.status).toBe(200);
      expect(payment.status).toBe('PROCESSING');
      expect(order.status).toBe('PENDING_PAYMENT');
      expect(res.body.data.paymentStatus).toBe('PROCESSING');
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ROZO_PAYMENT_BOUNCED_RECHECKED' })
      );
    }

    // B. Webhook reports payment_bounced, but ROZO API recheck returns payment_payout_completed -> fulfills cleanly!
    {
      const { payment, order } = buildOrderAndPayment({ payment: { status: 'PROCESSING' } });
      const settledRemote = makeRemotePayment({ status: 'payment_payout_completed' });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(settledRemote), { status: 200, headers: { 'Content-Type': 'application/json' } })
        )
      );
      vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
        if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
        return Promise.resolve(payment) as any;
      });
      vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
      vi.spyOn(Order, 'findOne').mockResolvedValue(null);
      vi.spyOn(Order, 'findById').mockResolvedValue(order);
      vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([{}] as any);
      vi.spyOn(Medicine, 'findOneAndUpdate').mockResolvedValue({ _id: medId, stock: 5 } as any);
      vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);

      const { rawBody, ts, sig } = signWebhook({
        eventId: 'evt_bounce_rescued_1',
        type: 'payment_bounced',
        data: { id: 'rozo_pay_lifecycle_1', appId: 'rozoSandbox', status: 'payment_bounced' },
      });

      const res = await request(app)
        .post('/api/payments/rozo/webhook')
        .set('X-Rozo-Timestamp', ts)
        .set('X-Rozo-Signature', sig)
        .set('Content-Type', 'application/json')
        .send(rawBody);

      expect(res.status).toBe(200);
      expect(payment.status).toBe('PAID');
      expect(order.status).toBe('PAID');
      expect(order.fulfillment.triggered).toBe(true);
    }

    // C. Terminal bounce errorCode ('invalidRecipient') -> marks FAILED
    {
      const { payment, order } = buildOrderAndPayment({
        payment: { status: 'PROCESSING', quoteExpiresAt: new Date(Date.now() - 1000) },
      });
      const terminalBounce = makeRemotePayment({
        status: 'payment_bounced',
        errorCode: 'invalidRecipient',
        destination: {
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenAddress: baseUsdcAddr,
          receiverAddress: merchantWallet,
          amount: '10.000000',
        },
      });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify(terminalBounce), { status: 200, headers: { 'Content-Type': 'application/json' } })
        )
      );
      vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
        if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
        return Promise.resolve(payment) as any;
      });
      vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
      vi.spyOn(Order, 'findOne').mockResolvedValue(null);
      vi.spyOn(Order, 'findById').mockResolvedValue(order);
      vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([{}] as any);
      const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

      const { rawBody, ts, sig } = signWebhook({
        eventId: 'evt_bounce_terminal_1',
        type: 'payment_bounced',
        data: terminalBounce,
      });

      const res = await request(app)
        .post('/api/payments/rozo/webhook')
        .set('X-Rozo-Timestamp', ts)
        .set('X-Rozo-Signature', sig)
        .set('Content-Type', 'application/json')
        .send(rawBody);

      expect(res.status).toBe(200);
      expect(payment.status).toBe('FAILED');
      expect(order.payment.status).toBe('FAILED');
      expect(order.status).toBe('PENDING_PAYMENT');
      expect(auditSpy).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'ROZO_PAYMENT_FAILED' })
      );
    }
  });

  it('reconcileExpiredRozoPayments rescues late settlements or expires unpaid quotes, and retry route creates attempt #2', async () => {
    // 1. Stale quote without settlement -> marked EXPIRED via reconciliation
    const expiredCandidate = buildOrderAndPayment({
      payment: {
        status: 'PENDING',
        rozoPaymentId: undefined,
        quoteExpiresAt: new Date(Date.now() - 60_000),
      },
    });
    vi.spyOn(Payment, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([expiredCandidate.payment]),
      }),
    } as any);
    vi.spyOn(Order, 'findById').mockResolvedValue(expiredCandidate.order);
    vi.spyOn(Payment, 'findById').mockResolvedValue(expiredCandidate.payment);

    const sweep = await reconcileExpiredRozoPayments({ limit: 10, actorId: adminId.toString() });
    expect(sweep).toEqual({ checked: 1, rescuedToPaidOrProcessing: 0, markedExpired: 1 });
    expect(expiredCandidate.payment.status).toBe('EXPIRED');
    expect(expiredCandidate.order.payment.status).toBe('EXPIRED');

    // 1b. Admin sweep endpoint rescues a quote past quoteExpiresAt when ROZO confirms settlement
    const rescueCandidate = buildOrderAndPayment({
      payment: {
        status: 'PENDING',
        rozoPaymentId: 'rozo_pay_lifecycle_1',
        quoteExpiresAt: new Date(Date.now() - 60_000),
      },
    });
    vi.spyOn(Payment, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([rescueCandidate.payment]),
      }),
    } as any);
    vi.spyOn(Payment, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(rescueCandidate.order);
    vi.spyOn(Payment, 'findById').mockResolvedValue(rescueCandidate.payment);
    vi.spyOn(Medicine, 'findOneAndUpdate').mockResolvedValue({ _id: medId, stock: 10 } as any);
    vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(makeRemotePayment({ status: 'payment_payout_completed' })), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const adminToken = makeAuthToken(adminId, 'ADMIN');
    const adminSweepRes = await request(app)
      .post('/api/payments/rozo/reconcile-expired')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ limit: 10 });

    expect(adminSweepRes.status).toBe(200);
    expect(adminSweepRes.body.data).toEqual({
      checked: 1,
      rescuedToPaidOrProcessing: 1,
      markedExpired: 0,
    });
    expect(rescueCandidate.payment.status).toBe('PAID');
    expect(rescueCandidate.order.status).toBe('PAID');
    expect(rescueCandidate.order.fulfillment.triggered).toBe(true);

    // 2. Customer calls POST /api/payments/rozo/retry/:orderId -> creates attempt #2 cleanly
    const token = makeAuthToken(customerId, 'USER');
    const retryPaymentId = new mongoose.Types.ObjectId('6abc5033e9e7e2d492855402');
    const retryPaymentDoc: any = {
      _id: retryPaymentId,
      orderId,
      orderNumber: expiredCandidate.order.orderNumber,
      userId: customerId,
      attemptNumber: 2,
      previousPaymentId: paymentId,
      rozoAppId: 'rozoSandbox',
      chainId: 8453,
      blockchainNetwork: 'base',
      tokenSymbol: 'USDC',
      tokenContractAddress: baseUsdcAddr,
      tokenDecimals: 6,
      receivingWalletAddress: merchantWallet,
      originalAmountInr: 850,
      quotedUsdcAmount: '10.000000',
      exchangeRateInrPerUsd: 85,
      rateSource: 'open_er_api',
      quoteExpiresAt: new Date(Date.now() + 900_000),
      status: 'PENDING',
      statusHistory: [],
      save: vi.fn().mockResolvedValue(true),
    };

    vi.spyOn(Payment, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([]),
      }),
    } as any);
    vi.spyOn(Order, 'findById').mockResolvedValue(expiredCandidate.order);
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.status?.$in) return Promise.resolve(null) as any;
      if (filter?.rozoPaymentId) return Promise.resolve(null) as any;
      return { sort: vi.fn().mockResolvedValue(expiredCandidate.payment) } as any;
    });
    vi.spyOn(Payment, 'create').mockResolvedValue([retryPaymentDoc] as any);
    vi.spyOn(Payment, 'findById').mockResolvedValue(retryPaymentDoc);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.includes('open.er-api.com')) {
          return new Response(JSON.stringify({ result: 'success', rates: { INR: 85 } }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({ id: 'rozo_retry_attempt_2', source: { receiverAddress: '0xdep2' } }),
          { status: 200 }
        );
      })
    );

    const retryRes = await request(app)
      .post(`/api/payments/rozo/retry/${orderId.toString()}`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(retryRes.status).toBe(201);
    expect(retryRes.body.data.payment.attemptNumber).toBe(2);
    expect(retryRes.body.data.rozo.rozoPaymentId).toBe('rozo_retry_attempt_2');
  });

  it('handles REFUNDED status once only, restores Medicine stock once, and blocks unauthorized admin sweep access', async () => {
    const userToken = makeAuthToken(customerId, 'USER');
    const forbiddenSweep = await request(app)
      .post('/api/payments/rozo/reconcile-expired')
      .set('Authorization', `Bearer ${userToken}`)
      .send({});
    expect(forbiddenSweep.status).toBe(403);

    const { payment, order } = buildOrderAndPayment({
      payment: {
        status: 'PAID',
        paidAt: new Date(),
        verifiedAt: new Date(),
        settlementTxHash: validPayoutHash,
      },
      order: {
        status: 'PAID',
        payment: {
          provider: 'rozo',
          status: 'COMPLETED',
          rozoPaymentId: 'rozo_pay_lifecycle_1',
        },
        fulfillment: {
          triggered: true,
          triggeredAt: new Date(),
          fulfillmentStatus: 'QUEUED',
          fulfillmentReference: 'FUL-ORD-2026-900001',
        },
      },
    });

    const refundRemote = makeRemotePayment({ status: 'payment_refunded' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify(refundRemote), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      if (filter?.orderId?.$ne) return Promise.resolve(null) as any;
      return Promise.resolve(payment) as any;
    });
    vi.spyOn(Payment, 'findById').mockResolvedValue(payment);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findById').mockResolvedValue(order);
    vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([{}] as any);
    const restockSpy = vi
      .spyOn(Medicine, 'findByIdAndUpdate')
      .mockResolvedValue({ _id: medId, stock: 20 } as any);
    const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

    const { rawBody, ts, sig } = signWebhook({
      eventId: 'evt_refund_1',
      type: 'payment_refunded',
      data: refundRemote,
    });

    const refundRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('X-Rozo-Timestamp', ts)
      .set('X-Rozo-Signature', sig)
      .set('Content-Type', 'application/json')
      .send(rawBody);

    expect(refundRes.status).toBe(200);
    expect(payment.status).toBe('REFUNDED');
    expect(order.status).toBe('REFUNDED');
    expect(order.payment.status).toBe('REFUNDED');
    expect(order.fulfillment.restockedOnRefundAt).toBeInstanceOf(Date);
    expect(restockSpy).toHaveBeenCalledTimes(1);
    expect(restockSpy.mock.calls[0][0]).toEqual(medId);
    expect(restockSpy.mock.calls[0][1]).toEqual({ $inc: { stock: 2 } });
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ROZO_PAYMENT_REFUNDED' })
    );

    // Repeat refund reconciliation must never double-restock
    await verifyAndReconcileWithRozo({
      order,
      payment,
      expectedRozoPaymentId: 'rozo_pay_lifecycle_1',
      actorType: 'SYSTEM',
    });
    expect(restockSpy).toHaveBeenCalledTimes(1);

    // Duplicate webhook delivery must only be deduplicated when prior run reached PROCESSED
    vi.spyOn(PaymentWebhookEvent, 'findOne').mockResolvedValue({
      _id: new mongoose.Types.ObjectId(),
      paymentId,
      processingStatus: 'PROCESSED',
      processingResult: 'PROCESSED',
    } as any);

    const dupWebhookRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('X-Rozo-Timestamp', ts)
      .set('X-Rozo-Signature', sig)
      .set('Content-Type', 'application/json')
      .send(rawBody);

    expect(dupWebhookRes.status).toBe(200);
    expect(dupWebhookRes.body.data.deduplicated).toBe(true);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ROZO_WEBHOOK_DUPLICATE_IGNORED' })
    );
    expect(restockSpy).toHaveBeenCalledTimes(1);
  });
});

