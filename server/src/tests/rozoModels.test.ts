import { describe, it, expect, vi, afterEach } from 'vitest';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import {
  Payment,
  PaymentWebhookEvent,
  canTransitionPaymentStatus,
} from '../models/Payment';
import { Medicine } from '../models/Medicine';
import { Cart } from '../models/Cart';
import {
  createPendingRozoOrderAndPayment,
  applyRozoPaymentTransition,
} from '../services/paymentPersistenceService';
import { runInMongoTransaction } from '../utils/mongoTransaction';

describe('ROZO Crypto Payment & Order MongoDB Schemas & Transactions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates Payment schema with all 15 required fields and 6 payment statuses', () => {
    const orderId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const medicineId = new mongoose.Types.ObjectId();
    const now = new Date();

    const payment = new Payment({
      orderId,
      orderNumber: 'ORD-2026-100001',
      userId,
      attemptNumber: 1,
      provider: 'rozo',
      medicines: [
        {
          medicineId,
          name: 'Ibuprofen 400mg',
          sku: 'IBU-400',
          quantity: 2,
          unitPriceInr: 425,
          discountPriceInr: 400,
          lineTotalInr: 800,
          requiresPrescription: false,
        },
      ],
      originalAmountInr: 849,
      subtotalInr: 850,
      discountInr: 50,
      taxInr: 40,
      deliveryFeeInr: 9,
      quotedUsdcAmount: '9.988235',
      quotedUsdcNumeric: 9.988235,
      exchangeRateInrPerUsd: 85.0,
      rateSource: 'live_fx',
      quoteExpiresAt: new Date(now.getTime() + 15 * 60 * 1000),
      rozoAppId: 'rozoSandbox',
      rozoPaymentId: 'rozo_pay_123456',
      paymentTxHash: '0xabc123payin',
      settlementTxHash: '0xdef456payout',
      blockchainNetwork: 'Base',
      chainId: 8453,
      tokenSymbol: 'USDC',
      tokenContractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      tokenDecimals: 6,
      receivingWalletAddress: '0x1111111111111111111111111111111111111111',
      status: 'PENDING',
      paymentCreatedAt: now,
      verifiedAt: undefined,
      statusHistory: [
        {
          toStatus: 'PENDING',
          reason: 'Quote initialized',
          actorType: 'USER',
          timestamp: now,
        },
      ],
    });

    const validationError = payment.validateSync();
    expect(validationError).toBeUndefined();

    // Verify all 6 required statuses pass enum validation
    for (const st of ['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED'] as const) {
      payment.status = st;
      expect(payment.validateSync()).toBeUndefined();
    }
  });

  it('declares unique partial indexes to prevent duplicate active payments & deduplicate webhooks', () => {
    const paymentIndexes = Payment.schema.indexes();
    const activeOrderIndex = paymentIndexes.find(
      ([fields, opts]) => fields.orderId === 1 && opts?.unique === true
    );
    expect(activeOrderIndex).toBeTruthy();
    expect(activeOrderIndex?.[1]?.partialFilterExpression).toEqual({
      status: { $in: ['PENDING', 'PROCESSING', 'PAID'] },
    });

    const rozoIdIndex = paymentIndexes.find(
      ([fields, opts]) => fields.rozoPaymentId === 1 && opts?.unique === true
    );
    expect(rozoIdIndex).toBeTruthy();
    expect(rozoIdIndex?.[1]?.partialFilterExpression).toEqual({
      rozoPaymentId: { $type: 'string' },
    });

    const webhookIndexes = PaymentWebhookEvent.schema.indexes();
    const dedupIndex = webhookIndexes.find(
      ([fields, opts]) =>
        fields.provider === 1 && fields.eventKey === 1 && opts?.unique === true
    );
    expect(dedupIndex).toBeTruthy();

    const orderIndexes = Order.schema.indexes();
    const orderPaymentRefIndex = orderIndexes.find(
      ([fields]) => fields['payment.paymentId'] === 1
    );
    expect(orderPaymentRefIndex).toBeTruthy();
  });

  it('enforces valid payment status transitions only', () => {
    expect(canTransitionPaymentStatus('PENDING', 'PROCESSING')).toBe(true);
    expect(canTransitionPaymentStatus('PENDING', 'PAID')).toBe(true);
    expect(canTransitionPaymentStatus('PROCESSING', 'PAID')).toBe(true);
    expect(canTransitionPaymentStatus('PAID', 'REFUNDED')).toBe(true);

    expect(canTransitionPaymentStatus('PAID', 'PENDING')).toBe(false);
    expect(canTransitionPaymentStatus('PAID', 'FAILED')).toBe(false);
    expect(canTransitionPaymentStatus('EXPIRED', 'PAID')).toBe(false);
    expect(canTransitionPaymentStatus('FAILED', 'PAID')).toBe(false);
    expect(canTransitionPaymentStatus('REFUNDED', 'PAID')).toBe(false);
  });

  it('creates PENDING_PAYMENT order and PENDING payment on initiation without marking paid or decrementing stock', async () => {
    const orderId = new mongoose.Types.ObjectId();
    const paymentId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const medicineId = new mongoose.Types.ObjectId();

    const savedOrderDoc: any = {
      _id: orderId,
      orderNumber: 'ORD-2026-888111',
      payment: { status: 'PENDING', provider: 'rozo' },
      paymentHistory: [],
      status: 'PENDING_PAYMENT',
      save: vi.fn().mockResolvedValue(true),
    };

    const orderCreateSpy = vi.spyOn(Order, 'create').mockResolvedValue([savedOrderDoc] as any);
    const paymentCreateSpy = vi
      .spyOn(Payment, 'create')
      .mockResolvedValue([{ _id: paymentId, status: 'PENDING' }] as any);
    const medUpdateSpy = vi.spyOn(Medicine, 'findOneAndUpdate');
    const cartUpdateSpy = vi.spyOn(Cart, 'findOneAndUpdate');

    const res = await createPendingRozoOrderAndPayment({
      orderNumber: 'ORD-2026-888111',
      userId,
      items: [
        {
          medicineId,
          name: 'Paracetamol 500mg',
          sku: 'PARA-500',
          quantity: 1,
          price: 595,
          requiresPrescription: false,
        },
      ],
      subtotal: 595,
      discount: 0,
      tax: 29.75,
      deliveryFee: 49,
      totalInr: 673.75,
      shippingAddress: {
        fullName: 'Anita Roy',
        phone: '+919876543210',
        addressLine1: '12 Park Street',
        city: 'Kolkata',
        state: 'West Bengal',
        postalCode: '700016',
        country: 'India',
      },
      rozoAppId: 'rozoSandbox',
      quotedUsdcAmount: '7.926471',
      exchangeRateInrPerUsd: 85,
      quoteExpiresAt: new Date(Date.now() + 900_000),
      blockchainNetwork: 'Base',
      chainId: 8453,
      tokenSymbol: 'USDC',
      tokenContractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      tokenDecimals: 6,
      receivingWalletAddress: '0x1111111111111111111111111111111111111111',
    });

    expect(orderCreateSpy).toHaveBeenCalledTimes(1);
    const createdOrderArg = (orderCreateSpy.mock.calls[0][0] as any[])[0];
    expect(createdOrderArg.status).toBe('PENDING_PAYMENT');
    expect(createdOrderArg.payment.status).toBe('PENDING');
    expect(createdOrderArg.payment.paidAt).toBeUndefined();
    expect(createdOrderArg.payment.verifiedAt).toBeUndefined();

    expect(paymentCreateSpy).toHaveBeenCalledTimes(1);
    const createdPaymentArg = (paymentCreateSpy.mock.calls[0][0] as any[])[0];
    expect(createdPaymentArg.status).toBe('PENDING');
    expect(createdPaymentArg.verifiedAt).toBeUndefined();

    expect(res.order.payment.paymentId).toEqual(paymentId);
    expect(medUpdateSpy).not.toHaveBeenCalled();
    expect(cartUpdateSpy).not.toHaveBeenCalled();
  });

  it('deduplicates repeated webhook events safely without re-mutating payment or order', async () => {
    const dupErr: any = new Error('Duplicate key error');
    dupErr.code = 11000;
    vi.spyOn(PaymentWebhookEvent, 'create').mockRejectedValue(dupErr);
    const findPaymentSpy = vi.spyOn(Payment, 'findOne');

    const outcome = await applyRozoPaymentTransition({
      rozoPaymentId: 'rozo_pay_dup_1',
      targetStatus: 'PAID',
      reason: 'Webhook payment_payout_completed',
      actorType: 'WEBHOOK',
      webhookDedup: {
        eventKey: 'evt_payout_123',
        eventType: 'payment_payout_completed',
        payloadHash: 'sha256_abc',
        signatureVerified: true,
      },
    });

    expect(outcome.deduplicated).toBe(true);
    expect(outcome.payment).toBeNull();
    expect(findPaymentSpy).not.toHaveBeenCalled();
  });

  it('transitions order, decrements stock, and clears cart when webhook verifies PAID settlement', async () => {
    const orderId = new mongoose.Types.ObjectId();
    const paymentId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    const medicineId = new mongoose.Types.ObjectId();

    vi.spyOn(PaymentWebhookEvent, 'create').mockResolvedValue([{}] as any);

    const mockPayment: any = {
      _id: paymentId,
      orderId,
      provider: 'rozo',
      rozoPaymentId: 'rozo_pay_999',
      originalAmountInr: 1000,
      quotedUsdcAmount: '11.764706',
      status: 'PROCESSING',
      statusHistory: [],
      save: vi.fn().mockResolvedValue(true),
    };

    const mockOrder: any = {
      _id: orderId,
      userId,
      status: 'PENDING_PAYMENT',
      prescriptionStatus: 'NOT_REQUIRED',
      items: [{ medicineId, name: 'Vitamin D3', quantity: 2, requiresPrescription: false }],
      payment: { provider: 'rozo', status: 'PENDING' },
      paymentHistory: [],
      save: vi.fn().mockResolvedValue(true),
    };

    vi.spyOn(Payment, 'findOne').mockResolvedValue(mockPayment);
    vi.spyOn(Order, 'findById').mockResolvedValue(mockOrder);
    const stockSpy = vi
      .spyOn(Medicine, 'findOneAndUpdate')
      .mockResolvedValue({ _id: medicineId, stock: 8 } as any);
    const cartSpy = vi.spyOn(Cart, 'findOneAndUpdate').mockResolvedValue({} as any);

    const result = await applyRozoPaymentTransition({
      rozoPaymentId: 'rozo_pay_999',
      targetStatus: 'PAID',
      paymentTxHash: '0xpayin_hash',
      settlementTxHash: '0xpayout_hash',
      paidUsdcAmount: '11.764706',
      reason: 'Settled on Base mainnet',
      actorType: 'WEBHOOK',
      webhookDedup: {
        eventKey: 'evt_payout_999',
        eventType: 'payment_payout_completed',
        payloadHash: 'sha256_999',
        signatureVerified: true,
      },
    });

    expect(result.deduplicated).toBe(false);
    expect(mockPayment.status).toBe('PAID');
    expect(mockPayment.verifiedAt).toBeInstanceOf(Date);
    expect(mockPayment.paidAt).toBeInstanceOf(Date);
    expect(mockPayment.settlementTxHash).toBe('0xpayout_hash');
    expect(mockOrder.status).toBe('PAID');
    expect(mockOrder.payment.status).toBe('COMPLETED');
    expect(stockSpy).toHaveBeenCalledWith(
      { _id: medicineId, stock: { $gte: 2 } },
      { $inc: { stock: -2 } },
      expect.any(Object)
    );
    expect(cartSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back safely when MongoDB standalone instance rejects replica-set transactions', async () => {
    const connStub = vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(1);
    const fakeSession = {
      withTransaction: vi.fn().mockRejectedValue(
        Object.assign(
          new Error('Transaction numbers are only allowed on a replica set member or mongos'),
          { code: 20 }
        )
      ),
      endSession: vi.fn().mockResolvedValue(undefined),
    };
    vi.spyOn(mongoose, 'startSession').mockResolvedValue(fakeSession as any);

    let calls = 0;
    const output = await runInMongoTransaction(async (session) => {
      calls += 1;
      return { executedWithSession: Boolean(session) };
    });

    expect(connStub).toHaveBeenCalled();
    expect(fakeSession.withTransaction).toHaveBeenCalledTimes(1);
    expect(calls).toBe(1);
    expect(output).toEqual({ executedWithSession: false });
    expect(fakeSession.endSession).toHaveBeenCalledTimes(1);
  });
});

