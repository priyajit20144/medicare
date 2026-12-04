import mongoose from 'mongoose';
import { Request } from 'express';
import { IOrder, Order } from '../models/Order';
import { IPayment, Payment } from '../models/Payment';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { formatINR } from '../utils/pricing';
import { logAudit } from '../utils/audit';
import { emailService } from './emailService';
import {
  RozoRemotePayment,
  fetchRozoPaymentById,
  fetchRozoPaymentByOrderRef,
  verifyRozoPaymentIntegrity,
} from './rozoApiService';
import {
  MarkRozoPaymentResult,
  applyRozoPaymentTransition,
  bindRozoPaymentReference,
} from './paymentPersistenceService';

export class RozoVerificationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export async function dispatchPaidSideEffects(
  order: IOrder,
  actorUserEmail?: string
): Promise<void> {
  try {
    await Notification.create({
      userId: order.userId,
      type: 'ORDER',
      title: 'Crypto Payment Verified & Fulfillment Queued',
      message: `Your ROZO USDC payment for order #${order.orderNumber} (${formatINR(order.total)}) has been confirmed. Tracking: ${order.trackingNumber || 'Assigned'}`,
      link: `/user/orders/${order._id}`,
    });
  } catch {
    // Non-blocking notification error
  }

  try {
    let email = actorUserEmail;
    if (!email) {
      const userDoc = await User.findById(order.userId).select('email');
      email = userDoc?.email;
    }
    if (email) {
      const addr = order.shippingAddress;
      const formattedAddress = addr
        ? [addr.addressLine1, addr.addressLine2, addr.city, addr.state].filter(Boolean).join(', ')
        : undefined;
      emailService
        .sendOrderConfirmation(
          email,
          order.orderNumber,
          order.total,
          order.items?.length || 0,
          formattedAddress
        )
        .catch(() => {});
    }
  } catch {
    // Non-blocking email error
  }
}

async function dispatchRefundSideEffects(order: IOrder): Promise<void> {
  try {
    await Notification.create({
      userId: order.userId,
      type: 'ORDER',
      title: 'Order Crypto Payment Refunded',
      message: `Your ROZO payment for order #${order.orderNumber} (${formatINR(order.total)}) has been marked as REFUNDED.`,
      link: `/user/orders/${order._id}`,
    });
  } catch {
    // Non-blocking
  }
}

export interface ReconcilePaymentInput {
  req?: Request;
  order: IOrder;
  payment: IPayment;
  expectedRozoPaymentId?: string;
  prefetchedRemote?: RozoRemotePayment | null;
  actorType: 'WEBHOOK' | 'SYSTEM' | 'USER' | 'ADMIN';
  actorId?: string;
  actorEmail?: string;
  paymentTxHashFallback?: string;
  payerWalletFallback?: string;
  webhookDedup?: {
    eventKey: string;
    eventType: string;
    payloadHash: string;
    signatureVerified: boolean;
    rawSummary?: Record<string, any>;
  };
}

/**
 * Production-grade single verification pipeline:
 * 1. Independently retrieves payment details from ROZO backend API (never trusts client claims).
 * 2. Prevents ROZO payment ID reuse across other orders.
 * 3. Validates appId, order association, destination wallet, network, token contract+symbol, USDC amount, and settlement TX hash.
 * 4. Handles lifecycle states (`payment_payin_completed` -> PROCESSING without marking paid; `payment_payout_completed` -> PAID + once-only fulfillment; `payment_bounced` -> recheck without premature FAILED; `payment_expired`; `payment_refunded`).
 * 5. Writes structured AuditLog entries and atomic transactional state transitions.
 */
export async function verifyAndReconcileWithRozo(input: ReconcilePaymentInput): Promise<{
  deduplicated: boolean;
  remote: RozoRemotePayment | null;
  transition: MarkRozoPaymentResult | null;
  verificationReason?: string;
}> {
  const { order, payment } = input;
  const targetRozoId = (input.expectedRozoPaymentId || payment.rozoPaymentId || '').trim();

  // 1. Prevent ROZO payment ID reuse across orders
  if (targetRozoId) {
    const [existingPayment, existingOrder] = await Promise.all([
      Payment.findOne({ rozoPaymentId: targetRozoId, orderId: { $ne: order._id } }),
      Order.findOne({ 'payment.rozoPaymentId': targetRozoId, _id: { $ne: order._id } }),
    ]);

    if (existingPayment || existingOrder) {
      await logAudit({
        req: input.req,
        actorId: input.actorId,
        action: 'ROZO_PAYMENT_REUSE_BLOCKED',
        resourceType: 'Order',
        resourceId: order._id.toString(),
        metadata: { rozoPaymentId: targetRozoId, orderNumber: order.orderNumber },
      });
      throw new RozoVerificationError(
        'This ROZO payment ID is already associated with another order and cannot be reused.',
        409
      );
    }

    if (payment.rozoPaymentId && payment.rozoPaymentId !== targetRozoId) {
      throw new RozoVerificationError(
        'This order already has a different ROZO payment ID attached.',
        409
      );
    }
  }

  // 2. Independently retrieve authoritative payment from ROZO API (unless already freshly fetched in same request)
  let remote: RozoRemotePayment | null = input.prefetchedRemote ?? null;
  if (!remote) {
    if (targetRozoId) {
      remote = await fetchRozoPaymentById(targetRozoId);
    } else {
      remote = await fetchRozoPaymentByOrderRef(payment.rozoAppId, order.orderNumber);
    }
  }

  if (!remote) {
    return { deduplicated: false, remote: null, transition: null };
  }

  // 3. Strictly validate all 10 verification invariants
  const verification = verifyRozoPaymentIntegrity(remote, order, payment, {
    expectedRozoPaymentId: targetRozoId || undefined,
  });

  if (!verification.valid) {
    await logAudit({
      req: input.req,
      actorId: input.actorId,
      action: 'ROZO_PAYMENT_VERIFICATION_FAILED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        rozoPaymentId: remote.id,
        reason: verification.reason,
      },
    });
    throw new RozoVerificationError(
      verification.reason || 'ROZO payment verification failed.',
      400
    );
  }

  // Ensure verified rozoPaymentId is bound cleanly before status transitions
  const resolvedRozoId = remote.id;
  if (!payment.rozoPaymentId && resolvedRozoId) {
    await bindRozoPaymentReference({
      orderId: order._id,
      paymentId: payment._id,
      rozoPaymentId: resolvedRozoId,
      payinDepositAddress: remote.source?.receiverAddress,
      paymentTxHash: verification.paymentTxHash || input.paymentTxHashFallback,
      payerWalletAddress: remote.source?.senderAddress || input.payerWalletFallback,
      reason: 'Bound independently verified ROZO payment reference.',
      actorType: input.actorType === 'WEBHOOK' ? 'SYSTEM' : 'USER',
      actorId: input.actorId,
    });
  }

  const targetStatus = verification.evaluatedStatus;
  const shouldKeepProcessingNote =
    Boolean(verification.bounceRecheckNote) ||
    (remote.status?.toLowerCase() === 'payment_payin_completed' && payment.status === 'PROCESSING');

  if (targetStatus === 'PENDING' && !input.webhookDedup) {
    return { deduplicated: false, remote, transition: null };
  }

  const reason =
    verification.bounceRecheckNote ||
    `ROZO API verified state '${remote.status}'${verification.settlementTxHash ? ` (tx: ${verification.settlementTxHash})` : ''}`;

  const persistenceActor: 'WEBHOOK' | 'SYSTEM' | 'ADMIN' =
    input.actorType === 'WEBHOOK'
      ? 'WEBHOOK'
      : input.actorType === 'ADMIN'
        ? 'ADMIN'
        : 'SYSTEM';

  const transition = await applyRozoPaymentTransition({
    paymentId: payment._id,
    rozoPaymentId: resolvedRozoId,
    orderId: order._id,
    targetStatus,
    paymentTxHash: verification.paymentTxHash || input.paymentTxHashFallback,
    settlementTxHash: verification.settlementTxHash,
    paidUsdcAmount: verification.observedAmountUsd,
    sourceChainId: remote.source?.chainId != null ? Number(remote.source.chainId) : undefined,
    sourceTokenSymbol: remote.source?.tokenSymbol,
    sourceTokenAddress: remote.source?.tokenAddress,
    payerWalletAddress: remote.source?.senderAddress || input.payerWalletFallback,
    reason,
    actorType: persistenceActor,
    actorId: input.actorId,
    allowSameStatusNote: shouldKeepProcessingNote || Boolean(input.webhookDedup),
    webhookDedup: input.webhookDedup,
  });

  if (transition.deduplicated) {
    await logAudit({
      req: input.req,
      actorId: input.actorId,
      action: 'ROZO_WEBHOOK_DUPLICATE_IGNORED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        rozoPaymentId: resolvedRozoId,
        eventKey: input.webhookDedup?.eventKey,
      },
    });
    return { deduplicated: true, remote, transition };
  }

  // Emit structured AuditLog & single-execution fulfillment side effects
  if (remote.status?.toLowerCase() === 'payment_bounced' && targetStatus !== 'PAID') {
    await logAudit({
      req: input.req,
      actorId: input.actorId,
      action:
        targetStatus === 'FAILED' ? 'ROZO_PAYMENT_FAILED' : 'ROZO_PAYMENT_BOUNCED_RECHECKED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        rozoPaymentId: resolvedRozoId,
        remoteStatus: remote.status,
        errorCode: remote.errorCode,
        resultingLocalStatus: targetStatus,
      },
    });
  } else if (targetStatus === 'PROCESSING') {
    await logAudit({
      req: input.req,
      actorId: input.actorId,
      action: 'ROZO_PAYMENT_PROCESSING',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        rozoPaymentId: resolvedRozoId,
        paymentTxHash: verification.paymentTxHash,
        remoteStatus: remote.status,
      },
    });
  } else if (targetStatus === 'PAID') {
    await logAudit({
      req: input.req,
      actorId: input.actorId,
      action: 'ROZO_PAYMENT_PAID_VERIFIED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        rozoPaymentId: resolvedRozoId,
        settlementTxHash: verification.settlementTxHash,
        paidUsdcAmount: verification.observedAmountUsd,
        fulfillmentTriggeredNow: transition.fulfillmentTriggeredNow,
      },
    });

    if (transition.fulfillmentTriggeredNow) {
      const updatedOrder = await Order.findById(order._id);
      if (updatedOrder) {
        await logAudit({
          req: input.req,
          actorId: input.actorId,
          action: 'ROZO_ORDER_FULFILLMENT_TRIGGERED',
          resourceType: 'Order',
          resourceId: updatedOrder._id.toString(),
          metadata: {
            orderNumber: updatedOrder.orderNumber,
            fulfillmentReference: updatedOrder.fulfillment?.fulfillmentReference,
            trackingNumber: updatedOrder.trackingNumber,
            rozoPaymentId: resolvedRozoId,
          },
        });
        await dispatchPaidSideEffects(updatedOrder, input.actorEmail);
      }
    }
  } else if (targetStatus === 'REFUNDED') {
    await logAudit({
      req: input.req,
      actorId: input.actorId,
      action: 'ROZO_PAYMENT_REFUNDED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        rozoPaymentId: resolvedRozoId,
        restockedOnRefundNow: transition.restockedOnRefundNow,
      },
    });
    const updatedOrder = await Order.findById(order._id);
    if (updatedOrder && transition.restockedOnRefundNow) {
      await dispatchRefundSideEffects(updatedOrder);
    }
  } else if (targetStatus === 'EXPIRED') {
    await logAudit({
      req: input.req,
      actorId: input.actorId,
      action: 'ROZO_PAYMENT_EXPIRED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: { orderId: order._id.toString(), rozoPaymentId: resolvedRozoId },
    });
  }

  return {
    deduplicated: false,
    remote,
    transition,
    verificationReason: verification.bounceRecheckNote,
  };
}

/**
 * Reconciles expired unpaid ROZO payment quotes against ROZO API before expiring:
 * rescues any payments settled just before timeout and expires genuinely unpaid quotes cleanly.
 */
export async function reconcileExpiredRozoPayments(options: {
  orderId?: mongoose.Types.ObjectId;
  limit?: number;
  actorId?: string;
} = {}): Promise<{ checked: number; rescuedToPaidOrProcessing: number; markedExpired: number }> {
  const now = new Date();
  const filter: Record<string, any> = {
    provider: 'rozo',
    status: { $in: ['PENDING'] },
    quoteExpiresAt: { $lte: now },
  };
  if (options.orderId) {
    filter.orderId = options.orderId;
  }

  const limitNum = Math.min(100, Math.max(1, options.limit || 25));
  const candidates = await Payment.find(filter).sort({ quoteExpiresAt: 1 }).limit(limitNum);

  let rescuedToPaidOrProcessing = 0;
  let markedExpired = 0;

  for (const payment of candidates) {
    const order = await Order.findById(payment.orderId);
    if (!order) continue;

    if (payment.rozoPaymentId) {
      try {
        const res = await verifyAndReconcileWithRozo({
          order,
          payment,
          expectedRozoPaymentId: payment.rozoPaymentId,
          actorType: 'SYSTEM',
          actorId: options.actorId,
        });
        const newStatus = res.transition?.payment?.status;
        if (newStatus === 'PAID' || newStatus === 'PROCESSING') {
          rescuedToPaidOrProcessing += 1;
          continue;
        }
        if (newStatus === 'EXPIRED') {
          markedExpired += 1;
          continue;
        }
      } catch {
        // Proceed to local expiry transition if ROZO reports unpaid/absent
      }
    }

    if (payment.status === 'PENDING') {
      await applyRozoPaymentTransition({
        paymentId: payment._id,
        rozoPaymentId: payment.rozoPaymentId,
        orderId: order._id,
        targetStatus: 'EXPIRED',
        reason: 'Fixed USDC payment quote expired prior to verified settlement.',
        actorType: 'SYSTEM',
        actorId: options.actorId,
      });
      await logAudit({
        actorId: options.actorId,
        action: 'ROZO_PAYMENT_EXPIRED',
        resourceType: 'Payment',
        resourceId: payment._id.toString(),
        metadata: { orderId: order._id.toString(), orderNumber: order.orderNumber },
      });
      markedExpired += 1;
    }
  }

  return {
    checked: candidates.length,
    rescuedToPaidOrProcessing,
    markedExpired,
  };
}

