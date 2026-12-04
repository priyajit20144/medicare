import crypto from 'crypto';
import { Request } from 'express';
import mongoose from 'mongoose';
import { getRozoBackendConfig } from '../config/rozo';
import { IOrder, Order } from '../models/Order';
import { IPayment, IPaymentWebhookEvent, Payment, PaymentWebhookEvent } from '../models/Payment';
import { logAudit } from '../utils/audit';
import {
  RozoApiError,
  RozoRemotePayment,
  fetchRozoPaymentById,
  sanitizeRozoSecrets,
  verifyRozoWebhookSignature,
} from './rozoApiService';
import {
  RozoVerificationError,
  verifyAndReconcileWithRozo,
} from './rozoVerificationService';

const COMPLETION_EVENT_TYPES = new Set([
  'payment_payin_completed',
  'payment_payout_completed',
]);

const IN_FLIGHT_STALE_MS = 60_000;

export interface ProcessWebhookOutcome {
  httpStatus: number;
  success: boolean;
  message: string;
  data?: Record<string, any>;
}

/**
 * Computes deterministic webhook idempotency key per official ROZO docs:
 * - Completion events (`payment_payin_completed`, `payment_payout_completed`) happen at most once per payment -> `(data.id, type)`.
 * - Other events (e.g. `payment_bounced`) may occur repeatedly for the same payment -> scoped per delivery (`event_id`).
 */
export function buildRozoWebhookEventKey(params: {
  eventType: string;
  rozoPaymentId?: string;
  orderRef?: string;
  eventId?: string;
  timestampHeader?: string;
  payloadHash: string;
}): string {
  const normalizedType = params.eventType.trim().toLowerCase();
  const cleanRozoId = (params.rozoPaymentId || '').trim();
  const cleanOrderRef = (params.orderRef || '').trim();
  const cleanEventId = (params.eventId || '').trim();

  if (COMPLETION_EVENT_TYPES.has(normalizedType)) {
    if (cleanRozoId) {
      return `${cleanRozoId}:${normalizedType}`;
    }
    return `order:${cleanOrderRef || 'unknown'}:${normalizedType}:${params.payloadHash.slice(0, 16)}`;
  }

  if (cleanEventId) {
    return `${cleanRozoId || cleanOrderRef || 'unknown'}:${normalizedType}:delivery:${cleanEventId}`;
  }

  return `${cleanRozoId || cleanOrderRef || 'unknown'}:${normalizedType}:${params.timestampHeader || 'ts'}:${params.payloadHash.slice(0, 16)}`;
}

async function resolveLocalPaymentAndOrder(params: {
  rozoPaymentId?: string;
  remoteOrEvent: RozoRemotePayment;
}): Promise<{ payment: IPayment | null; order: IOrder | null }> {
  const { rozoPaymentId, remoteOrEvent } = params;

  let payment: IPayment | null = rozoPaymentId
    ? await Payment.findOne({ rozoPaymentId })
    : null;
  let order: IOrder | null = payment ? await Order.findById(payment.orderId) : null;

  if (payment && order) {
    return { payment, order };
  }

  const candidateRefs = [
    remoteOrEvent.orderId,
    remoteOrEvent.externalId,
    remoteOrEvent.metadata?.mongoOrderId,
    remoteOrEvent.metadata?.orderNumber,
    remoteOrEvent.metadata?.externalId,
  ]
    .map((v) => (v ? String(v).trim() : ''))
    .filter(Boolean);

  for (const ref of candidateRefs) {
    order = mongoose.Types.ObjectId.isValid(ref)
      ? await Order.findById(ref)
      : await Order.findOne({ orderNumber: ref });

    if (order) {
      const latest = await Payment.findOne({ orderId: order._id }).sort({ attemptNumber: -1 });
      if (latest) {
        return { payment: latest, order };
      }
    }
  }

  return { payment: null, order: null };
}

async function updateWebhookEventState(
  eventId: mongoose.Types.ObjectId,
  update: {
    processingStatus: IPaymentWebhookEvent['processingStatus'];
    processingResult: IPaymentWebhookEvent['processingResult'];
    orderId?: mongoose.Types.ObjectId;
    paymentId?: mongoose.Types.ObjectId;
    errorMessage?: string;
    processedAt?: Date;
    reconciledAt?: Date;
    reconciledBy?: IPaymentWebhookEvent['reconciledBy'];
    clearError?: boolean;
  }
): Promise<void> {
  const $set: Record<string, any> = {
    processingStatus: update.processingStatus,
    processingResult: update.processingResult,
    lastAttemptAt: new Date(),
  };
  if (update.orderId) $set.orderId = update.orderId;
  if (update.paymentId) $set.paymentId = update.paymentId;
  if (update.errorMessage) $set.errorMessage = sanitizeRozoSecrets(update.errorMessage);
  if (update.processedAt) $set.processedAt = update.processedAt;
  if (update.reconciledAt) $set.reconciledAt = update.reconciledAt;
  if (update.reconciledBy) $set.reconciledBy = update.reconciledBy;

  const updateDoc: Record<string, any> = { $set };
  if (update.clearError) {
    updateDoc.$unset = { errorMessage: '' };
  }

  await PaymentWebhookEvent.findOneAndUpdate({ _id: eventId }, updateDoc);
}

async function claimOrCreateWebhookEvent(params: {
  eventKey: string;
  eventId?: string;
  eventType: string;
  rozoAppId?: string;
  rozoPaymentId?: string;
  payloadHash: string;
  rawSummary: Record<string, any>;
  rawPayload: Record<string, any>;
}): Promise<{
  claimState: 'CLAIMED' | 'RETRIED' | 'ALREADY_PROCESSED' | 'IN_FLIGHT';
  eventDoc: IPaymentWebhookEvent;
}> {
  const now = new Date();
  let existing = await PaymentWebhookEvent.findOne({
    provider: 'rozo',
    eventKey: params.eventKey,
  });

  if (!existing) {
    try {
      const [created] = await PaymentWebhookEvent.create([
        {
          provider: 'rozo',
          eventKey: params.eventKey,
          eventId: params.eventId,
          eventType: params.eventType,
          rozoAppId: params.rozoAppId,
          rozoPaymentId: params.rozoPaymentId,
          payloadHash: params.payloadHash,
          signatureVerified: true,
          processingStatus: 'PROCESSING',
          processingResult: 'PROCESSING',
          attemptCount: 1,
          deliveryCount: 1,
          lastAttemptAt: now,
          rawSummary: params.rawSummary,
          rawPayload: params.rawPayload,
          receivedAt: now,
        },
      ]);
      return { claimState: 'CLAIMED', eventDoc: created };
    } catch (err: any) {
      if (err?.code !== 11000) {
        throw err;
      }
      existing = await PaymentWebhookEvent.findOne({
        provider: 'rozo',
        eventKey: params.eventKey,
      });
      if (!existing) {
        throw new Error('Concurrent webhook persistence collision; retry delivery.');
      }
    }
  }

  const effectiveStatus: IPaymentWebhookEvent['processingStatus'] =
    existing.processingStatus ||
    (existing.processingResult === 'PROCESSED'
      ? 'PROCESSED'
      : existing.processingResult === 'UNMATCHED'
        ? 'UNMATCHED'
        : existing.processingResult === 'FAILED'
          ? 'FAILED'
          : 'RECEIVED');

  // Only treat as duplicate/already done when prior run ACTUALLY succeeded (`PROCESSED`)
  if (effectiveStatus === 'PROCESSED') {
    await PaymentWebhookEvent.findOneAndUpdate(
      { _id: existing._id },
      { $inc: { deliveryCount: 1 } }
    ).catch(() => {});
    return { claimState: 'ALREADY_PROCESSED', eventDoc: existing };
  }

  if (effectiveStatus === 'PROCESSING') {
    const lastMs = existing.lastAttemptAt ? new Date(existing.lastAttemptAt).getTime() : 0;
    if (lastMs && Date.now() - lastMs < IN_FLIGHT_STALE_MS) {
      return { claimState: 'IN_FLIGHT', eventDoc: existing };
    }
  }

  // Previously stored but unprocessed (`RECEIVED`, `FAILED`, `UNMATCHED`, or stale `PROCESSING`):
  // must NEVER be acknowledged as duplicate — atomically claim for retry!
  const claimed = await PaymentWebhookEvent.findOneAndUpdate(
    {
      _id: existing._id,
      $or: [
        { processingStatus: { $in: ['RECEIVED', 'FAILED', 'UNMATCHED'] } },
        { processingStatus: 'PROCESSING', lastAttemptAt: { $lte: new Date(Date.now() - IN_FLIGHT_STALE_MS) } },
        { processingStatus: { $exists: false } },
      ],
    },
    {
      $set: {
        processingStatus: 'PROCESSING',
        processingResult: 'PROCESSING',
        lastAttemptAt: now,
        ...(params.eventId ? { eventId: params.eventId } : {}),
        rawSummary: params.rawSummary,
        rawPayload: params.rawPayload,
      },
      $inc: { attemptCount: 1, deliveryCount: 1 },
    },
    { new: true }
  );

  if (!claimed) {
    const latest = await PaymentWebhookEvent.findById(existing._id);
    if (latest?.processingStatus === 'PROCESSED') {
      return { claimState: 'ALREADY_PROCESSED', eventDoc: latest };
    }
    return { claimState: 'IN_FLIGHT', eventDoc: latest || existing };
  }

  return { claimState: 'RETRIED', eventDoc: claimed };
}

/**
 * Full official ROZO webhook processor:
 * 1. Verifies HMAC-SHA256 signature over `${X-Rozo-Timestamp}.${rawBody}` (5-min window, constant-time) BEFORE JSON parsing.
 * 2. Stores every valid event in MongoDB (`PaymentWebhookEvent`), retrying previously stored unprocessed events.
 * 3. Handles unmatched `rozoPaymentId`s cleanly (`UNMATCHED` -> `202 Accepted`) for reconciliation upon `/attach`.
 * 4. Independently queries ROZO API for authoritative settlement verification before updating orders to `PAID`.
 */
export async function processIncomingRozoWebhook(input: {
  req: Request;
  rawBody: string | Buffer;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
}): Promise<ProcessWebhookOutcome> {
  const cfg = getRozoBackendConfig();
  const rawBuffer = Buffer.isBuffer(input.rawBody)
    ? input.rawBody
    : Buffer.from(String(input.rawBody || ''), 'utf8');
  const rawUtf8 = rawBuffer.toString('utf8');

  // 1. Verify HMAC-SHA256 & 5-minute replay timestamp BEFORE parsing JSON
  const sigCheck = verifyRozoWebhookSignature({
    rawBody: rawBuffer,
    signatureHeader: input.signatureHeader,
    timestampHeader: input.timestampHeader,
    secret: cfg.webhookSecret,
    toleranceSeconds: cfg.webhookToleranceSeconds,
  });

  if (!sigCheck.valid) {
    await logAudit({
      req: input.req,
      action: 'ROZO_WEBHOOK_REJECTED',
      resourceType: 'Payment',
      metadata: {
        reason: sanitizeRozoSecrets(sigCheck.reason || 'Unauthorized webhook request.'),
        hasSignature: Boolean(input.signatureHeader),
        hasTimestamp: Boolean(input.timestampHeader),
      },
    });
    return {
      httpStatus: !cfg.hasWebhookSecret ? 503 : 401,
      success: false,
      message: sigCheck.reason || 'Unauthorized webhook request.',
    };
  }

  // 2. Parse JSON only AFTER cryptographic signature check passes
  let payload: any;
  try {
    payload = rawUtf8 ? JSON.parse(rawUtf8) : null;
  } catch {
    await logAudit({
      req: input.req,
      action: 'ROZO_WEBHOOK_REJECTED',
      resourceType: 'Payment',
      metadata: { reason: 'Malformed JSON body after signature verification.' },
    });
    return {
      httpStatus: 400,
      success: false,
      message: 'Invalid JSON in ROZO webhook payload.',
    };
  }

  const eventData: RozoRemotePayment = payload?.data || payload || {};
  const eventType = String(payload?.type || payload?.event || eventData?.status || '').trim();
  const eventId =
    String(payload?.event_id || payload?.eventId || payload?.id || '').trim() || undefined;
  const rozoPaymentId = eventData?.id ? String(eventData.id).trim() : undefined;

  if (!payload || typeof payload !== 'object' || !eventType || (!rozoPaymentId && !eventData?.orderId)) {
    await logAudit({
      req: input.req,
      action: 'ROZO_WEBHOOK_REJECTED',
      resourceType: 'Payment',
      metadata: { reason: 'Missing event type or payment/order identifier.' },
    });
    return {
      httpStatus: 400,
      success: false,
      message: 'Invalid ROZO webhook payload.',
    };
  }

  // 3. Ignore webhooks intended for another merchant appId cleanly
  if (eventData.appId && eventData.appId !== cfg.appId) {
    return {
      httpStatus: 200,
      success: true,
      message: 'Webhook ignored (appId mismatch)',
      data: { received: true, ignored: true, reason: 'appId mismatch' },
    };
  }

  const payloadHash = crypto.createHash('sha256').update(rawBuffer).digest('hex');
  const eventKey = buildRozoWebhookEventKey({
    eventType,
    rozoPaymentId,
    orderRef: eventData.orderId || eventData.externalId || undefined,
    eventId,
    timestampHeader: input.timestampHeader,
    payloadHash,
  });

  const rawSummary = {
    eventId,
    eventType,
    rozoPaymentId,
    appId: eventData.appId,
    status: eventData.status,
    orderId: eventData.orderId,
  };

  // Sanitized payload stored for asynchronous reconciliation & retry
  const rawPayload = {
    event_id: eventId,
    type: eventType,
    timestamp: payload?.timestamp,
    data: eventData,
  };

  // 4. Persist or claim event atomically; retry previously stored unprocessed events
  let claim;
  try {
    claim = await claimOrCreateWebhookEvent({
      eventKey,
      eventId,
      eventType,
      rozoAppId: eventData.appId,
      rozoPaymentId,
      payloadHash,
      rawSummary,
      rawPayload,
    });
  } catch (err: any) {
    console.error('[ROZO Webhook Persistence Error]', sanitizeRozoSecrets(err?.message || ''));
    return {
      httpStatus: 500,
      success: false,
      message: 'Failed to persist ROZO webhook event state.',
    };
  }

  if (claim.claimState === 'ALREADY_PROCESSED') {
    await logAudit({
      req: input.req,
      action: 'ROZO_WEBHOOK_DUPLICATE_IGNORED',
      resourceType: 'Payment',
      resourceId: claim.eventDoc.paymentId?.toString(),
      metadata: {
        eventKey,
        eventId,
        rozoPaymentId,
        eventType,
      },
    });
    return {
      httpStatus: 200,
      success: true,
      message: 'Webhook already processed',
      data: { received: true, deduplicated: true, eventKey },
    };
  }

  if (claim.claimState === 'IN_FLIGHT') {
    return {
      httpStatus: 409,
      success: false,
      message: 'Webhook event is currently being processed; please retry.',
    };
  }

  const wasRetry = claim.claimState === 'RETRIED';

  // 5. Match local Payment + Order (including optional direct API lookup for metadata-stripped webhook payloads)
  let { payment, order } = await resolveLocalPaymentAndOrder({
    rozoPaymentId,
    remoteOrEvent: eventData,
  });

  let prefetchedRemote: RozoRemotePayment | null = null;

  if ((!payment || !order) && rozoPaymentId) {
    try {
      prefetchedRemote = await fetchRozoPaymentById(rozoPaymentId);
      const matched = await resolveLocalPaymentAndOrder({
        rozoPaymentId,
        remoteOrEvent: prefetchedRemote,
      });
      payment = matched.payment;
      order = matched.order;
    } catch (err: any) {
      // Distinguish transient/provider failure (retryable FAILED) vs genuine 404 not found (UNMATCHED)
      if (!(err instanceof RozoApiError && err.statusCode === 400)) {
        const safeMsg = sanitizeRozoSecrets(
          err?.message || 'Failed to query ROZO payment API during unmatched lookup.'
        );
        await updateWebhookEventState(claim.eventDoc._id, {
          processingStatus: 'FAILED',
          processingResult: 'FAILED',
          errorMessage: safeMsg,
        });
        console.error('[ROZO Webhook Lookup Failed]', { eventKey, error: safeMsg });
        return {
          httpStatus: err instanceof RozoApiError ? err.statusCode : 502,
          success: false,
          message: safeMsg,
        };
      }
    }
  }

  // Handle unmatched payment IDs cleanly without silently discarding the event
  if (!payment || !order) {
    await updateWebhookEventState(claim.eventDoc._id, {
      processingStatus: 'UNMATCHED',
      processingResult: 'UNMATCHED',
      errorMessage: 'Unmatched ROZO payment ID; awaiting payment attachment reconciliation.',
    });
    await logAudit({
      req: input.req,
      action: 'ROZO_WEBHOOK_UNMATCHED',
      resourceType: 'Payment',
      metadata: {
        eventKey,
        eventId,
        rozoPaymentId,
        eventType,
      },
    });
    return {
      httpStatus: 202,
      success: true,
      message: 'Webhook verified and queued for attachment reconciliation',
      data: {
        received: true,
        deduplicated: false,
        matched: false,
        processingStatus: 'UNMATCHED',
        rozoPaymentId,
        eventKey,
      },
    };
  }

  // 6. Independently verify against ROZO API & apply atomic lifecycle transitions
  try {
    const result = await verifyAndReconcileWithRozo({
      req: input.req,
      order,
      payment,
      expectedRozoPaymentId: rozoPaymentId,
      prefetchedRemote,
      actorType: 'WEBHOOK',
    });

    await updateWebhookEventState(claim.eventDoc._id, {
      processingStatus: 'PROCESSED',
      processingResult: 'PROCESSED',
      orderId: order._id,
      paymentId: payment._id,
      processedAt: new Date(),
      ...(wasRetry ? { reconciledAt: new Date(), reconciledBy: 'WEBHOOK_RETRY' } : {}),
      clearError: true,
    });

    return {
      httpStatus: 200,
      success: true,
      message: 'Webhook verified and processed successfully',
      data: {
        received: true,
        deduplicated: false,
        matched: true,
        retried: wasRetry,
        orderId: order._id,
        paymentStatus: result.transition?.payment?.status || payment.status,
        verificationReason: result.verificationReason || null,
      },
    };
  } catch (err: any) {
    const safeMsg = sanitizeRozoSecrets(err?.message || 'Webhook processing failed.');
    await updateWebhookEventState(claim.eventDoc._id, {
      processingStatus: 'FAILED',
      processingResult: 'FAILED',
      orderId: order._id,
      paymentId: payment._id,
      errorMessage: safeMsg,
    });

    console.error('[ROZO Webhook Verification/Processing Error]', {
      eventKey,
      orderId: order._id.toString(),
      rozoPaymentId,
      error: safeMsg,
    });

    if (err instanceof RozoVerificationError || err instanceof RozoApiError) {
      return {
        httpStatus: err.statusCode,
        success: false,
        message: safeMsg,
      };
    }

    return {
      httpStatus: 500,
      success: false,
      message: 'Internal error processing verified ROZO webhook; queued for retry.',
    };
  }
}

/**
 * Reconciles any previously stored UNMATCHED / FAILED / RECEIVED webhook events
 * as soon as a ROZO payment ID is attached to a MEDICARE order/payment.
 */
export async function reconcileUnmatchedWebhooksForPayment(params: {
  order: IOrder;
  payment: IPayment;
  rozoPaymentId: string;
  prefetchedRemote?: RozoRemotePayment | null;
  req?: Request;
  actorId?: string;
  actorEmail?: string;
}): Promise<{ reconciledCount: number; failedCount: number; eventKeys: string[] }> {
  const cleanRozoId = params.rozoPaymentId.trim();
  const pendingEvents = await PaymentWebhookEvent.find({
    provider: 'rozo',
    processingStatus: { $in: ['UNMATCHED', 'RECEIVED', 'FAILED'] },
    $or: [
      { rozoPaymentId: cleanRozoId },
      { orderId: params.order._id },
      { paymentId: params.payment._id },
    ],
  });

  if (!Array.isArray(pendingEvents) || pendingEvents.length === 0) {
    return { reconciledCount: 0, failedCount: 0, eventKeys: [] };
  }

  const ordered = [...pendingEvents].sort(
    (a, b) => new Date(a.receivedAt || 0).getTime() - new Date(b.receivedAt || 0).getTime()
  );

  let reconciledCount = 0;
  let failedCount = 0;
  const eventKeys: string[] = [];

  for (const evt of ordered) {
    try {
      const latestOrder = (await Order.findById(params.order._id)) || params.order;
      const latestPayment = (await Payment.findById(params.payment._id)) || params.payment;

      await verifyAndReconcileWithRozo({
        req: params.req,
        order: latestOrder,
        payment: latestPayment,
        expectedRozoPaymentId: cleanRozoId,
        prefetchedRemote: params.prefetchedRemote,
        actorType: 'WEBHOOK',
        actorId: params.actorId,
        actorEmail: params.actorEmail,
      });

      const now = new Date();
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: evt._id },
        {
          $set: {
            processingStatus: 'PROCESSED',
            processingResult: 'PROCESSED',
            orderId: params.order._id,
            paymentId: params.payment._id,
            processedAt: now,
            reconciledAt: now,
            reconciledBy: 'ATTACH',
            lastAttemptAt: now,
          },
          $unset: { errorMessage: '' },
          $inc: { attemptCount: 1 },
        }
      );

      reconciledCount += 1;
      eventKeys.push(evt.eventKey);
    } catch (err: any) {
      failedCount += 1;
      await PaymentWebhookEvent.findOneAndUpdate(
        { _id: evt._id },
        {
          $set: {
            processingStatus: 'FAILED',
            processingResult: 'FAILED',
            orderId: params.order._id,
            paymentId: params.payment._id,
            lastAttemptAt: new Date(),
            errorMessage: sanitizeRozoSecrets(err?.message || 'Reconciliation failed.'),
          },
          $inc: { attemptCount: 1 },
        }
      ).catch(() => {});
    }
  }

  if (reconciledCount > 0) {
    await logAudit({
      req: params.req,
      actorId: params.actorId,
      action: 'ROZO_UNMATCHED_WEBHOOKS_RECONCILED',
      resourceType: 'Payment',
      resourceId: params.payment._id.toString(),
      metadata: {
        orderId: params.order._id.toString(),
        rozoPaymentId: cleanRozoId,
        reconciledCount,
        eventKeys,
      },
    });
  }

  return { reconciledCount, failedCount, eventKeys };
}

