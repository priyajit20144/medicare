import React from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Package,
  MapPin,
  CreditCard,
  Truck,
  CheckCircle2,
  Clock,
  ArrowLeft,
  AlertTriangle,
  XCircle,
  ExternalLink,
  ShieldCheck,
  Coins,
} from 'lucide-react';
import { api } from '../../api/client';
import { rozoPaymentApi } from '../../api/rozoPaymentApi';
import { getBlockExplorerTxUrl, getChainDisplayName } from '../../config/rozo';
import { Order } from '../../types';
import { StatusBadge } from '../../components/common/StatusBadge';
import { LoadingState } from '../../components/common/LoadingState';
import { RozoCheckout } from '../../components/payments/RozoCheckout.jsx';
import { useCartStore } from '../../store/cartStore';
import { formatINR } from '../../utils/currency';

export const UserOrderDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const showSuccessBanner = searchParams.get('success') === 'true';
  const queryClient = useQueryClient();
  const { clearCart } = useCartStore();

  const { data: order, isLoading } = useQuery({
    queryKey: ['orderDetail', id],
    queryFn: () => api.get<Order>(`/orders/${id}`),
    enabled: !!id,
  });

  const { data: rozoStatusData } = useQuery({
    queryKey: ['rozoOrderStatus', id],
    queryFn: () => rozoPaymentApi.getOrderStatus(id!, true),
    enabled: Boolean(id && order?.payment?.provider === 'rozo'),
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.patch(`/orders/${id}/cancel`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['orderDetail', id] });
      queryClient.invalidateQueries({ queryKey: ['myOrders'] });
      queryClient.invalidateQueries({ queryKey: ['userDashboardSummary'] });
    },
  });

  if (isLoading) {
    return <LoadingState message="Loading order details..." minHeight="min-h-[50vh]" />;
  }

  if (!order) {
    return (
      <div className="p-8 text-center">
        <h2 className="text-lg font-bold text-slate-800">Order Not Found</h2>
        <Link to="/user/orders" className="text-xs text-emerald-600 font-semibold mt-2 inline-block">
          ← Return to Orders
        </Link>
      </div>
    );
  }

  const steps = [
    { title: 'Order Placed', status: 'PAID' },
    { title: 'Pharmacy Review', status: 'PHARMACY_REVIEW' },
    { title: 'Processing & Packed', status: 'PROCESSING' },
    { title: 'Dispatched / In Transit', status: 'SHIPPED' },
    { title: 'Delivered', status: 'DELIVERED' },
  ];

  const getStepIndex = (currentStatus: string) => {
    switch (currentStatus) {
      case 'PENDING_PAYMENT':
        return 0;
      case 'PAID':
        return 1;
      case 'PHARMACY_REVIEW':
        return 1;
      case 'PROCESSING':
      case 'READY_TO_SHIP':
        return 2;
      case 'SHIPPED':
        return 3;
      case 'DELIVERED':
        return 4;
      default:
        return 0;
    }
  };

  const currentStep = getStepIndex(order.status);
  const isCancelled = ['CANCELLED', 'REFUNDED'].includes(order.status);
  const isRozoOrder = order.payment?.provider === 'rozo';
  const rozoRecord = rozoStatusData?.payment || order.latestPayment || null;
  const rozoAttempts = order.paymentAttempts || (rozoRecord ? [rozoRecord] : []);
  const rozoChainId = rozoRecord?.chainId || order.payment?.chainId || 8453;
  const rozoSourceChainId = rozoRecord?.sourceChainId || rozoChainId;
  const payinTx = rozoRecord?.paymentTxHash || order.payment?.paymentTxHash;
  const payoutTx = rozoRecord?.settlementTxHash || order.payment?.settlementTxHash;
  const backendAllowsRetry = Boolean(
    rozoStatusData ? rozoStatusData.canRetryPayment : order.canRetryPayment
  );
  const effectivePaymentStatus =
    rozoStatusData?.paymentStatus || rozoRecord?.status || order.payment?.status;
  const effectivePaymentDate =
    rozoRecord?.paidAt ||
    rozoRecord?.verifiedAt ||
    order.payment?.paidAt ||
    rozoRecord?.paymentCreatedAt ||
    order.createdAt;

  return (
    <div className="space-y-6">
      {showSuccessBanner && (
        <div className="rounded-3xl bg-emerald-50 border border-emerald-200 p-4 sm:p-5 flex items-start gap-3 shadow-xs">
          <CheckCircle2 className="w-6 h-6 text-emerald-600 flex-shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <h2 className="text-sm font-black text-emerald-950">
              Order Confirmed — Thank You for Choosing MEDICARE
            </h2>
            <p className="text-xs text-emerald-800">
              Your order <strong>#{order.orderNumber}</strong> has been confirmed and queued for pharmacy fulfillment.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <Link to="/user/orders" className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 transition">
            <ArrowLeft className="w-4 h-4 text-slate-600" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Order #{order.orderNumber}
            </h1>
            <p className="text-xs text-slate-500">
              Placed on {new Date(order.createdAt).toLocaleString()}
            </p>
          </div>
        </div>

        <StatusBadge status={order.status} />
      </div>

      {/* Visual Tracking Stepper */}
      {!isCancelled ? (
        <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Fulfillment Journey
            </h3>
            <span className="text-xs text-slate-500 font-medium">
              Tracking: <strong>{order.trackingNumber || 'Pending'}</strong>
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2">
            {steps.map((st, i) => {
              const isPast = i <= currentStep;
              return (
                <div key={i} className="flex flex-col items-center text-center space-y-1.5 p-2">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition ${
                      isPast
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {isPast ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
                  </div>
                  <span
                    className={`text-[11px] font-semibold ${
                      isPast ? 'text-slate-800' : 'text-slate-400'
                    }`}
                  >
                    {st.title}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-rose-800 text-xs flex items-center gap-2">
          <XCircle className="w-5 h-5 flex-shrink-0 text-rose-600" />
          <span>This order was cancelled. Restocked to pharmacy inventory.</span>
        </div>
      )}

      {/* Grid: Order Items & Delivery Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Complete Medicine Details & Payment Attempts */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
            <h2 className="text-sm font-bold text-slate-900 pb-3 border-b border-slate-100">
              Ordered Medications ({order.items?.length || 0})
            </h2>

            <div className="space-y-3 divide-y divide-slate-100">
              {order.items?.map((item, idx) => {
                const effectivePrice =
                  item.discountPrice && item.discountPrice > 0 ? item.discountPrice : item.price;
                return (
                  <div
                    key={idx}
                    className="pt-3 first:pt-0 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-11 h-11 rounded-xl bg-slate-50 border border-slate-200 overflow-hidden flex-shrink-0 flex items-center justify-center">
                        {item.image ? (
                          <img
                            src={item.image}
                            alt={item.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Package className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h4 className="font-bold text-slate-800 truncate">{item.name}</h4>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              item.requiresPrescription
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {item.requiresPrescription ? 'Rx Required' : 'OTC'}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-400 block truncate">
                          SKU: {item.sku} • Unit: {formatINR(effectivePrice)} × {item.quantity}
                        </span>
                      </div>
                    </div>
                    <span className="font-bold text-slate-900 flex-shrink-0">
                      {formatINR(effectivePrice * item.quantity)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {isRozoOrder && rozoAttempts.length > 0 && (
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Coins className="w-4 h-4 text-emerald-600" /> ROZO Payment Attempt Records
                </h2>
                <span className="text-[11px] font-bold text-slate-500">
                  {rozoAttempts.length} attempt(s)
                </span>
              </div>
              <div className="space-y-2.5">
                {rozoAttempts.map((att) => (
                  <div
                    key={att._id}
                    className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900">
                        Attempt #{att.attemptNumber} • {att.quotedUsdcAmount} {att.tokenSymbol} ({formatINR(att.originalAmountInr)})
                      </span>
                      <StatusBadge status={att.status} size="sm" />
                    </div>
                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                      <span>Network: {att.blockchainNetwork} ({att.chainId})</span>
                      <span>Rate: ₹{att.exchangeRateInrPerUsd}/USD</span>
                      <span>
                        Date: {new Date(att.paidAt || att.verifiedAt || att.paymentCreatedAt || att.createdAt || order.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {att.failureReason && (
                      <p className="text-[11px] text-rose-700 font-medium">{att.failureReason}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Delivery Address & Invoicing */}
        <div className="space-y-6">
          <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4 text-xs">
            <h3 className="font-bold text-slate-900 flex items-center gap-1.5 pb-2 border-b border-slate-100">
              <MapPin className="w-4 h-4 text-emerald-600" /> Delivery Address
            </h3>
            <div className="space-y-1 text-slate-600">
              <p className="font-bold text-slate-900">{order.shippingAddress.fullName}</p>
              <p>{order.shippingAddress.addressLine1}</p>
              {order.shippingAddress.addressLine2 && <p>{order.shippingAddress.addressLine2}</p>}
              <p>
                {order.shippingAddress.city}, {order.shippingAddress.state} {order.shippingAddress.postalCode}
              </p>
              <p className="text-[11px] text-slate-400 pt-1">Phone: {order.shippingAddress.phone}</p>
            </div>
          </div>

          <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-3 text-xs">
            <h3 className="font-bold text-slate-900 pb-2 border-b border-slate-100">
              Financial Invoice Summary
            </h3>
            <div className="flex justify-between text-slate-500">
              <span>Subtotal</span>
              <span>{formatINR(order.subtotal)}</span>
            </div>
            {order.discount > 0 && (
              <div className="flex justify-between text-emerald-600 font-semibold">
                <span>Discount</span>
                <span>-{formatINR(order.discount)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-500">
              <span>Delivery Fee</span>
              <span>{order.deliveryFee === 0 ? 'FREE' : formatINR(order.deliveryFee)}</span>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Tax</span>
              <span>{formatINR(order.tax)}</span>
            </div>
            <div className="pt-2 border-t border-slate-200 flex justify-between font-black text-slate-900 text-sm">
              <span>{order.status === 'PENDING_PAYMENT' ? 'Total Due' : 'Total Paid'}</span>
              <span>{formatINR(order.total)}</span>
            </div>

            {isRozoOrder ? (
              <div className="pt-3 mt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 inline-flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5 text-emerald-600" /> Method: ROZO Pay
                  </span>
                  <StatusBadge status={effectivePaymentStatus} size="sm" />
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Order Confirmation</span>
                  <StatusBadge status={order.status} size="sm" />
                </div>
                {(rozoRecord?.quotedUsdcAmount || order.payment?.quotedUsdcAmount) && (
                  <div className="flex justify-between text-slate-600">
                    <span>USDC Amount</span>
                    <span className="font-bold text-emerald-700">
                      {rozoRecord?.paidUsdcAmount || rozoRecord?.quotedUsdcAmount || order.payment?.quotedUsdcAmount}{' '}
                      {rozoRecord?.tokenSymbol || order.payment?.tokenSymbol || 'USDC'}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-slate-600">
                  <span>Blockchain Network</span>
                  <span className="font-semibold">
                    {rozoRecord?.blockchainNetwork || order.payment?.blockchainNetwork || getChainDisplayName(rozoChainId)} ({rozoChainId})
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Payment Date</span>
                  <span className="font-semibold">
                    {new Date(effectivePaymentDate).toLocaleString()}
                  </span>
                </div>
                {(rozoRecord?.rozoPaymentId || order.payment?.rozoPaymentId) && (
                  <div className="flex justify-between text-slate-600 gap-2">
                    <span>ROZO ID</span>
                    <span className="font-mono text-[11px] truncate max-w-[160px]">
                      {rozoRecord?.rozoPaymentId || order.payment?.rozoPaymentId}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center text-slate-600 gap-2">
                  <span>Source TX Hash</span>
                  {payinTx ? (
                    <a
                      href={getBlockExplorerTxUrl(rozoSourceChainId, payinTx) || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-emerald-700 hover:underline inline-flex items-center gap-1 truncate max-w-[170px]"
                    >
                      {payinTx.slice(0, 10)}...{payinTx.slice(-6)}
                      <ExternalLink className="w-3 h-3 flex-shrink-0" />
                    </a>
                  ) : (
                    <span className="text-slate-400">Not recorded</span>
                  )}
                </div>
                <div className="flex justify-between items-center text-slate-600 gap-2">
                  <span>Settlement TX Hash</span>
                  {payoutTx ? (
                    <a
                      href={getBlockExplorerTxUrl(rozoChainId, payoutTx) || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[11px] text-emerald-700 font-bold hover:underline inline-flex items-center gap-1 truncate max-w-[170px]"
                    >
                      {payoutTx.slice(0, 10)}...{payoutTx.slice(-6)}
                      <ExternalLink className="w-3 h-3 flex-shrink-0" />
                    </a>
                  ) : (
                    <span className="text-slate-400">Pending settlement</span>
                  )}
                </div>
                {(rozoRecord?.verifiedAt || order.payment?.verifiedAt) && (
                  <div className="flex items-center gap-1 text-[11px] text-emerald-700 font-semibold pt-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      Verified{' '}
                      {new Date(
                        (rozoRecord?.verifiedAt || order.payment?.verifiedAt) as string
                      ).toLocaleString()}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="pt-3 mt-2 border-t border-slate-100 space-y-2 text-slate-600">
                <div className="flex justify-between items-center">
                  <span className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-slate-500" /> Method: {(order.payment?.provider || 'COD').toUpperCase()}
                  </span>
                  <StatusBadge status={order.payment?.status || 'PENDING'} size="sm" />
                </div>
                <div className="flex justify-between">
                  <span>Order Confirmation</span>
                  <StatusBadge status={order.status} size="sm" />
                </div>
              </div>
            )}

            {/* Cancel Button if eligible */}
            {['PENDING_PAYMENT', 'PAID', 'PROCESSING', 'PHARMACY_REVIEW'].includes(order.status) && (
              <div className="space-y-2 mt-4">
                {cancelMutation.isError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-[11px] rounded-xl">
                    {(cancelMutation.error as any)?.message || 'Failed to cancel order.'}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => cancelMutation.mutate()}
                  disabled={cancelMutation.isPending}
                  className="w-full py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-xl transition disabled:opacity-50"
                >
                  {cancelMutation.isPending ? 'Cancelling...' : 'Cancel Order'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {isRozoOrder && order.status === 'PENDING_PAYMENT' && rozoRecord && (
        <div className="pt-2">
          <RozoCheckout
            existingOrder={order}
            existingPayment={rozoRecord}
            canRetryFromBackend={backendAllowsRetry}
            totalInr={order.total}
            onPaymentVerifiedSuccess={async () => {
              await clearCart();
              queryClient.invalidateQueries({ queryKey: ['orderDetail', id] });
              queryClient.invalidateQueries({ queryKey: ['rozoOrderStatus', id] });
            }}
          />
        </div>
      )}
    </div>
  );
};
