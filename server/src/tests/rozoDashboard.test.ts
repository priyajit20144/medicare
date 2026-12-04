import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { ENV } from '../config/env';
import { generateToken } from '../utils/jwt';
import { User } from '../models/User';
import { Order } from '../models/Order';
import { Payment } from '../models/Payment';
import { Prescription } from '../models/Prescription';
import { Appointment } from '../models/Appointment';
import { UserMembership } from '../models/Membership';
import { HealthCheckupBooking } from '../models/HealthCheckup';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';

describe('Customer Dashboard ROZO Payment Integration, Scoping & Retry Rules', () => {
  const userA = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857101');
  const userB = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857102');
  const orderCodId = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857201');
  const orderPaidRozoId = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857202');
  const orderExpiredRozoId = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857203');
  const orderBId = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857299');
  const payPaidId = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857302');
  const payExpiredId = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857303');
  const medId = new mongoose.Types.ObjectId('6abc7033e9e7e2d492857401');

  const sourceTx = `0x${'c'.repeat(64)}`;
  const settlementTx = `0x${'d'.repeat(64)}`;
  const merchantWallet = '0x1111111111111111111111111111111111111111';
  const origWallet = ENV.ROZO_MERCHANT_WALLET;

  beforeEach(() => {
    ENV.ROZO_MERCHANT_WALLET = merchantWallet;
    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    ENV.ROZO_MERCHANT_WALLET = origWallet;
  });

  function tokenFor(uid: mongoose.Types.ObjectId, role: 'USER' | 'ADMIN' = 'USER') {
    vi.spyOn(User, 'findById').mockImplementation((id: any) => {
      if (String(id) === userB.toString()) {
        return Promise.resolve({
          _id: userB,
          fullName: 'Customer B',
          email: 'b@medicare.health',
          role,
          isActive: true,
        }) as any;
      }
      return Promise.resolve({
        _id: userA,
        fullName: 'Customer A',
        email: 'a@medicare.health',
        role,
        isActive: true,
      }) as any;
    });
    return generateToken({
      userId: uid.toString(),
      email: uid.equals(userB) ? 'b@medicare.health' : 'a@medicare.health',
      role,
    });
  }

  function sampleOrders() {
    const codOrder: any = {
      _id: orderCodId,
      orderNumber: 'ORD-2026-COD001',
      userId: userA,
      total: 420,
      subtotal: 420,
      discount: 0,
      tax: 0,
      deliveryFee: 0,
      status: 'DELIVERED',
      items: [{ medicineId: medId, name: 'Amoxicillin', sku: 'AMOX-1', quantity: 1, price: 420, requiresPrescription: false }],
      shippingAddress: { fullName: 'Customer A', phone: '999', addressLine1: '1 St', city: 'Kolkata', state: 'WB', postalCode: '700001', country: 'India' },
      payment: { provider: 'cod', status: 'COMPLETED', transactionId: 'COD-ORD-2026-COD001' },
      createdAt: new Date('2026-11-01T10:00:00.000Z'),
    };

    const paidRozoOrder: any = {
      _id: orderPaidRozoId,
      orderNumber: 'ORD-2026-ROZO01',
      userId: userA,
      total: 850,
      subtotal: 850,
      discount: 0,
      tax: 0,
      deliveryFee: 0,
      status: 'PAID',
      items: [{ medicineId: medId, name: 'Atorvastatin 10mg', sku: 'ATOR-10', quantity: 2, price: 425, requiresPrescription: true }],
      shippingAddress: { fullName: 'Customer A', phone: '999', addressLine1: '1 St', city: 'Kolkata', state: 'WB', postalCode: '700001', country: 'India' },
      payment: {
        provider: 'rozo',
        status: 'COMPLETED',
        rozoPaymentId: 'rozo_paid_01',
        paymentTxHash: sourceTx,
        settlementTxHash: settlementTx,
        blockchainNetwork: 'Base',
        chainId: 8453,
        tokenSymbol: 'USDC',
        quotedUsdcAmount: '10.000000',
        paidAt: new Date('2026-12-01T10:05:00.000Z'),
        verifiedAt: new Date('2026-12-01T10:05:05.000Z'),
      },
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
    };

    const expiredRozoOrder: any = {
      _id: orderExpiredRozoId,
      orderNumber: 'ORD-2026-ROZO02',
      userId: userA,
      total: 1700,
      subtotal: 1700,
      discount: 0,
      tax: 0,
      deliveryFee: 0,
      status: 'PENDING_PAYMENT',
      items: [{ medicineId: medId, name: 'Metformin XR', sku: 'MET-500', quantity: 2, price: 850, requiresPrescription: false }],
      shippingAddress: { fullName: 'Customer A', phone: '999', addressLine1: '1 St', city: 'Kolkata', state: 'WB', postalCode: '700001', country: 'India' },
      payment: {
        provider: 'rozo',
        status: 'EXPIRED',
        rozoPaymentId: 'rozo_expired_02',
        blockchainNetwork: 'Base',
        chainId: 8453,
        tokenSymbol: 'USDC',
        quotedUsdcAmount: '20.000000',
      },
      createdAt: new Date('2026-12-02T10:00:00.000Z'),
    };

    const paidPayment: any = {
      _id: payPaidId,
      orderId: orderPaidRozoId,
      orderNumber: 'ORD-2026-ROZO01',
      userId: userA,
      attemptNumber: 1,
      provider: 'rozo',
      originalAmountInr: 850,
      quotedUsdcAmount: '10.000000',
      paidUsdcAmount: '10.000000',
      exchangeRateInrPerUsd: 85,
      blockchainNetwork: 'Base',
      chainId: 8453,
      sourceChainId: 137,
      tokenSymbol: 'USDC',
      paymentTxHash: sourceTx,
      settlementTxHash: settlementTx,
      status: 'PAID',
      paymentCreatedAt: new Date('2026-12-01T10:00:00.000Z'),
      verifiedAt: new Date('2026-12-01T10:05:05.000Z'),
      paidAt: new Date('2026-12-01T10:05:00.000Z'),
    };

    const expiredPayment: any = {
      _id: payExpiredId,
      orderId: orderExpiredRozoId,
      orderNumber: 'ORD-2026-ROZO02',
      userId: userA,
      attemptNumber: 1,
      provider: 'rozo',
      originalAmountInr: 1700,
      quotedUsdcAmount: '20.000000',
      exchangeRateInrPerUsd: 85,
      blockchainNetwork: 'Base',
      chainId: 8453,
      tokenSymbol: 'USDC',
      status: 'EXPIRED',
      failureReason: 'Quote expired prior to verified settlement.',
      paymentCreatedAt: new Date('2026-12-02T10:00:00.000Z'),
    };

    return { codOrder, paidRozoOrder, expiredRozoOrder, paidPayment, expiredPayment };
  }

  it('GET /api/orders/my preserves legacy COD orders, attaches ROZO hashes/USDC details, and gates canRetryPayment accurately', async () => {
    const tokenA = tokenFor(userA);
    const { codOrder, paidRozoOrder, expiredRozoOrder, paidPayment, expiredPayment } = sampleOrders();

    vi.spyOn(Order, 'countDocuments').mockResolvedValue(3);
    const orderFindSpy = vi.spyOn(Order, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({
        skip: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([expiredRozoOrder, paidRozoOrder, codOrder]),
        }),
      }),
    } as any);

    const paymentFindSpy = vi.spyOn(Payment, 'find').mockReturnValue({
      sort: vi.fn().mockResolvedValue([expiredPayment, paidPayment]),
    } as any);

    const res = await request(app)
      .get('/api/orders/my')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.status).toBe(200);
    expect(orderFindSpy).toHaveBeenCalledWith(expect.objectContaining({ userId: userA }));
    expect(paymentFindSpy).toHaveBeenCalledWith(expect.objectContaining({ userId: userA }));

    const list = res.body.data.orders;
    expect(list).toHaveLength(3);

    const retryableItem = list.find((o: any) => o._id === orderExpiredRozoId.toString());
    const paidItem = list.find((o: any) => o._id === orderPaidRozoId.toString());
    const legacyCod = list.find((o: any) => o._id === orderCodId.toString());

    expect(retryableItem.canRetryPayment).toBe(true);
    expect(retryableItem.latestPayment.status).toBe('EXPIRED');

    expect(paidItem.canRetryPayment).toBe(false);
    expect(paidItem.latestPayment.status).toBe('PAID');
    expect(paidItem.latestPayment.paymentTxHash).toBe(sourceTx);
    expect(paidItem.latestPayment.settlementTxHash).toBe(settlementTx);
    expect(paidItem.latestPayment.quotedUsdcAmount).toBe('10.000000');

    expect(legacyCod.payment.provider).toBe('cod');
    expect(legacyCod.latestPayment).toBeNull();
    expect(legacyCod.canRetryPayment).toBe(false);
  });

  it('GET /api/user/dashboard-summary returns scoped previous orders + recent ROZO payments', async () => {
    const tokenA = tokenFor(userA);
    const { codOrder, paidRozoOrder, paidPayment } = sampleOrders();

    vi.spyOn(Order, 'countDocuments').mockResolvedValue(2);
    vi.spyOn(Order, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue([paidRozoOrder, codOrder]),
      }),
    } as any);
    vi.spyOn(Prescription, 'countDocuments').mockResolvedValue(0);
    vi.spyOn(Prescription, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([]) }),
    } as any);
    vi.spyOn(Appointment, 'find').mockReturnValue({
      populate: vi.fn().mockReturnValue({
        sort: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([]) }),
      }),
    } as any);
    vi.spyOn(UserMembership, 'findOne').mockReturnValue({
      populate: vi.fn().mockResolvedValue(null),
    } as any);
    vi.spyOn(HealthCheckupBooking, 'find').mockReturnValue({
      populate: vi.fn().mockReturnValue({
        populate: vi.fn().mockReturnValue({
          sort: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([]) }),
        }),
      }),
    } as any);
    vi.spyOn(Notification, 'countDocuments').mockResolvedValue(1);
    vi.spyOn(Payment, 'countDocuments').mockResolvedValue(1);

    vi.spyOn(Payment, 'find').mockImplementation((filter: any) => {
      if (filter?.orderId?.$in) {
        return { sort: vi.fn().mockResolvedValue([paidPayment]) } as any;
      }
      return {
        populate: vi.fn().mockReturnValue({
          sort: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([paidPayment]) }),
        }),
      } as any;
    });

    const res = await request(app)
      .get('/api/user/dashboard-summary')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.status).toBe(200);
    expect(res.body.data.metrics.rozoPaymentsCount).toBe(1);
    expect(res.body.data.recentOrders).toHaveLength(2);
    expect(res.body.data.recentOrders[0].latestPayment.settlementTxHash).toBe(settlementTx);
    expect(res.body.data.recentPayments).toHaveLength(1);
  });

  it('prevents Customer B from viewing or retrying Customer A orders & payment history, and blocks unsafe retries', async () => {
    const tokenB = tokenFor(userB);
    const { paidRozoOrder, paidPayment } = sampleOrders();

    // 1. Customer B tries GET /api/orders/:orderA -> 403
    vi.spyOn(Order, 'findById').mockImplementation(() => ({
      populate: vi.fn().mockResolvedValue(paidRozoOrder),
      select: vi.fn().mockResolvedValue(paidRozoOrder),
    }) as any);

    const viewForbidden = await request(app)
      .get(`/api/orders/${orderPaidRozoId.toString()}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(viewForbidden.status).toBe(403);

    // 2. Customer B tries GET /api/payments/rozo/history?orderId=<orderA> -> 403
    const historyForbidden = await request(app)
      .get(`/api/payments/rozo/history?orderId=${orderPaidRozoId.toString()}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(historyForbidden.status).toBe(403);

    // 3. Customer B tries POST /api/payments/rozo/retry/:orderA -> 403
    vi.spyOn(Order, 'findById').mockResolvedValue(paidRozoOrder);
    const retryForbidden = await request(app)
      .post(`/api/payments/rozo/retry/${orderPaidRozoId.toString()}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({});
    expect(retryForbidden.status).toBe(403);

    // 4. Customer A tries POST /api/payments/rozo/retry/:paidOrder -> 409 (not safely retryable)
    const tokenA = tokenFor(userA);
    vi.spyOn(Payment, 'find').mockReturnValue({
      sort: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([]) }),
    } as any);
    vi.spyOn(Payment, 'findOne').mockReturnValue({
      sort: vi.fn().mockResolvedValue(paidPayment),
    } as any);

    const retryPaidRes = await request(app)
      .post(`/api/payments/rozo/retry/${orderPaidRozoId.toString()}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({});
    expect(retryPaidRes.status).toBe(409);

    // 5. Customer A owns a PENDING order that is NOT retryable vs EXPIRED order
    vi.spyOn(Order, 'findById').mockReturnValue({
      populate: vi.fn().mockResolvedValue(paidRozoOrder),
    } as any);
    vi.spyOn(Payment, 'find').mockReturnValue({
      sort: vi.fn().mockResolvedValue([paidPayment]),
    } as any);

    const detailOk = await request(app)
      .get(`/api/orders/${orderPaidRozoId.toString()}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(detailOk.status).toBe(200);
    expect(detailOk.body.data.canRetryPayment).toBe(false);
    expect(detailOk.body.data.paymentAttempts).toHaveLength(1);
    expect(detailOk.body.data.items[0].name).toBe('Atorvastatin 10mg');
  });
});

