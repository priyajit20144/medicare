import mongoose, { Document, Schema } from 'mongoose';

export type RozoPaymentStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'PAID'
  | 'FAILED'
  | 'EXPIRED'
  | 'REFUNDED';

export type PaymentProvider = 'rozo' | 'cod' | 'mock' | 'sandbox';

export interface IPaymentMedicineItem {
  medicineId: mongoose.Types.ObjectId;
  name: string;
  sku: string;
  quantity: number;
  unitPriceInr: number;
  discountPriceInr?: number;
  lineTotalInr: number;
  requiresPrescription: boolean;
}

export interface IPaymentStatusHistoryEntry {
  fromStatus?: RozoPaymentStatus;
  toStatus: RozoPaymentStatus;
  reason: string;
  actorType: 'SYSTEM' | 'USER' | 'WEBHOOK' | 'ADMIN';
  actorId?: string;
  rozoEventId?: string;
  txHash?: string;
  metadata?: Record<string, any>;
  timestamp: Date;
}

export interface IPayment extends Document {
  _id: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  orderNumber?: string;
  userId: mongoose.Types.ObjectId;
  attemptNumber: number;
  previousPaymentId?: mongoose.Types.ObjectId;
  provider: PaymentProvider;

  // Snapshot of purchased medicine items
  medicines: IPaymentMedicineItem[];

  // Financial & FX Quote Data
  originalAmountInr: number;
  subtotalInr?: number;
  discountInr?: number;
  taxInr?: number;
  deliveryFeeInr?: number;
  quotedUsdcAmount: string;
  quotedUsdcNumeric: number;
  paidUsdcAmount?: string;
  exchangeRateInrPerUsd: number;
  rateSource: string;
  quoteExpiresAt: Date;

  // ROZO & Blockchain Settlement Data
  rozoAppId: string;
  rozoPaymentId?: string;
  payinDepositAddress?: string;
  paymentTxHash?: string;
  settlementTxHash?: string;
  blockchainNetwork: string;
  chainId: number;
  tokenSymbol: string;
  tokenContractAddress: string;
  tokenDecimals: number;
  receivingWalletAddress: string;

  // Source (payer) telemetry when cross-chain
  sourceChainId?: number;
  sourceBlockchainNetwork?: string;
  sourceTokenSymbol?: string;
  sourceTokenAddress?: string;
  sourceAmount?: string;
  payerWalletAddress?: string;

  // Lifecycle Status & Timestamps
  status: RozoPaymentStatus;
  paymentCreatedAt: Date;
  verifiedAt?: Date;
  paidAt?: Date;
  failedAt?: Date;
  expiredAt?: Date;
  refundedAt?: Date;
  failureReason?: string;

  // Audit & Transition History
  statusHistory: IPaymentStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

export const ROZO_PAYMENT_ALLOWED_TRANSITIONS: Record<RozoPaymentStatus, RozoPaymentStatus[]> = {
  PENDING: ['PROCESSING', 'PAID', 'FAILED', 'EXPIRED'],
  PROCESSING: ['PAID', 'FAILED', 'EXPIRED'],
  PAID: ['REFUNDED'],
  FAILED: [],
  EXPIRED: [],
  REFUNDED: [],
};

export function canTransitionPaymentStatus(
  from: RozoPaymentStatus,
  to: RozoPaymentStatus
): boolean {
  if (from === to) return false;
  return ROZO_PAYMENT_ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

const PaymentMedicineItemSchema = new Schema<IPaymentMedicineItem>(
  {
    medicineId: { type: Schema.Types.ObjectId, ref: 'Medicine', required: true },
    name: { type: String, required: true, trim: true },
    sku: { type: String, required: true, trim: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPriceInr: { type: Number, required: true, min: 0 },
    discountPriceInr: { type: Number, min: 0 },
    lineTotalInr: { type: Number, required: true, min: 0 },
    requiresPrescription: { type: Boolean, default: false },
  },
  { _id: false }
);

const PaymentStatusHistorySchema = new Schema<IPaymentStatusHistoryEntry>(
  {
    fromStatus: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED'],
    },
    toStatus: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED'],
      required: true,
    },
    reason: { type: String, required: true, trim: true },
    actorType: {
      type: String,
      enum: ['SYSTEM', 'USER', 'WEBHOOK', 'ADMIN'],
      required: true,
      default: 'SYSTEM',
    },
    actorId: { type: String },
    rozoEventId: { type: String },
    txHash: { type: String },
    metadata: { type: Schema.Types.Mixed },
    timestamp: { type: Date, required: true, default: Date.now },
  },
  { _id: false }
);

const PaymentSchema = new Schema<IPayment>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: String, trim: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    attemptNumber: { type: Number, required: true, min: 1, default: 1 },
    previousPaymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    provider: {
      type: String,
      enum: ['rozo', 'cod', 'mock', 'sandbox'],
      required: true,
      default: 'rozo',
    },

    medicines: {
      type: [PaymentMedicineItemSchema],
      default: [],
    },

    originalAmountInr: { type: Number, required: true, min: 0 },
    subtotalInr: { type: Number, min: 0 },
    discountInr: { type: Number, min: 0 },
    taxInr: { type: Number, min: 0 },
    deliveryFeeInr: { type: Number, min: 0 },

    quotedUsdcAmount: { type: String, required: true, trim: true },
    quotedUsdcNumeric: { type: Number, required: true, min: 0 },
    paidUsdcAmount: { type: String, trim: true },
    exchangeRateInrPerUsd: { type: Number, required: true, min: 0.000001 },
    rateSource: { type: String, required: true, default: 'fallback_env' },
    quoteExpiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 15 * 60 * 1000),
    },

    rozoAppId: { type: String, required: true, default: 'rozoSandbox', trim: true },
    rozoPaymentId: { type: String, trim: true },
    payinDepositAddress: { type: String, trim: true },
    paymentTxHash: { type: String, trim: true },
    settlementTxHash: { type: String, trim: true },

    blockchainNetwork: { type: String, required: true, default: 'Base', trim: true },
    chainId: { type: Number, required: true, default: 8453 },
    tokenSymbol: { type: String, required: true, default: 'USDC', trim: true },
    tokenContractAddress: {
      type: String,
      required: true,
      default: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      trim: true,
    },
    tokenDecimals: { type: Number, required: true, default: 6, min: 0, max: 18 },
    receivingWalletAddress: { type: String, required: true, trim: true },

    sourceChainId: { type: Number },
    sourceBlockchainNetwork: { type: String, trim: true },
    sourceTokenSymbol: { type: String, trim: true },
    sourceTokenAddress: { type: String, trim: true },
    sourceAmount: { type: String, trim: true },
    payerWalletAddress: { type: String, trim: true },

    status: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED'],
      required: true,
      default: 'PENDING',
    },
    paymentCreatedAt: { type: Date, required: true, default: Date.now },
    verifiedAt: { type: Date },
    paidAt: { type: Date },
    failedAt: { type: Date },
    expiredAt: { type: Date },
    refundedAt: { type: Date },
    failureReason: { type: String, trim: true },

    statusHistory: {
      type: [PaymentStatusHistorySchema],
      default: [],
    },
  },
  { timestamps: true }
);

// Prevent duplicate active or completed payments for the same order while keeping failed/expired retry history
PaymentSchema.index(
  { orderId: 1 },
  {
    name: 'uniq_active_or_paid_payment_per_order',
    unique: true,
    partialFilterExpression: {
      status: { $in: ['PENDING', 'PROCESSING', 'PAID'] },
    },
  }
);

// Prevent sequential collision across payment attempts on the same order
PaymentSchema.index({ orderId: 1, attemptNumber: 1 }, { unique: true });

// Lookup & enforce uniqueness for ROZO external payment IDs when assigned
PaymentSchema.index(
  { rozoPaymentId: 1 },
  {
    name: 'uniq_rozo_payment_id',
    unique: true,
    partialFilterExpression: {
      rozoPaymentId: { $type: 'string' },
    },
  }
);

// Efficient lookups by customer history, expiry cleanup, and on-chain hashes
PaymentSchema.index({ userId: 1, paymentCreatedAt: -1 });
PaymentSchema.index({ orderId: 1, paymentCreatedAt: -1 });
PaymentSchema.index({ status: 1, quoteExpiresAt: 1 });
PaymentSchema.index({ paymentTxHash: 1 }, { sparse: true });
PaymentSchema.index({ settlementTxHash: 1 }, { sparse: true });

export const Payment = mongoose.model<IPayment>('Payment', PaymentSchema);

export type RozoWebhookProcessingStatus =
  | 'RECEIVED'
  | 'PROCESSING'
  | 'PROCESSED'
  | 'UNMATCHED'
  | 'FAILED';

export interface IPaymentWebhookEvent extends Document {
  _id: mongoose.Types.ObjectId;
  provider: 'rozo';
  eventKey: string;
  eventId?: string;
  eventType: string;
  rozoAppId?: string;
  rozoPaymentId?: string;
  orderId?: mongoose.Types.ObjectId;
  paymentId?: mongoose.Types.ObjectId;
  payloadHash: string;
  signatureVerified: boolean;
  processingStatus: RozoWebhookProcessingStatus;
  processingResult:
    | 'RECEIVED'
    | 'PROCESSING'
    | 'PROCESSED'
    | 'UNMATCHED'
    | 'DUPLICATE_IGNORED'
    | 'FAILED';
  attemptCount: number;
  deliveryCount: number;
  lastAttemptAt?: Date;
  errorMessage?: string;
  rawSummary?: Record<string, any>;
  rawPayload?: Record<string, any>;
  receivedAt: Date;
  processedAt?: Date;
  reconciledAt?: Date;
  reconciledBy?: 'WEBHOOK' | 'WEBHOOK_RETRY' | 'ATTACH' | 'ADMIN' | 'POLL';
}

const PaymentWebhookEventSchema = new Schema<IPaymentWebhookEvent>(
  {
    provider: { type: String, enum: ['rozo'], required: true, default: 'rozo' },
    eventKey: { type: String, required: true, trim: true },
    eventId: { type: String, trim: true },
    eventType: { type: String, required: true, trim: true },
    rozoAppId: { type: String, trim: true },
    rozoPaymentId: { type: String, trim: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    payloadHash: { type: String, required: true },
    signatureVerified: { type: Boolean, required: true, default: false },
    processingStatus: {
      type: String,
      enum: ['RECEIVED', 'PROCESSING', 'PROCESSED', 'UNMATCHED', 'FAILED'],
      required: true,
      default: 'RECEIVED',
    },
    processingResult: {
      type: String,
      enum: ['RECEIVED', 'PROCESSING', 'PROCESSED', 'UNMATCHED', 'DUPLICATE_IGNORED', 'FAILED'],
      required: true,
      default: 'RECEIVED',
    },
    attemptCount: { type: Number, required: true, default: 1, min: 1 },
    deliveryCount: { type: Number, required: true, default: 1, min: 1 },
    lastAttemptAt: { type: Date },
    errorMessage: { type: String },
    rawSummary: { type: Schema.Types.Mixed },
    rawPayload: { type: Schema.Types.Mixed },
    receivedAt: { type: Date, required: true, default: Date.now },
    processedAt: { type: Date },
    reconciledAt: { type: Date },
    reconciledBy: {
      type: String,
      enum: ['WEBHOOK', 'WEBHOOK_RETRY', 'ATTACH', 'ADMIN', 'POLL'],
    },
  },
  { timestamps: false }
);

// Strict webhook event deduplication / claim key
PaymentWebhookEventSchema.index({ provider: 1, eventKey: 1 }, { unique: true });
PaymentWebhookEventSchema.index({ rozoPaymentId: 1, processingStatus: 1, receivedAt: 1 });
PaymentWebhookEventSchema.index({ processingStatus: 1, lastAttemptAt: 1 });
PaymentWebhookEventSchema.index({ orderId: 1, receivedAt: -1 }, { sparse: true });

export const PaymentWebhookEvent = mongoose.model<IPaymentWebhookEvent>(
  'PaymentWebhookEvent',
  PaymentWebhookEventSchema
);

