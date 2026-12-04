import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { getRozoBackendConfig, resolveBackendSettlementRoute } from '../config/rozo';
import { Order } from '../models/Order';
import { Payment, RozoPaymentStatus } from '../models/Payment';
import { IUser } from '../models/User';
import {
  OrderPreparationError,
  prepareValidatedOrder,
} from '../services/orderCalculationService';
import {
  applyRozoPaymentTransition,
  bindRozoPaymentReference,
  createPendingRozoOrderAndPayment,
  createRetryRozoPaymentAttempt,
} from '../services/paymentPersistenceService';
import {
  RozoApiError,
  createRozoRemotePayment,
} from '../services/rozoApiService';
import {
  RozoVerificationError,
  reconcileExpiredRozoPayments,
  verifyAndReconcileWithRozo,
} from '../services/rozoVerificationService';
import {
  processIncomingRozoWebhook,
  reconcileUnmatchedWebhooksForPayment,
} from '../services/rozoWebhookService';
import { convertInrToUsdcQuote, getInrPerUsdRate } from '../utils/fxRate';
import { formatINR } from '../utils/pricing';
import { logAudit } from '../utils/audit';
import { sendError, sendSuccess } from '../utils/response';

const VALID_PAYMENT_STATUSES: RozoPaymentStatus[] = [
  'PENDING',
  'PROCESSING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'REFUNDED',
];

function formatRozoClientPayload(order: any, payment: any, mode: 'rozo_api' | 'sdk_client_init') {
  return {
    appId: payment.rozoAppId,
    rozoPaymentId: payment.rozoPaymentId || null,
    payinDepositAddress: payment.payinDepositAddress || null,
    initializationMode: mode,
    attemptNumber: payment.attemptNumber || 1,
    toChain: payment.chainId,
    blockchainNetwork: payment.blockchainNetwork,
    toToken: payment.tokenContractAddress,
    tokenSymbol: payment.tokenSymbol,
    toAddress: payment.receivingWalletAddress,
    toUnits: payment.quotedUsdcAmount,
    originalAmountInr: payment.originalAmountInr,
    exchangeRateInrPerUsd: payment.exchangeRateInrPerUsd,
    rateSource: payment.rateSource,
    quoteExpiresAt: payment.quoteExpiresAt,
    externalId: order._id.toString(),
    orderId: order.orderNumber,
  };
}

/**
 * POST /api/payments/rozo/create-order
 * Calculates medicine prices authoritatively from MongoDB, locks an INR->USDC FX quote,
 * creates an unpaid PENDING_PAYMENT Order + PENDING Payment inside a transaction,
 * and initializes the ROZO payment via the official Payment API.
 */
export async function createRozoOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user as IUser;
    const {
      shippingAddress,
      prescriptionId,
      notes,
      items,
      settlementChainId,
      settlementTokenAddress,
    } = req.body || {};

    const rawIdempotency =
      req.header('idempotency-key') || req.body?.idempotencyKey || undefined;
    const idempotencyKey =
      typeof rawIdempotency === 'string' && rawIdempotency.trim()
        ? rawIdempotency.trim()
        : undefined;

    // Idempotent replay check for repeated create-order calls
    if (idempotencyKey) {
      const existingOrder = await Order.findOne({ userId: user._id, idempotencyKey });
      if (existingOrder) {
        const existingPayment = await Payment.findOne({ orderId: existingOrder._id }).sort({
          attemptNumber: -1,
        });
        if (existingPayment) {
          sendSuccess(
            res,
            {
              order: existingOrder,
              payment: existingPayment,
              rozo: formatRozoClientPayload(
                existingOrder,
                existingPayment,
                existingPayment.rozoPaymentId ? 'rozo_api' : 'sdk_client_init'
              ),
              idempotentReplay: true,
            },
            'Existing pending ROZO order retrieved idempotently',
            200
          );
          return;
        }
      }
    }

    const cfg = getRozoBackendConfig();
    if (!cfg.hasMerchantWallet) {
      sendError(
        res,
        'ROZO merchant receiving wallet is not configured on the server (ROZO_MERCHANT_WALLET).',
        503
      );
      return;
    }

    const settlementRoute = resolveBackendSettlementRoute(
      settlementChainId ? Number(settlementChainId) : cfg.settlementRoute.chainId,
      settlementTokenAddress ? String(settlementTokenAddress) : cfg.settlementRoute.tokenAddress,
      cfg.allowedSettlementRoutes
    );

    // 1. Authoritative backend medicine pricing, stock, and Rx verification (never trust client prices)
    let prepared;
    try {
      prepared = await prepareValidatedOrder(user, {
        shippingAddress,
        prescriptionId,
        items,
      });
    } catch (err: any) {
      if (err instanceof OrderPreparationError) {
        sendError(res, err.message, err.statusCode);
        return;
      }
      throw err;
    }

    // 2. Live/cached INR -> USD exchange rate conversion into fixed USDC quote
    const fxQuote = await getInrPerUsdRate();
    const { quotedUsdcAmount } = convertInrToUsdcQuote(
      prepared.total,
      fxQuote.inrPerUsd,
      settlementRoute.decimals
    );

    const orderNumber = `ORD-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
    const quoteExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

    // 3. Transactionally create PENDING_PAYMENT Order & PENDING Payment (never marked PAID at initiation)
    let created;
    try {
      created = await createPendingRozoOrderAndPayment({
        orderNumber,
        userId: user._id,
        items: prepared.orderItems,
        subtotal: prepared.subtotal,
        discount: prepared.discount,
        tax: prepared.tax,
        deliveryFee: prepared.deliveryFee,
        totalInr: prepared.total,
        shippingAddress: {
          fullName: String(shippingAddress.fullName).trim(),
          phone: String(shippingAddress.phone || user.phone || '').trim() || 'N/A',
          addressLine1: String(shippingAddress.addressLine1).trim(),
          addressLine2: shippingAddress.addressLine2 ? String(shippingAddress.addressLine2).trim() : undefined,
          city: String(shippingAddress.city).trim(),
          state: String(shippingAddress.state || '').trim() || 'N/A',
          postalCode: String(shippingAddress.postalCode || '').trim() || '000000',
          country: String(shippingAddress.country || 'India').trim(),
        },
        prescriptionId: prepared.prescriptionId,
        prescriptionStatus: prepared.prescriptionStatus,
        notes,
        idempotencyKey,
        rozoAppId: cfg.appId,
        quotedUsdcAmount,
        exchangeRateInrPerUsd: fxQuote.inrPerUsd,
        rateSource: fxQuote.rateSource,
        quoteExpiresAt,
        blockchainNetwork: settlementRoute.chainName,
        chainId: settlementRoute.chainId,
        tokenSymbol: settlementRoute.symbol,
        tokenContractAddress: settlementRoute.tokenAddress,
        tokenDecimals: settlementRoute.decimals,
        receivingWalletAddress: cfg.merchantWallet,
      });
    } catch (err: any) {
      if (err?.code === 11000 && idempotencyKey) {
        const existingOrder = await Order.findOne({ userId: user._id, idempotencyKey });
        const existingPayment = existingOrder
          ? await Payment.findOne({ orderId: existingOrder._id }).sort({ attemptNumber: -1 })
          : null;
        if (existingOrder && existingPayment) {
          sendSuccess(
            res,
            {
              order: existingOrder,
              payment: existingPayment,
              rozo: formatRozoClientPayload(
                existingOrder,
                existingPayment,
                existingPayment.rozoPaymentId ? 'rozo_api' : 'sdk_client_init'
              ),
              idempotentReplay: true,
            },
            'Existing pending ROZO order retrieved idempotently',
            200
          );
          return;
        }
      }
      throw err;
    }

    let { order, payment } = created;
    let initMode: 'rozo_api' | 'sdk_client_init' = 'sdk_client_init';

    // 4. Initialize ROZO remote payment via documented Payment API
    try {
      const remotePayment = await createRozoRemotePayment({
        orderNumber: order.orderNumber,
        mongoOrderId: order._id.toString(),
        userId: user._id.toString(),
        quotedUsdcAmount,
        settlementRoute,
        receivingWalletAddress: cfg.merchantWallet,
        title: `Medicare Order ${order.orderNumber}`,
        description: `${prepared.orderItems.length} medicine item(s) - ${formatINR(prepared.total)}`,
      });

      const conflict = await Payment.findOne({
        rozoPaymentId: remotePayment.id,
        orderId: { $ne: order._id },
      });
      if (conflict) {
        throw new Error('ROZO returned a payment identifier already associated with another order.');
      }

      const bound = await bindRozoPaymentReference({
        orderId: order._id,
        paymentId: payment._id,
        rozoPaymentId: remotePayment.id,
        payinDepositAddress: remotePayment.source?.receiverAddress,
        reason: 'Initialized ROZO payment intent via official ROZO API.',
        actorType: 'SYSTEM',
        actorId: user._id.toString(),
      });
      order = bound.order;
      payment = bound.payment;
      initMode = 'rozo_api';
    } catch (rozoErr: any) {
      if (!cfg.isSandbox) {
        await applyRozoPaymentTransition({
          paymentId: payment._id,
          orderId: order._id,
          targetStatus: 'FAILED',
          reason: rozoErr?.message || 'Failed to initialize ROZO payment intent.',
          actorType: 'SYSTEM',
          actorId: user._id.toString(),
        }).catch(() => {});

        await logAudit({
          req,
          action: 'ROZO_ORDER_INIT_FAILED',
          resourceType: 'Order',
          resourceId: order._id.toString(),
          metadata: {
            orderNumber: order.orderNumber,
            error: rozoErr?.message,
          },
        });

        sendError(
          res,
          rozoErr instanceof RozoApiError
            ? rozoErr.message
            : 'Failed to initialize ROZO payment gateway.',
          rozoErr instanceof RozoApiError ? rozoErr.statusCode : 502
        );
        return;
      }
      initMode = 'sdk_client_init';
    }

    await logAudit({
      req,
      action: 'ROZO_ORDER_CREATED',
      resourceType: 'Order',
      resourceId: order._id.toString(),
      metadata: {
        orderNumber: order.orderNumber,
        totalInr: order.total,
        quotedUsdcAmount,
        exchangeRateInrPerUsd: fxQuote.inrPerUsd,
        rozoPaymentId: payment.rozoPaymentId,
      },
    });

    sendSuccess(
      res,
      {
        order,
        payment,
        rozo: formatRozoClientPayload(order, payment, initMode),
      },
      'Pending ROZO order and fixed USDC quote created successfully',
      201
    );
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/payments/rozo/attach
 * Attaches an external ROZO payment ID from the frontend SDK without trusting
 * client-side payment-success claims: independently queries ROZO backend API,
 * enforces all 10 integrity invariants (including destination TX hash), and reconciles state.
 */
export async function attachRozoPayment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user as IUser;
    const { orderId, rozoPaymentId, paymentTxHash, payerWalletAddress } = req.body || {};

    if (!orderId || !mongoose.Types.ObjectId.isValid(String(orderId))) {
      sendError(res, 'Valid MongoDB orderId is required.', 400);
      return;
    }

    const cleanRozoId = typeof rozoPaymentId === 'string' ? rozoPaymentId.trim() : '';
    if (!cleanRozoId) {
      sendError(res, 'rozoPaymentId is required.', 400);
      return;
    }

    const order = await Order.findById(orderId);
    if (!order) {
      sendError(res, 'Order not found.', 404);
      return;
    }

    if (order.userId.toString() !== user._id.toString() && user.role !== 'ADMIN') {
      sendError(res, 'Access denied. You do not own this order.', 403);
      return;
    }

    if (order.status === 'CANCELLED') {
      sendError(res, 'Cancelled orders cannot accept ROZO payments.', 409);
      return;
    }

    const payment = await Payment.findOne({ orderId: order._id }).sort({ attemptNumber: -1 });
    if (!payment) {
      sendError(res, 'No ROZO payment quote exists for this order.', 404);
      return;
    }

    const wasTerminalUnpaid = ['EXPIRED', 'FAILED'].includes(payment.status);

    const result = await verifyAndReconcileWithRozo({
      req,
      order,
      payment,
      expectedRozoPaymentId: cleanRozoId,
      actorType: user.role === 'ADMIN' ? 'ADMIN' : 'USER',
      actorId: user._id.toString(),
      actorEmail: user.email,
      paymentTxHashFallback: typeof paymentTxHash === 'string' ? paymentTxHash.trim() : undefined,
      payerWalletFallback:
        typeof payerWalletAddress === 'string' ? payerWalletAddress.trim() : undefined,
    });

    if (!result.remote) {
      sendError(res, 'ROZO payment record not found at payment provider.', 404);
      return;
    }

    const [boundOrder, boundPayment] = await Promise.all([
      Order.findById(order._id),
      Payment.findById(payment._id),
    ]);

    const webhookReconciliation = await reconcileUnmatchedWebhooksForPayment({
      order: boundOrder || order,
      payment: boundPayment || payment,
      rozoPaymentId: cleanRozoId,
      prefetchedRemote: result.remote,
      req,
      actorId: user._id.toString(),
      actorEmail: user.email,
    });

    const [updatedOrder, updatedPayment] = await Promise.all([
      Order.findById(order._id),
      Payment.findById(payment._id),
    ]);

    if (
      wasTerminalUnpaid &&
      updatedPayment &&
      !['PROCESSING', 'PAID'].includes(updatedPayment.status)
    ) {
      sendError(
        res,
        'This payment quote has expired or failed. Please generate a fresh payment quote via retry.',
        409
      );
      return;
    }

    sendSuccess(
      res,
      {
        order: updatedOrder,
        payment: updatedPayment,
        rozoStatus: result.remote.status,
        verificationReason: result.verificationReason || null,
        fulfillmentTriggered: Boolean(updatedOrder?.fulfillment?.triggered),
        reconciledWebhookEvents: webhookReconciliation.reconciledCount,
      },
      'ROZO payment verified against provider API successfully'
    );
  } catch (error) {
    if (error instanceof RozoVerificationError || error instanceof RozoApiError) {
      sendError(res, error.message, error.statusCode);
      return;
    }
    next(error);
  }
}

/**
 * GET /api/payments/rozo/status/:orderId
 * Enforces strict order ownership, refreshes PENDING/PROCESSING payments directly from ROZO API,
 * reconciles expired quotes cleanly, and returns synchronized payment & fulfillment state.
 */
export async function getRozoOrderStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user as IUser;
    const { orderId } = req.params;
    const shouldRefresh = req.query.refresh !== 'false';

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      sendError(res, 'Order not found.', 404);
      return;
    }

    const order = await Order.findById(orderId);
    if (!order) {
      sendError(res, 'Order not found.', 404);
      return;
    }

    const isOwner = order.userId.toString() === user._id.toString();
    const isPrivileged = ['ADMIN', 'PHARMACIST'].includes(user.role);
    if (!isOwner && !isPrivileged) {
      sendError(
        res,
        'Access denied. You are not authorized to view payment status for this order.',
        403
      );
      return;
    }

    const payment = await Payment.findOne({ orderId: order._id }).sort({ attemptNumber: -1 });
    if (!payment) {
      sendSuccess(res, {
        orderId: order._id,
        orderNumber: order.orderNumber,
        orderStatus: order.status,
        paymentStatus: order.payment?.status || 'PENDING',
        isPaid: ['COMPLETED', 'PAID'].includes(order.payment?.status || ''),
        fulfillment: order.fulfillment || null,
        canRetryPayment: false,
        payment: null,
      });
      return;
    }

    if (shouldRefresh && ['PENDING', 'PROCESSING'].includes(payment.status)) {
      let handledViaRemote = false;
      try {
        const reconciled = await verifyAndReconcileWithRozo({
          req,
          order,
          payment,
          expectedRozoPaymentId: payment.rozoPaymentId || undefined,
          actorType: 'SYSTEM',
          actorId: user._id.toString(),
          actorEmail: user.email,
        });
        handledViaRemote = Boolean(reconciled.remote);
      } catch {
        // Resilient fallback: serve authoritative DB state if upstream ROZO API is temporarily unreachable
      }

      if (
        !handledViaRemote &&
        payment.status === 'PENDING' &&
        payment.quoteExpiresAt &&
        Date.now() > payment.quoteExpiresAt.getTime()
      ) {
        await reconcileExpiredRozoPayments({
          orderId: order._id,
          actorId: user._id.toString(),
        }).catch(() => {});
      }
    }

    const [latestOrder, latestPayment] = await Promise.all([
      Order.findById(order._id),
      Payment.findById(payment._id),
    ]);

    const currentPayment = latestPayment || payment;
    const currentOrder = latestOrder || order;
    const canRetryPayment =
      currentOrder.status === 'PENDING_PAYMENT' &&
      ['FAILED', 'EXPIRED'].includes(currentPayment.status);

    sendSuccess(res, {
      orderId: currentOrder._id,
      orderNumber: currentOrder.orderNumber,
      orderStatus: currentOrder.status,
      paymentStatus: currentPayment.status,
      isPaid: currentPayment.status === 'PAID',
      verifiedAt: currentPayment.verifiedAt || null,
      fulfillment: currentOrder.fulfillment || null,
      canRetryPayment,
      payment: currentPayment,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/payments/rozo/retry/:orderId
 * Allows the customer to create a fresh ROZO quote & payment attempt for an unpaid order
 * whose previous attempt FAILED or EXPIRED, after first rechecking ROZO to rescue any late settlement.
 */
export async function retryRozoOrderPayment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user as IUser;
    const { orderId } = req.params;
    const { settlementChainId, settlementTokenAddress } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      sendError(res, 'Valid MongoDB orderId is required.', 400);
      return;
    }

    const order = await Order.findById(orderId);
    if (!order) {
      sendError(res, 'Order not found.', 404);
      return;
    }

    if (order.userId.toString() !== user._id.toString() && user.role !== 'ADMIN') {
      sendError(res, 'Access denied. You do not own this order.', 403);
      return;
    }

    // Check expired quotes against ROZO first in case settlement actually landed right before timeout
    await reconcileExpiredRozoPayments({
      orderId: order._id,
      actorId: user._id.toString(),
    });

    const latestOrder = await Order.findById(order._id);
    const latestPayment = await Payment.findOne({ orderId: order._id }).sort({ attemptNumber: -1 });

    if (!latestOrder || latestOrder.status !== 'PENDING_PAYMENT') {
      sendError(
        res,
        `Order in status '${latestOrder?.status || order.status}' cannot create a retry payment quote.`,
        409
      );
      return;
    }

    if (!latestPayment) {
      sendError(res, 'No previous ROZO payment attempt found for this order.', 404);
      return;
    }

    if (['PENDING', 'PROCESSING', 'PAID'].includes(latestPayment.status)) {
      sendError(
        res,
        `Cannot create retry while payment attempt #${latestPayment.attemptNumber} is in status '${latestPayment.status}'.`,
        409
      );
      return;
    }

    const cfg = getRozoBackendConfig();
    if (!cfg.hasMerchantWallet) {
      sendError(
        res,
        'ROZO merchant receiving wallet is not configured on the server (ROZO_MERCHANT_WALLET).',
        503
      );
      return;
    }

    const settlementRoute = resolveBackendSettlementRoute(
      settlementChainId ? Number(settlementChainId) : latestPayment.chainId,
      settlementTokenAddress ? String(settlementTokenAddress) : latestPayment.tokenContractAddress,
      cfg.allowedSettlementRoutes
    );

    const fxQuote = await getInrPerUsdRate();
    const { quotedUsdcAmount } = convertInrToUsdcQuote(
      latestOrder.total,
      fxQuote.inrPerUsd,
      settlementRoute.decimals
    );
    const quoteExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const createdRetry = await createRetryRozoPaymentAttempt({
      orderId: latestOrder._id,
      userId: latestOrder.userId,
      previousPaymentId: latestPayment._id,
      previousAttemptNumber: latestPayment.attemptNumber,
      rozoAppId: cfg.appId,
      quotedUsdcAmount,
      exchangeRateInrPerUsd: fxQuote.inrPerUsd,
      rateSource: fxQuote.rateSource,
      quoteExpiresAt,
      blockchainNetwork: settlementRoute.chainName,
      chainId: settlementRoute.chainId,
      tokenSymbol: settlementRoute.symbol,
      tokenContractAddress: settlementRoute.tokenAddress,
      tokenDecimals: settlementRoute.decimals,
      receivingWalletAddress: cfg.merchantWallet,
    });

    let retryOrder = createdRetry.order;
    let retryPayment = createdRetry.payment;
    let initMode: 'rozo_api' | 'sdk_client_init' = 'sdk_client_init';

    try {
      const remotePayment = await createRozoRemotePayment({
        orderNumber: retryOrder.orderNumber,
        mongoOrderId: retryOrder._id.toString(),
        userId: retryOrder.userId.toString(),
        quotedUsdcAmount,
        settlementRoute,
        receivingWalletAddress: cfg.merchantWallet,
        title: `Medicare Order ${retryOrder.orderNumber} (Retry #${retryPayment.attemptNumber})`,
        description: `${retryOrder.items.length} medicine item(s) - ${formatINR(retryOrder.total)}`,
      });

      const conflict = await Payment.findOne({
        rozoPaymentId: remotePayment.id,
        orderId: { $ne: retryOrder._id },
      });
      if (conflict) {
        throw new Error('ROZO returned a payment identifier already associated with another order.');
      }

      const bound = await bindRozoPaymentReference({
        orderId: retryOrder._id,
        paymentId: retryPayment._id,
        rozoPaymentId: remotePayment.id,
        payinDepositAddress: remotePayment.source?.receiverAddress,
        reason: `Initialized retry #${retryPayment.attemptNumber} via official ROZO API.`,
        actorType: 'SYSTEM',
        actorId: user._id.toString(),
      });
      retryOrder = bound.order;
      retryPayment = bound.payment;
      initMode = 'rozo_api';
    } catch (rozoErr: any) {
      if (!cfg.isSandbox) {
        await applyRozoPaymentTransition({
          paymentId: retryPayment._id,
          orderId: retryOrder._id,
          targetStatus: 'FAILED',
          reason: rozoErr?.message || 'Failed to initialize retry ROZO payment intent.',
          actorType: 'SYSTEM',
          actorId: user._id.toString(),
        }).catch(() => {});

        sendError(
          res,
          rozoErr instanceof RozoApiError
            ? rozoErr.message
            : 'Failed to initialize retry ROZO payment gateway.',
          rozoErr instanceof RozoApiError ? rozoErr.statusCode : 502
        );
        return;
      }
      initMode = 'sdk_client_init';
    }

    await logAudit({
      req,
      action: 'ROZO_PAYMENT_RETRY_CREATED',
      resourceType: 'Payment',
      resourceId: retryPayment._id.toString(),
      metadata: {
        orderId: retryOrder._id.toString(),
        orderNumber: retryOrder.orderNumber,
        attemptNumber: retryPayment.attemptNumber,
        previousPaymentId: latestPayment._id.toString(),
        quotedUsdcAmount,
      },
    });

    sendSuccess(
      res,
      {
        order: retryOrder,
        payment: retryPayment,
        rozo: formatRozoClientPayload(retryOrder, retryPayment, initMode),
      },
      `Retry ROZO payment quote #${retryPayment.attemptNumber} created successfully`,
      201
    );
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/payments/rozo/reconcile-expired
 * Admin endpoint to sweep expired PENDING quotes, rescue any late-settled ones against ROZO API,
 * and mark genuinely unpaid quotes as EXPIRED.
 */
export async function reconcileExpiredEndpoint(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user as IUser;
    const { orderId, limit } = req.body || {};

    let parsedOrderId: mongoose.Types.ObjectId | undefined;
    if (orderId) {
      if (!mongoose.Types.ObjectId.isValid(String(orderId))) {
        sendError(res, 'Invalid orderId provided.', 400);
        return;
      }
      parsedOrderId = new mongoose.Types.ObjectId(String(orderId));
    }

    const summary = await reconcileExpiredRozoPayments({
      orderId: parsedOrderId,
      limit: limit ? Number(limit) : 25,
      actorId: user._id.toString(),
    });

    await logAudit({
      req,
      action: 'ROZO_EXPIRED_RECONCILIATION_RUN',
      resourceType: 'Payment',
      metadata: {
        orderId: parsedOrderId?.toString(),
        ...summary,
      },
    });

    sendSuccess(res, summary, 'Expired ROZO quote reconciliation completed');
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/payments/rozo/history
 * Returns paginated payment history strictly scoped to the authenticated customer.
 */
export async function getRozoPaymentHistory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user as IUser;
    const { status, orderId, page = 1, limit = 15 } = req.query;

    const query: Record<string, any> = { userId: user._id };

    if (status) {
      const normalizedStatus = String(status).toUpperCase() as RozoPaymentStatus;
      if (!VALID_PAYMENT_STATUSES.includes(normalizedStatus)) {
        sendError(res, 'Invalid payment status filter.', 400);
        return;
      }
      query.status = normalizedStatus;
    }

    if (orderId) {
      if (!mongoose.Types.ObjectId.isValid(String(orderId))) {
        sendError(res, 'Invalid orderId filter.', 400);
        return;
      }
      const targetOrder = await Order.findById(String(orderId)).select('userId');
      if (
        targetOrder &&
        targetOrder.userId.toString() !== user._id.toString() &&
        !['ADMIN', 'PHARMACIST'].includes(user.role)
      ) {
        sendError(
          res,
          'Access denied. You cannot access payment records for another customer order.',
          403
        );
        return;
      }
      query.orderId = new mongoose.Types.ObjectId(String(orderId));
    }

    const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(String(limit), 10) || 15));
    const skip = (pageNum - 1) * limitNum;

    const [payments, total] = await Promise.all([
      Payment.find(query)
        .populate(
          'orderId',
          'orderNumber status total trackingNumber items fulfillment payment createdAt'
        )
        .sort({ paymentCreatedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limitNum),
      Payment.countDocuments(query),
    ]);

    sendSuccess(res, {
      payments,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/payments/rozo/webhook
 * Public signed webhook handler verifying HMAC-SHA256 (`X-Rozo-Signature` + `X-Rozo-Timestamp`)
 * against raw untouched request bytes before JSON parsing, persisting & retrying unprocessed events,
 * queueing unmatched payment IDs for reconciliation upon attachment, and verifying settlement via ROZO API.
 */
export async function handleRozoWebhook(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawBody: Buffer | string = Buffer.isBuffer(req.body)
      ? req.body
      : typeof (req as any).rawBody === 'string'
        ? (req as any).rawBody
        : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body || {});

    const outcome = await processIncomingRozoWebhook({
      req,
      rawBody,
      signatureHeader: req.header('x-rozo-signature'),
      timestampHeader: req.header('x-rozo-timestamp'),
    });

    if (!outcome.success) {
      sendError(res, outcome.message, outcome.httpStatus);
      return;
    }

    sendSuccess(res, outcome.data, outcome.message, outcome.httpStatus);
  } catch (error) {
    next(error);
  }
}
