import mongoose, { ClientSession } from 'mongoose';
import { Order, OrderStatus } from '../models/Order';
import {
  Payment,
  PaymentWebhookEvent,
  IPayment,
  IPaymentMedicineItem,
  RozoPaymentStatus,
  canTransitionPaymentStatus,
} from '../models/Payment';
import { Medicine } from '../models/Medicine';
import { Cart } from '../models/Cart';
import { runInMongoTransaction } from '../utils/mongoTransaction';

export interface InitiateRozoOrderPaymentInput {
  orderNumber: string;
  userId: mongoose.Types.ObjectId;
  items: Array<{
    medicineId: mongoose.Types.ObjectId;
    name: string;
    sku: string;
    image?: string;
    quantity: number;
    price: number;
    discountPrice?: number;
    requiresPrescription: boolean;
  }>;
  subtotal: number;
  discount: number;
  tax: number;
  deliveryFee: number;
  totalInr: number;
  shippingAddress: {
    fullName: string;
    phone: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  prescriptionId?: mongoose.Types.ObjectId;
  prescriptionStatus?: 'NOT_REQUIRED' | 'ATTACHED' | 'VERIFIED' | 'REJECTED';
  notes?: string;
  idempotencyKey?: string;
  rozoAppId: string;
  rozoPaymentId?: string;
  payinDepositAddress?: string;
  quotedUsdcAmount: string;
  exchangeRateInrPerUsd: number;
  rateSource?: string;
  quoteExpiresAt: Date;
  blockchainNetwork: string;
  chainId: number;
  tokenSymbol: string;
  tokenContractAddress: string;
  tokenDecimals: number;
  receivingWalletAddress: string;
}

export interface MarkRozoPaymentResult {
  deduplicated: boolean;
  alreadyPaid: boolean;
  fulfillmentTriggeredNow: boolean;
  restockedOnRefundNow: boolean;
  payment: IPayment | null;
  orderId?: mongoose.Types.ObjectId;
}

function sessionOpts(session: ClientSession | undefined) {
  return session ? { session } : undefined;
}

function buildPaymentMedicinesSnapshot(
  items: InitiateRozoOrderPaymentInput['items']
): IPaymentMedicineItem[] {
  return items.map((item) => {
    const effective = item.discountPrice ?? item.price;
    return {
      medicineId: item.medicineId,
      name: item.name,
      sku: item.sku,
      quantity: item.quantity,
      unitPriceInr: item.price,
      discountPriceInr: item.discountPrice,
      lineTotalInr: Number((effective * item.quantity).toFixed(2)),
      requiresPrescription: item.requiresPrescription,
    };
  });
}

/**
 * Creates a PENDING_PAYMENT Order and an initial PENDING Payment inside one
 * MongoDB transaction. Explicitly keeps order unpaid & fulfillment untriggered
 * when payment is merely initiated.
 */
export async function createPendingRozoOrderAndPayment(
  input: InitiateRozoOrderPaymentInput
) {
  return runInMongoTransaction(async (session) => {
    const now = new Date();
    const quotedUsdcNumeric = Number(input.quotedUsdcAmount);
    if (!Number.isFinite(quotedUsdcNumeric) || quotedUsdcNumeric <= 0) {
      throw new Error('Invalid fixed USDC payment quote.');
    }
    if (!input.receivingWalletAddress || !input.receivingWalletAddress.trim()) {
      throw new Error('Merchant receiving wallet address is required for ROZO payments.');
    }

    const [order] = await Order.create(
      [
        {
          orderNumber: input.orderNumber,
          userId: input.userId,
          items: input.items,
          subtotal: input.subtotal,
          discount: input.discount,
          tax: input.tax,
          deliveryFee: input.deliveryFee,
          total: input.totalInr,
          shippingAddress: input.shippingAddress,
          payment: {
            provider: 'rozo',
            status: 'PENDING', // Never mark order PAID at initiation
            transactionId: input.rozoPaymentId,
            rozoPaymentId: input.rozoPaymentId,
            blockchainNetwork: input.blockchainNetwork,
            chainId: input.chainId,
            tokenSymbol: input.tokenSymbol,
            tokenContractAddress: input.tokenContractAddress,
            receivingWalletAddress: input.receivingWalletAddress,
            quotedUsdcAmount: input.quotedUsdcAmount,
            exchangeRateInrPerUsd: input.exchangeRateInrPerUsd,
            paidAt: undefined,
            verifiedAt: undefined,
          },
          paymentHistory: [],
          fulfillment: {
            triggered: false,
            fulfillmentStatus: 'AWAITING_PAYMENT',
          },
          status: 'PENDING_PAYMENT',
          prescriptionId: input.prescriptionId,
          prescriptionStatus: input.prescriptionStatus || 'NOT_REQUIRED',
          notes: input.notes,
          ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
        },
      ],
      sessionOpts(session)
    );

    const [payment] = await Payment.create(
      [
        {
          orderId: order._id,
          orderNumber: order.orderNumber,
          userId: input.userId,
          attemptNumber: 1,
          provider: 'rozo',
          medicines: buildPaymentMedicinesSnapshot(input.items),
          originalAmountInr: input.totalInr,
          subtotalInr: input.subtotal,
          discountInr: input.discount,
          taxInr: input.tax,
          deliveryFeeInr: input.deliveryFee,
          quotedUsdcAmount: input.quotedUsdcAmount,
          quotedUsdcNumeric,
          exchangeRateInrPerUsd: input.exchangeRateInrPerUsd,
          rateSource: input.rateSource || 'fallback_env',
          quoteExpiresAt: input.quoteExpiresAt,
          rozoAppId: input.rozoAppId,
          rozoPaymentId: input.rozoPaymentId,
          payinDepositAddress: input.payinDepositAddress,
          blockchainNetwork: input.blockchainNetwork,
          chainId: input.chainId,
          tokenSymbol: input.tokenSymbol,
          tokenContractAddress: input.tokenContractAddress,
          tokenDecimals: input.tokenDecimals,
          receivingWalletAddress: input.receivingWalletAddress,
          status: 'PENDING',
          paymentCreatedAt: now,
          statusHistory: [
            {
              toStatus: 'PENDING',
              reason: 'ROZO USDC quote locked; awaiting payer blockchain transfer.',
              actorType: 'USER',
              actorId: input.userId.toString(),
              timestamp: now,
            },
          ],
        },
      ],
      sessionOpts(session)
    );

    order.payment.paymentId = payment._id;
    order.paymentHistory.push({
      paymentId: payment._id,
      provider: 'rozo',
      rozoPaymentId: input.rozoPaymentId,
      status: 'PENDING',
      amountInr: input.totalInr,
      quotedUsdcAmount: input.quotedUsdcAmount,
      recordedAt: now,
      note: 'Initial ROZO Pay quote created',
    });

    await order.save(sessionOpts(session));

    return { order, payment };
  });
}

/**
 * Creates a fresh retry Payment attempt (attemptNumber + 1) on an unpaid order whose
 * previous attempt ended FAILED or EXPIRED, keeping complete history cleanly.
 */
export async function createRetryRozoPaymentAttempt(params: {
  orderId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  previousPaymentId: mongoose.Types.ObjectId;
  previousAttemptNumber: number;
  rozoAppId: string;
  quotedUsdcAmount: string;
  exchangeRateInrPerUsd: number;
  rateSource: string;
  quoteExpiresAt: Date;
  blockchainNetwork: string;
  chainId: number;
  tokenSymbol: string;
  tokenContractAddress: string;
  tokenDecimals: number;
  receivingWalletAddress: string;
}) {
  return runInMongoTransaction(async (session) => {
    const order = await Order.findById(params.orderId, null, sessionOpts(session));
    if (!order) {
      throw new Error('Order not found for ROZO payment retry.');
    }
    if (order.status !== 'PENDING_PAYMENT') {
      throw new Error(`Order in status '${order.status}' cannot create a retry payment quote.`);
    }

    const activeExisting = await Payment.findOne(
      {
        orderId: order._id,
        status: { $in: ['PENDING', 'PROCESSING', 'PAID'] },
      },
      null,
      sessionOpts(session)
    );
    if (activeExisting) {
      throw new Error(
        `Cannot create retry while payment attempt #${activeExisting.attemptNumber} is '${activeExisting.status}'.`
      );
    }

    const now = new Date();
    const quotedUsdcNumeric = Number(params.quotedUsdcAmount);
    const medicines = order.items.map((item) => {
      const effective = item.discountPrice ?? item.price;
      return {
        medicineId: item.medicineId,
        name: item.name,
        sku: item.sku,
        quantity: item.quantity,
        unitPriceInr: item.price,
        discountPriceInr: item.discountPrice,
        lineTotalInr: Number((effective * item.quantity).toFixed(2)),
        requiresPrescription: item.requiresPrescription,
      };
    });

    const [payment] = await Payment.create(
      [
        {
          orderId: order._id,
          orderNumber: order.orderNumber,
          userId: params.userId,
          attemptNumber: params.previousAttemptNumber + 1,
          previousPaymentId: params.previousPaymentId,
          provider: 'rozo',
          medicines,
          originalAmountInr: order.total,
          subtotalInr: order.subtotal,
          discountInr: order.discount,
          taxInr: order.tax,
          deliveryFeeInr: order.deliveryFee,
          quotedUsdcAmount: params.quotedUsdcAmount,
          quotedUsdcNumeric,
          exchangeRateInrPerUsd: params.exchangeRateInrPerUsd,
          rateSource: params.rateSource,
          quoteExpiresAt: params.quoteExpiresAt,
          rozoAppId: params.rozoAppId,
          blockchainNetwork: params.blockchainNetwork,
          chainId: params.chainId,
          tokenSymbol: params.tokenSymbol,
          tokenContractAddress: params.tokenContractAddress,
          tokenDecimals: params.tokenDecimals,
          receivingWalletAddress: params.receivingWalletAddress,
          status: 'PENDING',
          paymentCreatedAt: now,
          statusHistory: [
            {
              toStatus: 'PENDING',
              reason: `Retry attempt #${params.previousAttemptNumber + 1} quote locked.`,
              actorType: 'USER',
              actorId: params.userId.toString(),
              timestamp: now,
            },
          ],
        },
      ],
      sessionOpts(session)
    );

    order.payment = {
      ...order.payment,
      paymentId: payment._id,
      provider: 'rozo',
      status: 'PENDING',
      transactionId: undefined,
      rozoPaymentId: undefined,
      paymentTxHash: undefined,
      settlementTxHash: undefined,
      blockchainNetwork: params.blockchainNetwork,
      chainId: params.chainId,
      tokenSymbol: params.tokenSymbol,
      tokenContractAddress: params.tokenContractAddress,
      receivingWalletAddress: params.receivingWalletAddress,
      quotedUsdcAmount: params.quotedUsdcAmount,
      exchangeRateInrPerUsd: params.exchangeRateInrPerUsd,
      paidAt: undefined,
      verifiedAt: undefined,
    };

    order.paymentHistory.push({
      paymentId: payment._id,
      provider: 'rozo',
      status: 'PENDING',
      amountInr: order.total,
      quotedUsdcAmount: params.quotedUsdcAmount,
      recordedAt: now,
      note: `Retry attempt #${payment.attemptNumber} initiated`,
    });

    await order.save(sessionOpts(session));
    return { order, payment };
  });
}

export interface ProcessRozoTransitionInput {
  paymentId?: mongoose.Types.ObjectId;
  rozoPaymentId?: string;
  orderId?: mongoose.Types.ObjectId;
  targetStatus: RozoPaymentStatus;
  paymentTxHash?: string;
  settlementTxHash?: string;
  paidUsdcAmount?: string;
  sourceChainId?: number;
  sourceBlockchainNetwork?: string;
  sourceTokenSymbol?: string;
  sourceTokenAddress?: string;
  payerWalletAddress?: string;
  reason: string;
  actorType: 'WEBHOOK' | 'SYSTEM' | 'ADMIN';
  actorId?: string;
  allowSameStatusNote?: boolean;
  webhookDedup?: {
    eventKey: string;
    eventType: string;
    payloadHash: string;
    signatureVerified: boolean;
    rawSummary?: Record<string, any>;
  };
}

/**
 * Atomically deduplicates webhook events, updates Payment status + history,
 * and on verified PAID status marks Order PAID & triggers fulfillment ONCE ONLY
 * (stock decrement, cart clear, tracking reference) inside one MongoDB transaction.
 */
export async function applyRozoPaymentTransition(
  input: ProcessRozoTransitionInput
): Promise<MarkRozoPaymentResult> {
  return runInMongoTransaction(async (session) => {
    const now = new Date();

    // 1. Atomic webhook event deduplication
    if (input.webhookDedup) {
      try {
        await PaymentWebhookEvent.create(
          [
            {
              provider: 'rozo',
              eventKey: input.webhookDedup.eventKey,
              eventType: input.webhookDedup.eventType,
              rozoPaymentId: input.rozoPaymentId,
              orderId: input.orderId,
              paymentId: input.paymentId,
              payloadHash: input.webhookDedup.payloadHash,
              signatureVerified: input.webhookDedup.signatureVerified,
              processingResult: 'PROCESSED',
              rawSummary: input.webhookDedup.rawSummary,
              receivedAt: now,
              processedAt: now,
            },
          ],
          sessionOpts(session)
        );
      } catch (err: any) {
        if (err?.code === 11000) {
          return {
            deduplicated: true,
            alreadyPaid: false,
            fulfillmentTriggeredNow: false,
            restockedOnRefundNow: false,
            payment: null,
          };
        }
        throw err;
      }
    }

    // 2. Locate authoritative Payment record
    let payment: IPayment | null = null;
    if (input.paymentId) {
      payment = await Payment.findById(input.paymentId, null, sessionOpts(session));
    } else if (input.rozoPaymentId) {
      payment = await Payment.findOne(
        { rozoPaymentId: input.rozoPaymentId },
        null,
        sessionOpts(session)
      );
    } else if (input.orderId) {
      payment = await Payment.findOne(
        { orderId: input.orderId, status: { $in: ['PENDING', 'PROCESSING', 'PAID'] } },
        null,
        sessionOpts(session)
      );
    }

    if (!payment) {
      throw new Error('Matching ROZO payment record not found.');
    }

    if (payment.status === 'PAID' && input.targetStatus === 'PAID') {
      return {
        deduplicated: false,
        alreadyPaid: true,
        fulfillmentTriggeredNow: false,
        restockedOnRefundNow: false,
        payment,
        orderId: payment.orderId,
      };
    }

    const sameStatus = payment.status === input.targetStatus;
    if (sameStatus && !input.allowSameStatusNote) {
      return {
        deduplicated: false,
        alreadyPaid: false,
        fulfillmentTriggeredNow: false,
        restockedOnRefundNow: false,
        payment,
        orderId: payment.orderId,
      };
    }

    if (!sameStatus && !canTransitionPaymentStatus(payment.status, input.targetStatus)) {
      throw new Error(
        `Invalid payment status transition from '${payment.status}' to '${input.targetStatus}'.`
      );
    }

    const previousStatus = payment.status;
    payment.status = input.targetStatus;
    if (input.paymentTxHash) payment.paymentTxHash = input.paymentTxHash;
    if (input.settlementTxHash) payment.settlementTxHash = input.settlementTxHash;
    if (input.paidUsdcAmount) payment.paidUsdcAmount = input.paidUsdcAmount;
    if (input.sourceChainId !== undefined) payment.sourceChainId = input.sourceChainId;
    if (input.sourceBlockchainNetwork) {
      payment.sourceBlockchainNetwork = input.sourceBlockchainNetwork;
    }
    if (input.sourceTokenSymbol) payment.sourceTokenSymbol = input.sourceTokenSymbol;
    if (input.sourceTokenAddress) payment.sourceTokenAddress = input.sourceTokenAddress;
    if (input.payerWalletAddress) payment.payerWalletAddress = input.payerWalletAddress;

    if (input.targetStatus === 'PAID' && !sameStatus) {
      payment.verifiedAt = payment.verifiedAt || now;
      payment.paidAt = payment.paidAt || now;
    } else if (input.targetStatus === 'FAILED' && !sameStatus) {
      payment.failedAt = now;
      payment.failureReason = input.reason;
    } else if (input.targetStatus === 'EXPIRED' && !sameStatus) {
      payment.expiredAt = now;
    } else if (input.targetStatus === 'REFUNDED' && !sameStatus) {
      payment.refundedAt = now;
    }

    payment.statusHistory.push({
      fromStatus: previousStatus,
      toStatus: input.targetStatus,
      reason: input.reason,
      actorType: input.actorType,
      actorId: input.actorId,
      rozoEventId: input.webhookDedup?.eventKey,
      txHash: input.settlementTxHash || input.paymentTxHash,
      timestamp: now,
    });

    await payment.save(sessionOpts(session));

    let fulfillmentTriggeredNow = false;
    let restockedOnRefundNow = false;

    // 3. Synchronize Order + Single-Execution Fulfillment + Refund Restock
    const order = await Order.findById(payment.orderId, null, sessionOpts(session));
    if (order) {
      if (input.paymentTxHash) order.payment.paymentTxHash = input.paymentTxHash;
      if (input.settlementTxHash) order.payment.settlementTxHash = input.settlementTxHash;
      if (input.rozoPaymentId) {
        order.payment.rozoPaymentId = input.rozoPaymentId;
        order.payment.transactionId = input.rozoPaymentId;
      }

      if (input.targetStatus === 'PROCESSING') {
        // Keep Order strictly unpaid on payin_completed / bounce recheck
        if (order.status === 'PENDING_PAYMENT') {
          order.payment.status = 'PROCESSING';
        }
      } else if (input.targetStatus === 'PAID' && !sameStatus) {
        order.payment.status = 'COMPLETED';
        order.payment.paidAt = payment.paidAt;
        order.payment.verifiedAt = payment.verifiedAt;
        if (order.status === 'PENDING_PAYMENT') {
          order.status = 'PAID';
        }

        // Trigger fulfillment strictly once
        if (!order.fulfillment?.triggered) {
          for (const item of order.items) {
            const updatedMed = await Medicine.findOneAndUpdate(
              { _id: item.medicineId, stock: { $gte: item.quantity } },
              { $inc: { stock: -item.quantity } },
              { new: true, ...(session ? { session } : {}) }
            );
            if (!updatedMed) {
              throw new Error(
                `Insufficient inventory for "${item.name}" during payment settlement.`
              );
            }
          }

          await Cart.findOneAndUpdate(
            { userId: order.userId },
            { $set: { items: [] } },
            sessionOpts(session)
          );

          const requiresRxReview =
            order.items.some((i) => i.requiresPrescription) &&
            order.prescriptionStatus !== 'VERIFIED';

          if (!order.trackingNumber) {
            order.trackingNumber = `TRK-${Math.random().toString(36).substring(2, 10).toUpperCase()}`;
          }

          order.fulfillment = {
            triggered: true,
            triggeredAt: now,
            fulfillmentStatus: requiresRxReview ? 'PHARMACY_REVIEW' : 'QUEUED',
            fulfillmentReference: `FUL-${order.orderNumber}`,
          };
          fulfillmentTriggeredNow = true;
        }
      } else if (input.targetStatus === 'FAILED') {
        order.payment.status = 'FAILED';
      } else if (input.targetStatus === 'EXPIRED') {
        order.payment.status = 'EXPIRED';
      } else if (input.targetStatus === 'REFUNDED' && !sameStatus) {
        order.payment.status = 'REFUNDED';
        order.status = 'REFUNDED';

        // Restock items strictly once if fulfillment previously deducted inventory
        if (order.fulfillment?.triggered && !order.fulfillment?.restockedOnRefundAt) {
          for (const item of order.items) {
            await Medicine.findByIdAndUpdate(
              item.medicineId,
              { $inc: { stock: item.quantity } },
              sessionOpts(session)
            );
          }
          order.fulfillment.restockedOnRefundAt = now;
          restockedOnRefundNow = true;
        }
      }

      order.paymentHistory.push({
        paymentId: payment._id,
        provider: payment.provider,
        rozoPaymentId: payment.rozoPaymentId,
        status: input.targetStatus,
        amountInr: payment.originalAmountInr,
        quotedUsdcAmount: payment.quotedUsdcAmount,
        paymentTxHash: payment.paymentTxHash,
        settlementTxHash: payment.settlementTxHash,
        recordedAt: now,
        note: input.reason,
      });

      await order.save(sessionOpts(session));
    }

    return {
      deduplicated: false,
      alreadyPaid: false,
      fulfillmentTriggeredNow,
      restockedOnRefundNow,
      payment,
      orderId: payment.orderId,
    };
  });
}

/**
 * Safely binds a verified external ROZO payment ID & optional pay-in TX hash
 * to a pending Order and Payment inside a MongoDB transaction.
 */
export async function bindRozoPaymentReference(params: {
  orderId: mongoose.Types.ObjectId;
  paymentId: mongoose.Types.ObjectId;
  rozoPaymentId: string;
  payinDepositAddress?: string;
  paymentTxHash?: string;
  payerWalletAddress?: string;
  reason: string;
  actorType: 'USER' | 'SYSTEM';
  actorId?: string;
}) {
  return runInMongoTransaction(async (session) => {
    const payment = await Payment.findById(params.paymentId, null, sessionOpts(session));
    const order = await Order.findById(params.orderId, null, sessionOpts(session));
    if (!payment || !order) {
      throw new Error('Order or payment record not found during ROZO binding.');
    }

    const now = new Date();
    payment.rozoPaymentId = params.rozoPaymentId;
    if (params.payinDepositAddress) payment.payinDepositAddress = params.payinDepositAddress;
    if (params.paymentTxHash) payment.paymentTxHash = params.paymentTxHash;
    if (params.payerWalletAddress) payment.payerWalletAddress = params.payerWalletAddress;
    payment.statusHistory.push({
      fromStatus: payment.status,
      toStatus: payment.status,
      reason: params.reason,
      actorType: params.actorType,
      actorId: params.actorId,
      txHash: params.paymentTxHash,
      timestamp: now,
    });
    await payment.save(sessionOpts(session));

    order.payment.rozoPaymentId = params.rozoPaymentId;
    order.payment.transactionId = params.rozoPaymentId;
    if (params.paymentTxHash) order.payment.paymentTxHash = params.paymentTxHash;
    order.paymentHistory.push({
      paymentId: payment._id,
      provider: payment.provider,
      rozoPaymentId: params.rozoPaymentId,
      status: payment.status,
      amountInr: payment.originalAmountInr,
      quotedUsdcAmount: payment.quotedUsdcAmount,
      paymentTxHash: payment.paymentTxHash,
      recordedAt: now,
      note: params.reason,
    });
    await order.save(sessionOpts(session));

    return { order, payment };
  });
}
