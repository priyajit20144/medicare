import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ShoppingBag,
  ArrowRight,
  Package,
  Truck,
  Coins,
  ExternalLink,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  CreditCard,
} from 'lucide-react';
import { api } from '../../api/client';
import { getBlockExplorerTxUrl, getChainDisplayName } from '../../config/rozo';
import { Order } from '../../types';
import { StatusBadge } from '../../components/common/StatusBadge';
import { LoadingState } from '../../components/common/LoadingState';
import { EmptyState } from '../../components/common/EmptyState';
import { formatINR } from '../../utils/currency';

export const UserOrdersPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [providerFilter, setProviderFilter] = useState(
    searchParams.get('paymentProvider') || ''
  );
  const [page, setPage] = useState(1);

  const { data: response, isLoading } = useQuery({
    queryKey: ['myOrders', statusFilter, providerFilter, page],
    queryFn: () =>
      api.get<{ orders: Order[]; pagination: any }>('/orders/my', {
        status: statusFilter || undefined,
        paymentProvider: providerFilter || undefined,
        page,
        limit: 10,
      }),
  });

  const orders = response?.orders || [];
  const pagination = response?.pagination;

  const applyProviderFilter = (val: string) => {
    setProviderFilter(val);
    setPage(1);
    const nextParams = new URLSearchParams(searchParams);
    if (val) nextParams.set('paymentProvider', val);
    else nextParams.delete('paymentProvider');
    setSearchParams(nextParams, { replace: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-4 border-b border-slate-200 gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">My Pharmacy Orders</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Track all previous orders, ROZO cryptocurrency transactions, settlement hashes, and invoices.
          </p>
        </div>

        {/* Status & Payment Method Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/80 text-xs font-bold">
            <button
              type="button"
              onClick={() => applyProviderFilter('')}
              className={`px-3 py-1.5 rounded-lg transition ${
                providerFilter === ''
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Methods
            </button>
            <button
              type="button"
              onClick={() => applyProviderFilter('rozo')}
              className={`px-3 py-1.5 rounded-lg transition inline-flex items-center gap-1 ${
                providerFilter === 'rozo'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Coins className="w-3.5 h-3.5" /> ROZO Crypto
            </button>
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 shadow-sm"
          >
            <option value="">All Order Statuses</option>
            <option value="PENDING_PAYMENT">Awaiting Payment</option>
            <option value="PAID">Paid</option>
            <option value="PROCESSING">Processing</option>
            <option value="PHARMACY_REVIEW">Pharmacy Review</option>
            <option value="READY_TO_SHIP">Ready to Ship</option>
            <option value="SHIPPED">Shipped</option>
            <option value="DELIVERED">Delivered</option>
            <option value="REFUNDED">Refunded</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>
      </div>

      {isLoading ? (
        <LoadingState message="Loading your orders..." />
      ) : orders.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="No Orders Found"
          description="You haven’t placed any medicine orders yet or no orders match your filter."
          actionText="Browse Medicines"
          actionLink="/medicines"
        />
      ) : (
        <div className="space-y-4">
          {orders.map((ord) => {
            const isRozo = ord.payment?.provider === 'rozo';
            const latestPmt = ord.latestPayment;
            const paymentStatusLabel = latestPmt?.status || ord.payment?.status || 'PENDING';
            const usdcAmount =
              latestPmt?.paidUsdcAmount ||
              latestPmt?.quotedUsdcAmount ||
              ord.payment?.quotedUsdcAmount;
            const tokenSym = latestPmt?.tokenSymbol || ord.payment?.tokenSymbol || 'USDC';
            const networkChainId = latestPmt?.chainId || ord.payment?.chainId || 8453;
            const networkName =
              latestPmt?.blockchainNetwork ||
              ord.payment?.blockchainNetwork ||
              getChainDisplayName(networkChainId);
            const paymentDate =
              latestPmt?.paidAt ||
              latestPmt?.verifiedAt ||
              ord.payment?.paidAt ||
              latestPmt?.paymentCreatedAt ||
              ord.createdAt;
            const sourceTxHash = latestPmt?.paymentTxHash || ord.payment?.paymentTxHash;
            const settlementTxHash = latestPmt?.settlementTxHash || ord.payment?.settlementTxHash;
            const sourceExplorerUrl = getBlockExplorerTxUrl(
              latestPmt?.sourceChainId || networkChainId,
              sourceTxHash
            );
            const settlementExplorerUrl = getBlockExplorerTxUrl(
              networkChainId,
              settlementTxHash
            );

            return (
              <div
                key={ord._id}
                className="bg-white rounded-3xl p-4 sm:p-6 border border-slate-200/80 shadow-sm space-y-4 hover:border-slate-300 transition"
              >
                {/* Header row */}
                <div className="flex flex-wrap items-center justify-between pb-3 border-b border-slate-100 gap-2">
                  <div className="flex items-center gap-3">
                    <Package className="w-5 h-5 text-emerald-600" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-sm text-slate-900">
                          {ord.orderNumber}
                        </span>
                        {isRozo ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800">
                            <Coins className="w-3 h-3" /> ROZO Pay ({tokenSym})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 uppercase">
                            <CreditCard className="w-3 h-3" /> {ord.payment?.provider || 'COD'}
                          </span>
                        )}
                        {ord.canRetryPayment && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                            <RefreshCw className="w-3 h-3" /> Retry Available
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        Ordered {new Date(ord.createdAt).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="text-right mr-1">
                      <span className="font-black text-sm text-slate-900 block">
                        {formatINR(ord.total)}
                      </span>
                      {isRozo && usdcAmount && (
                        <span className="text-[11px] font-extrabold text-emerald-700 block">
                          {usdcAmount} {tokenSym}
                        </span>
                      )}
                    </div>
                    <StatusBadge status={ord.status} />
                  </div>
                </div>

                {/* ROZO Payment Telemetry Strip */}
                {isRozo && (
                  <div className="rounded-2xl bg-slate-50/90 border border-slate-200/80 p-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Payment Status
                      </span>
                      <div className="mt-1">
                        <StatusBadge status={paymentStatusLabel} size="sm" />
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Network
                      </span>
                      <span className="font-bold text-slate-800 mt-1 block">
                        {networkName} ({networkChainId})
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        USDC Quote
                      </span>
                      <span className="font-extrabold text-emerald-700 mt-1 block">
                        {usdcAmount ? `${usdcAmount} ${tokenSym}` : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Payment Date
                      </span>
                      <span className="font-semibold text-slate-700 mt-1 block">
                        {new Date(paymentDate).toLocaleDateString()}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Source TX Hash
                      </span>
                      {sourceTxHash && sourceExplorerUrl ? (
                        <a
                          href={sourceExplorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono text-[11px] text-slate-700 hover:text-emerald-700 inline-flex items-center gap-1 mt-1"
                        >
                          {sourceTxHash.slice(0, 8)}...{sourceTxHash.slice(-4)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-[11px] text-slate-400 mt-1 block">Pending</span>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 block">
                        Settlement TX Hash
                      </span>
                      {settlementTxHash && settlementExplorerUrl ? (
                        <a
                          href={settlementExplorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono text-[11px] text-emerald-700 font-bold hover:underline inline-flex items-center gap-1 mt-1"
                        >
                          {settlementTxHash.slice(0, 8)}...{settlementTxHash.slice(-4)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-[11px] text-slate-400 mt-1 block">Awaiting</span>
                      )}
                    </div>
                  </div>
                )}

                {/* Items preview */}
                <div className="space-y-2">
                  {ord.items.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 text-xs text-slate-600"
                    >
                      <span className="font-medium text-slate-800 truncate flex-1 min-w-0">
                        {item.name} <span className="text-slate-400">× {item.quantity}</span>
                      </span>
                      <span className="flex-shrink-0 font-semibold">
                        {formatINR((item.discountPrice || item.price) * item.quantity)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Footer */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 text-slate-500 text-[11px]">
                    <Truck className="w-3.5 h-3.5 text-slate-400" />
                    <span>Tracking: {ord.trackingNumber || 'Pending Dispatch'}</span>
                  </div>

                  <Link
                    to={`/user/orders/${ord._id}`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 font-bold text-emerald-700 transition"
                  >
                    {ord.canRetryPayment ? 'View Order & Retry Payment' : 'View Order'}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            );
          })}

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs">
              <span className="text-slate-500 font-medium">
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} orders)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-bold text-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Previous
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-slate-200 font-bold text-slate-700 disabled:opacity-40"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
