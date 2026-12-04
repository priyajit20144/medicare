import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { ENV } from '../config/env';
import { generateToken } from '../utils/jwt';
import { User } from '../models/User';
import { Order } from '../models/Order';
import { Payment, PaymentWebhookEvent } from '../models/Payment';
import { Medicine } from '../models/Medicine';
import { Cart } from '../models/Cart';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { emailService } from '../services/emailService';

describe('Admin ROZO Payment Management, RBAC, Audit & Security Tests', () => {
  const adminId = new mongoose.Types.ObjectId('6abc8033e9e7e2d492858100');
  const ordinaryUserId = new mongoose.Types.ObjectId('6abc8033e9e7e2d492858101');
  const pharmacistId = new mongoose.Types.ObjectId('6abc8033e9e7e2d492858102');
  const orderId = new mongoose.Types.ObjectId('6abc8033e9e7e2d492858201');
  const paymentId = new mongoose.Types.ObjectId('6abc8033e9e7e2d492858301');
  const medId = new mongoose.Types.ObjectId('6abc8033e9e7e2d492858401');

  const merchantWallet = '0x1111111111111111111111111111111111111111';
  const baseUsdcAddr = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const validPayinHash = `0x${'5'.repeat(64)}`;
  const validPayoutHash = `0x${'6'.repeat(64)}`;
  const origWallet = ENV.ROZO_MERCHANT_WALLET;
  const origAppId = ENV.ROZO_APP_ID;

  beforeEach(() => {
    ENV.ROZO_MERCHANT_WALLET = merchantWallet;
    ENV.ROZO_APP_ID = 'rozoSandbox';
    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    vi.spyOn(Notification, 'create').mockResolvedValue({} as any);
    vi.spyOn(emailService, 'sendOrderConfirmation').mockResolvedValue(true as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    ENV.ROZO_MERCHANT_WALLET = origWallet;
    ENV.ROZO_APP_ID = origAppId;
  });

  function mockActor(uid: mongoose.Types.ObjectId, role: 'USER' | 'DOCTOR' | 'PHARMACIST' | 'ADMIN') {
    vi.spyOn(User, 'findById').mockReturnValue({
      _id: uid,
      fullName: `${role} Actor`,
      email: `${role.toLowerCase()}@medicare.health`,
      role,
      isActive: true,
      select: vi.fn().mockResolvedValue({ email: `${role.toLowerCase()}@medicare.health` }),
    } as any);
    return generateToken({
      userId: uid.toString(),
      email: `${role.toLowerCase()}@medicare.health`,
      role,
    });
  }

  function samplePaymentRecord(overrides: Record<string, any> = {}) {
    return {
      _id: paymentId,
      orderId: {
        _id: orderId,
        orderNumber: 'ORD-2026-ADMIN01',
        status: 'PENDING_PAYMENT',
        total: 850,
        items: [{ medicineId: medId, name: 'Atorvastatin 10mg', sku: 'ATOR-10', quantity: 2 }],
        shippingAddress: { fullName: 'Alice Sen', city: 'Kolkata' },
      },
      orderNumber: 'ORD-2026-ADMIN01',
      userId: {
        _id: ordinaryUserId,
        fullName: 'Alice Sen',
        email: 'alice@medicare.health',
        phone: '+919999999999',
      },
      attemptNumber: 1,
      provider: 'rozo',
      medicines: [{ medicineId: medId, name: 'Atorvastatin 10mg', sku: 'ATOR-10', quantity: 2, lineTotalInr: 850 }],
      originalAmountInr: 850,
      quotedUsdcAmount: '10.000000',
      quotedUsdcNumeric: 10,
      exchangeRateInrPerUsd: 85,
      rateSource: 'open_er_api',
      quoteExpiresAt: new Date(Date.now() + 600_000),
      rozoAppId: 'rozoSandbox',
      rozoPaymentId: 'rozo_admin_test_1',
      blockchainNetwork: 'Base',
      chainId: 8453,
      sourceChainId: 137,
      tokenSymbol: 'USDC',
      tokenContractAddress: baseUsdcAddr,
      receivingWalletAddress: merchantWallet,
      paymentTxHash: validPayinHash,
      settlementTxHash: undefined,
      status: 'PROCESSING',
      paymentCreatedAt: new Date('2026-12-03T10:00:00.000Z'),
      statusHistory: [],
      ...overrides,
    };
  }

  it('enforces existing admin JWT + ADMIN role authorization across all /api/admin/payments endpoints', async () => {
    // 1. Unauthenticated -> 401
    const unauth = await request(app).get('/api/admin/payments');
    expect(unauth.status).toBe(401);

    // 2. Ordinary USER -> 403 on list, export, detail, reconcile, status override
    const userToken = mockActor(ordinaryUserId, 'USER');
    const [r1, r2, r3, r4, r5] = await Promise.all([
      request(app).get('/api/admin/payments').set('Authorization', `Bearer ${userToken}`),
      request(app).get('/api/admin/payments/export').set('Authorization', `Bearer ${userToken}`),
      request(app).get(`/api/admin/payments/${paymentId.toString()}`).set('Authorization', `Bearer ${userToken}`),
      request(app).post(`/api/admin/payments/${paymentId.toString()}/reconcile`).set('Authorization', `Bearer ${userToken}`).send({}),
      request(app).patch(`/api/admin/payments/${paymentId.toString()}/status`).set('Authorization', `Bearer ${userToken}`).send({ status: 'PAID' }),
    ]);

    expect(r1.status).toBe(403);
    expect(r2.status).toBe(403);
    expect(r3.status).toBe(403);
    expect(r4.status).toBe(403);
    expect(r5.status).toBe(403);

    // 3. PHARMACIST cannot access admin payments console -> 403
    const pharmToken = mockActor(pharmacistId, 'PHARMACIST');
    const pharmRes = await request(app)
      .get('/api/admin/payments')
      .set('Authorization', `Bearer ${pharmToken}`);
    expect(pharmRes.status).toBe(403);
  });

  it('lists, filters (FAILED_OR_EXPIRED, PENDING, PAID), searches by orderId/customer, and returns full transaction detail + history', async () => {
    const adminToken = mockActor(adminId, 'ADMIN');
    const rec = samplePaymentRecord();

    const userFindSpy = vi.spyOn(User, 'find').mockReturnValue({
      select: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([{ _id: ordinaryUserId }]),
      }),
    } as any);

    const paymentFindSpy = vi.spyOn(Payment, 'find').mockReturnValue({
      populate: vi.fn().mockReturnValue({
        populate: vi.fn().mockReturnValue({
          sort: vi.fn().mockReturnValue({
            skip: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([rec]),
            }),
          }),
        }),
      }),
    } as any);
    vi.spyOn(Payment, 'countDocuments').mockResolvedValue(1);
    vi.spyOn(Payment, 'aggregate').mockResolvedValue([
      { _id: 'PAID', count: 3, totalInr: 2550, totalUsdc: 30 },
      { _id: 'PROCESSING', count: 1, totalInr: 850, totalUsdc: 10 },
      { _id: 'FAILED', count: 2, totalInr: 1700, totalUsdc: 20 },
      { _id: 'EXPIRED', count: 1, totalInr: 850, totalUsdc: 10 },
    ] as any);

    const listRes = await request(app)
      .get('/api/admin/payments?status=FAILED_OR_EXPIRED&search=Alice')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(listRes.status).toBe(200);
    expect(userFindSpy).toHaveBeenCalled();
    expect(paymentFindSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: { $in: ['FAILED', 'EXPIRED'] },
        $or: expect.arrayContaining([
          expect.objectContaining({ userId: { $in: [ordinaryUserId] } }),
        ]),
      })
    );
    expect(listRes.body.data.summary.paidCount).toBe(3);
    expect(listRes.body.data.summary.failedCount).toBe(2);
    expect(listRes.body.data.summary.expiredCount).toBe(1);

    // Inspect transaction detail + history
    vi.spyOn(Payment, 'findById').mockReturnValue({
      populate: vi.fn().mockReturnValue({
        populate: vi.fn().mockResolvedValue(rec),
      }),
    } as any);
    vi.spyOn(Payment, 'find').mockReturnValue({
      sort: vi.fn().mockResolvedValue([rec]),
    } as any);
    vi.spyOn(PaymentWebhookEvent, 'find').mockReturnValue({
      select: vi.fn().mockReturnValue({
        sort: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as any);
    vi.spyOn(AuditLog, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([{ _id: 'log_1', action: 'ROZO_PAYMENT_PROCESSING' }]),
      }),
    } as any);

    const detailRes = await request(app)
      .get(`/api/admin/payments/${paymentId.toString()}`)
      .set('Authorization', `Bearer ${adminToken}`);

    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.payment.rozoPaymentId).toBe('rozo_admin_test_1');
    expect(detailRes.body.data.attemptHistory).toHaveLength(1);
    expect(detailRes.body.data.auditLogs).toHaveLength(1);
  });

  it('strictly blocks admin from marking an unverified ROZO payment PAID across payment and order routes, logging audit events', async () => {
    const adminToken = mockActor(adminId, 'ADMIN');
    const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

    // 1. Direct manual status override -> 403 + audit
    const blockManual = await request(app)
      .patch(`/api/admin/payments/${paymentId.toString()}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PAID' });

    expect(blockManual.status).toBe(403);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMIN_UNVERIFIED_PAYMENT_OVERRIDE_BLOCKED' })
    );

    // 2. Manual forcePaid passed to reconcile endpoint -> 403 + audit
    const blockForce = await request(app)
      .post(`/api/admin/payments/${paymentId.toString()}/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ forcePaid: true, status: 'PAID' });

    expect(blockForce.status).toBe(403);

    // 3. Admin attempts PATCH /api/orders/admin/:id/status to PAID on unverified ROZO order -> 403 + audit
    const unverifiedOrder: any = {
      _id: orderId,
      orderNumber: 'ORD-2026-UNVERIFIED',
      userId: ordinaryUserId,
      status: 'PENDING_PAYMENT',
      payment: { provider: 'rozo', status: 'PROCESSING' },
      save: vi.fn(),
    };
    vi.spyOn(Order, 'findById').mockResolvedValue(unverifiedOrder);
    vi.spyOn(Payment, 'findOne').mockResolvedValue(null);

    const blockOrderPaid = await request(app)
      .patch(`/api/orders/admin/${orderId.toString()}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'PAID' });

    expect(blockOrderPaid.status).toBe(403);
    expect(unverifiedOrder.save).not.toHaveBeenCalled();
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMIN_UNVERIFIED_PAYMENT_OVERRIDE_BLOCKED' })
    );
  });

  it('allows admin to run authoritative ROZO API reconciliation and exports sanitized CSV with audit logging', async () => {
    const adminToken = mockActor(adminId, 'ADMIN');
    const auditSpy = vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

    // 1. Authoritative ROZO reconciliation
    const localPayment: any = {
      _id: paymentId,
      orderId,
      orderNumber: 'ORD-2026-ADMIN01',
      userId: ordinaryUserId,
      rozoAppId: 'rozoSandbox',
      rozoPaymentId: 'rozo_admin_test_1',
      originalAmountInr: 850,
      quotedUsdcAmount: '10.000000',
      quotedUsdcNumeric: 10,
      chainId: 8453,
      blockchainNetwork: 'Base',
      tokenSymbol: 'USDC',
      tokenContractAddress: baseUsdcAddr,
      receivingWalletAddress: merchantWallet,
      status: 'PROCESSING',
      statusHistory: [],
      save: vi.fn().mockResolvedValue(true),
    };
    const localOrder: any = {
      _id: orderId,
      orderNumber: 'ORD-2026-ADMIN01',
      userId: ordinaryUserId,
      total: 850,
      status: 'PENDING_PAYMENT',
      prescriptionStatus: 'NOT_REQUIRED',
      items: [{ medicineId: medId, name: 'Atorvastatin 10mg', quantity: 2, requiresPrescription: false }],
      shippingAddress: { addressLine1: '10 St', city: 'Kolkata', state: 'WB' },
      payment: { provider: 'rozo', status: 'PROCESSING', rozoPaymentId: 'rozo_admin_test_1' },
      paymentHistory: [],
      fulfillment: { triggered: false, fulfillmentStatus: 'AWAITING_PAYMENT' },
      save: vi.fn().mockResolvedValue(true),
    };

    const authoritativeRemote = {
      id: 'rozo_admin_test_1',
      appId: 'rozoSandbox',
      orderId: 'ORD-2026-ADMIN01',
      status: 'payment_payout_completed',
      source: {
        chainId: 137,
        tokenSymbol: 'USDC',
        amountReceived: '10.000000',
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
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(authoritativeRemote), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    vi.spyOn(Payment, 'findOne').mockResolvedValue(null);
    vi.spyOn(Order, 'findOne').mockResolvedValue(null);
    vi.spyOn(Payment, 'findById').mockImplementation(() => ({
      populate: vi.fn().mockReturnValue({
        populate: vi.fn().mockResolvedValue(localPayment),
      }),
      then: (resolve: any) => resolve(localPayment),
    }) as any);
    vi.spyOn(Order, 'findById').mockResolvedValue(localOrder);
    vi.spyOn(Medicine, 'findOneAndUpdate').mockResolvedValue({ _id: medId, stock: 10 } as any);
    vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);

    const reconcileRes = await request(app)
      .post(`/api/admin/payments/${paymentId.toString()}/reconcile`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});

    expect(reconcileRes.status).toBe(200);
    expect(localPayment.status).toBe('PAID');
    expect(localOrder.status).toBe('PAID');
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMIN_PAYMENT_RECONCILED' })
    );

    // 2. CSV Export with formula injection neutralization + audit logging
    const csvRow = samplePaymentRecord({
      status: 'PAID',
      settlementTxHash: validPayoutHash,
      verifiedAt: new Date('2026-12-03T10:05:00.000Z'),
      userId: { fullName: '=EVIL_FORMULA()', email: 'alice@medicare.health', phone: '+919999999999' },
    });
    vi.spyOn(Payment, 'find').mockReturnValue({
      populate: vi.fn().mockReturnValue({
        populate: vi.fn().mockReturnValue({
          sort: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([csvRow]),
          }),
        }),
      }),
    } as any);

    const exportRes = await request(app)
      .get('/api/admin/payments/export?status=PAID')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');
    expect(exportRes.text).toContain('Order Number,Order Mongo ID,Order Confirmation Status');
    expect(exportRes.text).toContain("'=EVIL_FORMULA()");
    expect(exportRes.text).toContain(validPayoutHash);
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMIN_PAYMENTS_EXPORTED' })
    );
  });
});

