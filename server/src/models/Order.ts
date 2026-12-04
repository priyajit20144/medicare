import mongoose, { Document, Schema } from 'mongoose';

export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'PAID'
  | 'PROCESSING'
  | 'PHARMACY_REVIEW'
  | 'READY_TO_SHIP'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'REFUNDED';

export type OrderPaymentStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'PAID'
  | 'COMPLETED'
  | 'FAILED'
  | 'EXPIRED'
  | 'REFUNDED';

export interface IOrderItem {
  medicineId: mongoose.Types.ObjectId;
  name: string;
  sku: string;
  image?: string;
  quantity: number;
  price: number;
  discountPrice?: number;
  requiresPrescription: boolean;
}

export interface IOrderPaymentHistoryEntry {
  paymentId: mongoose.Types.ObjectId;
  provider: string;
  rozoPaymentId?: string;
  status: string;
  amountInr: number;
  quotedUsdcAmount?: string;
  paymentTxHash?: string;
  settlementTxHash?: string;
  recordedAt: Date;
  note?: string;
}

export interface IOrder extends Document {
  _id: mongoose.Types.ObjectId;
  orderNumber: string;
  userId: mongoose.Types.ObjectId;
  items: IOrderItem[];
  subtotal: number;
  discount: number;
  tax: number;
  deliveryFee: number;
  total: number;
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
  payment: {
    paymentId?: mongoose.Types.ObjectId;
    provider: string; // 'mock', 'sandbox', 'cod', 'rozo'
    status: OrderPaymentStatus;
    transactionId?: string;
    rozoPaymentId?: string;
    paymentTxHash?: string;
    settlementTxHash?: string;
    blockchainNetwork?: string;
    chainId?: number;
    tokenSymbol?: string;
    tokenContractAddress?: string;
    receivingWalletAddress?: string;
    quotedUsdcAmount?: string;
    exchangeRateInrPerUsd?: number;
    paidAt?: Date;
    verifiedAt?: Date;
  };
  paymentHistory: IOrderPaymentHistoryEntry[];
  fulfillment?: {
    triggered: boolean;
    triggeredAt?: Date;
    fulfillmentStatus: 'AWAITING_PAYMENT' | 'QUEUED' | 'PHARMACY_REVIEW' | 'DISPATCHED';
    fulfillmentReference?: string;
    restockedOnRefundAt?: Date;
  };
  status: OrderStatus;
  prescriptionId?: mongoose.Types.ObjectId;
  prescriptionStatus?: 'NOT_REQUIRED' | 'ATTACHED' | 'VERIFIED' | 'REJECTED';
  trackingNumber?: string;
  notes?: string;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const OrderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    items: [
      {
        medicineId: { type: Schema.Types.ObjectId, ref: 'Medicine', required: true },
        name: { type: String, required: true },
        sku: { type: String, required: true },
        image: { type: String },
        quantity: { type: Number, required: true, min: 1 },
        price: { type: Number, required: true },
        discountPrice: { type: Number },
        requiresPrescription: { type: Boolean, default: false },
      },
    ],
    subtotal: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    tax: { type: Number, default: 0 },
    deliveryFee: { type: Number, default: 0 },
    total: { type: Number, required: true },
    shippingAddress: {
      fullName: { type: String, required: true },
      phone: { type: String, required: true },
      addressLine1: { type: String, required: true },
      addressLine2: { type: String },
      city: { type: String, required: true },
      state: { type: String, required: true },
      postalCode: { type: String, required: true },
      country: { type: String, default: 'India' },
    },
    payment: {
      paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
      provider: { type: String, default: 'mock' },
      status: {
        type: String,
        enum: ['PENDING', 'PROCESSING', 'PAID', 'COMPLETED', 'FAILED', 'EXPIRED', 'REFUNDED'],
        default: 'PENDING',
      },
      transactionId: { type: String },
      rozoPaymentId: { type: String },
      paymentTxHash: { type: String },
      settlementTxHash: { type: String },
      blockchainNetwork: { type: String },
      chainId: { type: Number },
      tokenSymbol: { type: String },
      tokenContractAddress: { type: String },
      receivingWalletAddress: { type: String },
      quotedUsdcAmount: { type: String },
      exchangeRateInrPerUsd: { type: Number },
      paidAt: { type: Date },
      verifiedAt: { type: Date },
    },
    paymentHistory: [
      {
        paymentId: { type: Schema.Types.ObjectId, ref: 'Payment', required: true },
        provider: { type: String, required: true },
        rozoPaymentId: { type: String },
        status: { type: String, required: true },
        amountInr: { type: Number, required: true },
        quotedUsdcAmount: { type: String },
        paymentTxHash: { type: String },
        settlementTxHash: { type: String },
        recordedAt: { type: Date, default: Date.now },
        note: { type: String },
      },
    ],
    fulfillment: {
      triggered: { type: Boolean, default: false },
      triggeredAt: { type: Date },
      fulfillmentStatus: {
        type: String,
        enum: ['AWAITING_PAYMENT', 'QUEUED', 'PHARMACY_REVIEW', 'DISPATCHED'],
        default: 'AWAITING_PAYMENT',
      },
      fulfillmentReference: { type: String },
      restockedOnRefundAt: { type: Date },
    },
    status: {
      type: String,
      enum: [
        'PENDING_PAYMENT',
        'PAID',
        'PROCESSING',
        'PHARMACY_REVIEW',
        'READY_TO_SHIP',
        'SHIPPED',
        'DELIVERED',
        'CANCELLED',
        'REFUNDED',
      ],
      default: 'PENDING_PAYMENT',
      index: true,
    },
    prescriptionId: { type: Schema.Types.ObjectId, ref: 'Prescription' },
    prescriptionStatus: {
      type: String,
      enum: ['NOT_REQUIRED', 'ATTACHED', 'VERIFIED', 'REJECTED'],
      default: 'NOT_REQUIRED',
    },
    trackingNumber: { type: String },
    notes: { type: String },
    idempotencyKey: { type: String, trim: true },
  },
  { timestamps: true }
);

OrderSchema.index({ userId: 1, createdAt: -1 });
OrderSchema.index(
  { userId: 1, idempotencyKey: 1 },
  {
    name: 'uniq_user_order_idempotency_key',
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);
OrderSchema.index({ 'payment.paymentId': 1 }, { sparse: true });
OrderSchema.index({ 'payment.rozoPaymentId': 1 }, { sparse: true });

export const Order = mongoose.model<IOrder>('Order', OrderSchema);
