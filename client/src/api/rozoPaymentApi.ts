import { api } from './client';
import { Order, RozoPaymentRecord } from '../types';

export interface RozoPublicConfigResponse {
  appId: string;
  isSandbox: boolean;
  configured: boolean;
  liveReady: boolean;
  merchantWallet?: string;
  settlementRoute: {
    chainId: number;
    chainName: string;
    chainType: 'evm' | 'solana' | 'stellar';
    tokenAddress: string;
    symbol: string;
    decimals: number;
  };
  allowedSettlementRoutes: Array<{
    chainId: number;
    chainName: string;
    chainType: 'evm' | 'solana' | 'stellar';
    tokenAddress: string;
    symbol: string;
    decimals: number;
  }>;
  allowedPayinChainIds: number[] | null;
}

export interface RozoClientInitPayload {
  appId: string;
  rozoPaymentId: string | null;
  payinDepositAddress: string | null;
  initializationMode: 'rozo_api' | 'sdk_client_init';
  attemptNumber: number;
  toChain: number;
  blockchainNetwork: string;
  toToken: string;
  tokenSymbol: string;
  toAddress: string;
  toUnits: string;
  originalAmountInr: number;
  exchangeRateInrPerUsd: number;
  rateSource: string;
  quoteExpiresAt: string;
  externalId: string;
  orderId: string;
}

export interface CreateRozoOrderRequest {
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
  prescriptionId?: string;
  notes?: string;
  items: Array<{
    medicineId: string;
    quantity: number;
  }>;
  idempotencyKey?: string;
  settlementChainId?: number;
  settlementTokenAddress?: string;
}

export interface CreateRozoOrderResponse {
  order: Order;
  payment: RozoPaymentRecord;
  rozo: RozoClientInitPayload;
  idempotentReplay?: boolean;
}

export interface AttachRozoPaymentResponse {
  order: Order;
  payment: RozoPaymentRecord;
  rozoStatus: string;
  verificationReason?: string | null;
  fulfillmentTriggered: boolean;
  reconciledWebhookEvents?: number;
}

export interface RozoOrderStatusResponse {
  orderId: string;
  orderNumber: string;
  orderStatus: Order['status'];
  paymentStatus: RozoPaymentRecord['status'];
  isPaid: boolean;
  verifiedAt?: string | null;
  fulfillment?: Order['fulfillment'] | null;
  canRetryPayment?: boolean;
  payment: RozoPaymentRecord | null;
}

export const rozoPaymentApi = {
  getConfig: () => api.get<RozoPublicConfigResponse>('/payments/rozo/config'),

  createOrder: (payload: CreateRozoOrderRequest) =>
    api.post<CreateRozoOrderResponse>('/payments/rozo/create-order', payload),

  attachPayment: (payload: {
    orderId: string;
    rozoPaymentId: string;
    paymentTxHash?: string;
    payerWalletAddress?: string;
  }) => api.post<AttachRozoPaymentResponse>('/payments/rozo/attach', payload),

  getOrderStatus: (orderId: string, refresh = true) =>
    api.get<RozoOrderStatusResponse>(`/payments/rozo/status/${orderId}`, {
      refresh: refresh ? 'true' : 'false',
    }),

  retryOrderPayment: (
    orderId: string,
    payload: { settlementChainId?: number; settlementTokenAddress?: string } = {}
  ) => api.post<CreateRozoOrderResponse>(`/payments/rozo/retry/${orderId}`, payload),

  getHistory: (params?: { status?: string; orderId?: string; page?: number; limit?: number }) =>
    api.get<{ payments: RozoPaymentRecord[]; pagination: any }>('/payments/rozo/history', params),

  adminGetPayments: (params?: {
    status?: string;
    search?: string;
    orderId?: string;
    dateFrom?: string;
    dateTo?: string;
    network?: string;
    page?: number;
    limit?: number;
  }) =>
    api.get<{
      payments: any[];
      summary: {
        totalRecords: number;
        paidCount: number;
        paidInr: number;
        paidUsdc: number;
        pendingCount: number;
        processingCount: number;
        failedCount: number;
        expiredCount: number;
        refundedCount: number;
      };
      pagination: { page: number; limit: number; total: number; totalPages: number };
    }>('/admin/payments', params),

  adminGetPaymentDetail: (paymentId: string) =>
    api.get<{
      payment: any;
      attemptHistory: any[];
      webhookEvents: any[];
      auditLogs: any[];
    }>(`/admin/payments/${paymentId}`),

  adminReconcilePayment: (paymentId: string) =>
    api.post<{
      payment: any;
      remoteStatus: string | null;
      verificationReason: string | null;
    }>(`/admin/payments/${paymentId}/reconcile`, {}),

  adminExportPaymentsCsv: async (params?: {
    status?: string;
    search?: string;
    orderId?: string;
    dateFrom?: string;
    dateTo?: string;
    network?: string;
  }) => {
    const baseUrl = ((import.meta as any).env?.VITE_API_URL as string) || '/api';
    const qs = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== '') {
          qs.append(k, String(v));
        }
      });
    }
    const token =
      typeof localStorage !== 'undefined' ? localStorage.getItem('medicare_token') : null;
    const res = await fetch(
      `${baseUrl}/admin/payments/export${qs.toString() ? `?${qs.toString()}` : ''}`,
      {
        method: 'GET',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const errBody = await res.json().catch(() => null);
      throw new Error(errBody?.message || `Export failed with status ${res.status}`);
    }
    return res.text();
  },
};

