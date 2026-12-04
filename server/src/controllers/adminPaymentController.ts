import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { Payment, PaymentWebhookEvent, RozoPaymentStatus } from '../models/Payment';
import { AuditLog } from '../models/AuditLog';
import { User, IUser } from '../models/User';
import { logAudit } from '../utils/audit';
import { escapeRegex } from '../utils/regex';
import { sendError, sendSuccess } from '../utils/response';
import { RozoApiError } from '../services/rozoApiService';
import { RozoVerificationError, verifyAndReconcileWithRozo } from '../services/rozoVerificationService';

const ALLOWED_SINGLE_STATUSES = new Set<RozoPaymentStatus>([
  'PENDING',
  'PROCESSING',
  'PAID',
  'FAILED',
  'EXPIRED',
  'REFUNDED',
]);

async function buildAdminPaymentsQuery(queryParams: Request['query']): Promise<Record<string, any>> {
  const { status, search, orderId, customerId, dateFrom, dateTo, network } = queryParams;
  const filter: Record<string, any> = {};

  if (status && String(status).toUpperCase() !== 'ALL') {
    const upper = String(status).toUpperCase();
    if (upper === 'FAILED_OR_EXPIRED') {
      filter.status = { $in: ['FAILED', 'EXPIRED'] };
    } else if (upper === 'PENDING_OR_PROCESSING') {
      filter.status = { $in: ['PENDING', 'PROCESSING'] };
    } else if (ALLOWED_SINGLE_STATUSES.has(upper as RozoPaymentStatus)) {
      filter.status = upper;
    }
  }

  if (orderId) {
    const cleanOrd = String(orderId).trim();
    if (mongoose.Types.ObjectId.isValid(cleanOrd)) {
      filter.orderId = new mongoose.Types.ObjectId(cleanOrd);
    } else {
      filter.orderNumber = new RegExp(escapeRegex(cleanOrd), 'i');
    }
  }

  if (customerId && mongoose.Types.ObjectId.isValid(String(customerId).trim())) {
    filter.userId = new mongoose.Types.ObjectId(String(customerId).trim());
  }

  if (network && String(network).trim() && String(network).toUpperCase() !== 'ALL') {
    filter.blockchainNetwork = new RegExp(escapeRegex(String(network).trim()), 'i');
  }

  if (dateFrom || dateTo) {
    filter.paymentCreatedAt = {};
    if (dateFrom) {
      const fromDate = new Date(String(dateFrom));
      if (!Number.isNaN(fromDate.getTime())) {
        filter.paymentCreatedAt.$gte = fromDate;
      }
    }
    if (dateTo) {
      const toDate = new Date(String(dateTo));
      if (!Number.isNaN(toDate.getTime())) {
        toDate.setHours(23, 59, 59, 999);
        filter.paymentCreatedAt.$lte = toDate;
      }
    }
    if (Object.keys(filter.paymentCreatedAt).length === 0) {
      delete filter.paymentCreatedAt;
    }
  }

  if (search && String(search).trim()) {
    const cleanSearch = String(search).trim();
    const regex = new RegExp(escapeRegex(cleanSearch), 'i');

    const matchingUsers = await User.find({
      $or: [{ fullName: regex }, { email: regex }, { phone: regex }],
    })
      .select('_id')
      .limit(50);

    const matchingUserIds = matchingUsers.map((u) => u._id);

    const orClauses: Record<string, any>[] = [
      { orderNumber: regex },
      { rozoPaymentId: regex },
      { paymentTxHash: regex },
      { settlementTxHash: regex },
      { payerWalletAddress: regex },
    ];

    if (mongoose.Types.ObjectId.isValid(cleanSearch)) {
      orClauses.push({ orderId: new mongoose.Types.ObjectId(cleanSearch) });
    }
    if (matchingUserIds.length > 0) {
      orClauses.push({ userId: { $in: matchingUserIds } });
    }

    filter.$or = orClauses;
  }

  return filter;
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * GET /api/admin/payments
 * Admin-only paginated list of ROZO cryptocurrency payment records with filters,
 * search (order ID, customer, ROZO ID, TX hash), and aggregate status KPIs.
 */
export async function getAdminPayments(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const filter = await buildAdminPaymentsQuery(req.query);
    const pageNum = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [payments, total, statusAgg] = await Promise.all([
      Payment.find(filter)
        .populate('userId', 'fullName email phone role')
        .populate(
          'orderId',
          'orderNumber status total items shippingAddress trackingNumber payment fulfillment prescriptionStatus createdAt'
        )
        .sort({ paymentCreatedAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limitNum),
      Payment.countDocuments(filter),
      Payment.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalInr: { $sum: '$originalAmountInr' },
            totalUsdc: { $sum: '$quotedUsdcNumeric' },
          },
        },
      ]),
    ]);

    const summary = {
      totalRecords: 0,
      paidCount: 0,
      paidInr: 0,
      paidUsdc: 0,
      pendingCount: 0,
      processingCount: 0,
      failedCount: 0,
      expiredCount: 0,
      refundedCount: 0,
    };

    for (const row of statusAgg || []) {
      const c = Number(row.count || 0);
      summary.totalRecords += c;
      switch (row._id) {
        case 'PAID':
          summary.paidCount = c;
          summary.paidInr = Number((row.totalInr || 0).toFixed(2));
          summary.paidUsdc = Number((row.totalUsdc || 0).toFixed(6));
          break;
        case 'PENDING':
          summary.pendingCount = c;
          break;
        case 'PROCESSING':
          summary.processingCount = c;
          break;
        case 'FAILED':
          summary.failedCount = c;
          break;
        case 'EXPIRED':
          summary.expiredCount = c;
          break;
        case 'REFUNDED':
          summary.refundedCount = c;
          break;
        default:
          break;
      }
    }

    sendSuccess(res, {
      payments,
      summary,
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
 * GET /api/admin/payments/:id
 * Returns complete transaction detail, order medicine items, customer profile,
 * payment attempt history on the same order, sanitized webhook logs, and audit entries.
 */
export async function getAdminPaymentDetail(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      sendError(res, 'Payment record not found.', 404);
      return;
    }

    const payment = await Payment.findById(id)
      .populate('userId', 'fullName email phone role isActive')
      .populate(
        'orderId',
        'orderNumber status total subtotal discount tax deliveryFee items shippingAddress trackingNumber payment fulfillment prescriptionStatus createdAt'
      );

    if (!payment) {
      sendError(res, 'Payment record not found.', 404);
      return;
    }

    const orderObjectId =
      typeof payment.orderId === 'object' && payment.orderId !== null
        ? (payment.orderId as any)._id
        : payment.orderId;

    const webhookQueryOr: Record<string, any>[] = [{ paymentId: payment._id }];
    if (orderObjectId) webhookQueryOr.push({ orderId: orderObjectId });
    if (payment.rozoPaymentId) webhookQueryOr.push({ rozoPaymentId: payment.rozoPaymentId });

    const [attemptHistory, webhookEvents, auditLogs] = await Promise.all([
      Payment.find({ orderId: orderObjectId }).sort({ attemptNumber: -1 }),
      PaymentWebhookEvent.find({ $or: webhookQueryOr })
        .select('-rawPayload')
        .sort({ receivedAt: -1 })
        .limit(20),
      AuditLog.find({
        $or: [
          { resourceId: payment._id.toString() },
          ...(orderObjectId ? [{ resourceId: orderObjectId.toString() }] : []),
        ],
      })
        .sort({ timestamp: -1 })
        .limit(30),
    ]);

    sendSuccess(res, {
      payment,
      attemptHistory,
      webhookEvents,
      auditLogs,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/admin/payments/:id/reconcile
 * Triggers an authoritative server-side re-verification against the ROZO API.
 * Strictly blocks any manual override attempting to mark an unverified payment as PAID.
 */
export async function reconcileAdminPaymentWithRozo(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const adminUser = req.user as IUser;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      sendError(res, 'Payment record not found.', 404);
      return;
    }

    const body = req.body || {};
    if (
      body.forcePaid ||
      body.markPaid ||
      String(body.status || '').toUpperCase() === 'PAID' ||
      String(body.targetStatus || '').toUpperCase() === 'PAID'
    ) {
      await logAudit({
        req,
        action: 'ADMIN_UNVERIFIED_PAYMENT_OVERRIDE_BLOCKED',
        resourceType: 'Payment',
        resourceId: id,
        metadata: {
          attemptedBody: {
            status: body.status,
            targetStatus: body.targetStatus,
            forcePaid: Boolean(body.forcePaid),
            markPaid: Boolean(body.markPaid),
          },
        },
      });
      sendError(
        res,
        'Security policy violation: Administrators cannot manually mark an unverified payment as PAID.',
        403
      );
      return;
    }

    const payment = await Payment.findById(id);
    if (!payment) {
      sendError(res, 'Payment record not found.', 404);
      return;
    }

    const order = await Order.findById(payment.orderId);
    if (!order) {
      sendError(res, 'Associated order not found.', 404);
      return;
    }

    const outcome = await verifyAndReconcileWithRozo({
      req,
      order,
      payment,
      expectedRozoPaymentId: payment.rozoPaymentId || undefined,
      actorType: 'ADMIN',
      actorId: adminUser._id.toString(),
      actorEmail: adminUser.email,
    });

    await logAudit({
      req,
      action: 'ADMIN_PAYMENT_RECONCILED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        orderId: order._id.toString(),
        orderNumber: order.orderNumber,
        rozoPaymentId: outcome.remote?.id || payment.rozoPaymentId,
        remoteStatus: outcome.remote?.status || null,
        resultingStatus: outcome.transition?.payment?.status || payment.status,
      },
    });

    const refreshedPayment = await Payment.findById(payment._id)
      .populate('userId', 'fullName email phone')
      .populate('orderId', 'orderNumber status total trackingNumber');

    sendSuccess(
      res,
      {
        payment: refreshedPayment || payment,
        remoteStatus: outcome.remote?.status || null,
        verificationReason: outcome.verificationReason || null,
      },
      'Re-verified payment against authoritative ROZO API.'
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
 * PATCH /api/admin/payments/:id/status
 * Explicitly enforces that financial settlement status cannot be manually flipped to PAID
 * without ROZO provider verification; rejects and audits all manual override attempts.
 */
export async function blockManualAdminPaymentStatusOverride(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { id } = req.params;
    const requestedStatus = String(req.body?.status || '').toUpperCase();

    await logAudit({
      req,
      action: 'ADMIN_UNVERIFIED_PAYMENT_OVERRIDE_BLOCKED',
      resourceType: 'Payment',
      resourceId: mongoose.Types.ObjectId.isValid(id) ? id : undefined,
      metadata: {
        requestedStatus,
        reason: 'Manual payment financial status mutation is disallowed; use ROZO verification.',
      },
    });

    sendError(
      res,
      'Security policy violation: Cannot manually alter cryptocurrency payment status or mark an unverified payment as PAID. Use provider re-verification instead.',
      403
    );
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/admin/payments/export
 * Streams filtered ROZO payment records as an RFC-4180 CSV file for accounting/auditing
 * and records an ADMIN_PAYMENTS_EXPORTED audit event.
 */
export async function exportAdminPaymentsCsv(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const filter = await buildAdminPaymentsQuery(req.query);
    const payments = await Payment.find(filter)
      .populate('userId', 'fullName email phone')
      .populate('orderId', 'orderNumber status total trackingNumber createdAt')
      .sort({ paymentCreatedAt: -1, createdAt: -1 })
      .limit(2000);

    await logAudit({
      req,
      action: 'ADMIN_PAYMENTS_EXPORTED',
      resourceType: 'Payment',
      metadata: {
        exportedCount: payments.length,
        statusFilter: req.query.status || 'ALL',
        hasSearch: Boolean(req.query.search),
      },
    });

    const headers = [
      'Order Number',
      'Order Mongo ID',
      'Order Confirmation Status',
      'Customer Name',
      'Customer Email',
      'Customer Phone',
      'Medicines',
      'Total INR',
      'Quoted USDC',
      'Paid USDC',
      'FX Rate (INR/USD)',
      'ROZO Payment ID',
      'Payment Method',
      'Blockchain Network',
      'Chain ID',
      'Token Symbol',
      'Token Contract Address',
      'Customer TX Hash',
      'Settlement TX Hash',
      'Payment Status',
      'Payment Created At',
      'Payment Verified At',
      'Failure Reason',
    ];

    const rows = payments.map((p: any) => {
      const cust = typeof p.userId === 'object' && p.userId !== null ? p.userId : null;
      const ord = typeof p.orderId === 'object' && p.orderId !== null ? p.orderId : null;
      const medSummary = (p.medicines || [])
        .map((m: any) => `${m.name} x${m.quantity}`)
        .join('; ');

      return [
        ord?.orderNumber || p.orderNumber || '',
        ord?._id?.toString() || p.orderId?.toString() || '',
        ord?.status || '',
        cust?.fullName || '',
        cust?.email || '',
        cust?.phone || '',
        medSummary,
        p.originalAmountInr,
        p.quotedUsdcAmount,
        p.paidUsdcAmount || '',
        p.exchangeRateInrPerUsd,
        p.rozoPaymentId || '',
        'ROZO Crypto Pay',
        p.blockchainNetwork,
        p.chainId,
        p.tokenSymbol,
        p.tokenContractAddress,
        p.paymentTxHash || '',
        p.settlementTxHash || '',
        p.status,
        p.paymentCreatedAt ? new Date(p.paymentCreatedAt).toISOString() : '',
        p.verifiedAt ? new Date(p.verifiedAt).toISOString() : '',
        p.failureReason || '',
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const csvContent = [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
    const dateStamp = new Date().toISOString().slice(0, 10);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="medicare-rozo-payments-${dateStamp}.csv"`
    );
    res.status(200).send(csvContent);
  } catch (error) {
    next(error);
  }
}

