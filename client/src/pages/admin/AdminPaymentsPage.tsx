import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Coins,
  Search,
  Download,
  RefreshCw,
  Eye,
  X,
  ExternalLink,
  Copy,
  Check,
  ShieldCheck,
  AlertTriangle,
  Clock,
  CheckCircle2,
  XCircle,
  ChevronLeft,
  ChevronRight,
  FileText,
  History,
  Lock,
} from 'lucide-react';
import { rozoPaymentApi } from '../../api/rozoPaymentApi';
import { getBlockExplorerTxUrl, getChainDisplayName } from '../../config/rozo';
import { StatusBadge } from '../../components/common/StatusBadge';
import { LoadingState } from '../../components/common/LoadingState';
import { EmptyState } from '../../components/common/EmptyState';
import { formatINR } from '../../utils/currency';

const STATUS_TABS = [
  { key: 'ALL', label: 'All Payments' },
  { key: 'PAID', label: 'Confirmed (Paid)' },
  { key: 'PENDING_OR_PROCESSING', label: 'Pending & Processing' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'PROCESSING', label: 'Processing' },
  { key: 'FAILED_OR_EXPIRED', label: 'Failed & Expired' },
  { key: 'REFUNDED', label: 'Refunded' },
];

export const AdminPaymentsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setDebouncedSearch(searchInput.trim());
    setPage(1);
  };

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['adminRozoPayments', statusFilter, debouncedSearch, dateFrom, dateTo, page],
    queryFn: () =>
      rozoPaymentApi.adminGetPayments({
        status: statusFilter,
        search: debouncedSearch || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page,
        limit: 20,
      }),
  });

  const { data: detailData, isLoading: detailLoading } = useQuery({
    queryKey: ['adminRozoPaymentDetail', selectedPaymentId],
    queryFn: () => rozoPaymentApi.adminGetPaymentDetail(selectedPaymentId!),
    enabled: Boolean(selectedPaymentId),
  });

  const reconcileMutation = useMutation({
    mutationFn: (paymentId: string) => rozoPaymentApi.adminReconcilePayment(paymentId),
    onSuccess: (res) => {
      setActionMsg({
        type: 'ok',
        text: `Verified against ROZO API: ${res.payment?.status || res.remoteStatus || 'Synced'}${
          res.verificationReason ? ` — ${res.verificationReason}` : ''
        }`,
      });
      queryClient.invalidateQueries({ queryKey: ['adminRozoPayments'] });
      queryClient.invalidateQueries({ queryKey: ['adminRozoPaymentDetail', selectedPaymentId] });
      queryClient.invalidateQueries({ queryKey: ['adminOrders'] });
      queryClient.invalidateQueries({ queryKey: ['adminAnalyticsOverview'] });
    },
    onError: (err: any) => {
      setActionMsg({
        type: 'err',
        text: err?.message || 'Failed to verify payment with ROZO API.',
      });
    },
  });

  const handleExportCsv = async () => {
    setExporting(true);
    setActionMsg(null);
    try {
      const csv = await rozoPaymentApi.adminExportPaymentsCsv({
        status: statusFilter,
        search: debouncedSearch || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `medicare-rozo-payments-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setActionMsg({ type: 'ok', text: 'Exported payment records to CSV and logged audit trail.' });
    } catch (err: any) {
      setActionMsg({ type: 'err', text: err?.message || 'Failed to export payment CSV.' });
    } finally {
      setExporting(false);
    }
  };

  const handleCopy = async (key: string, val?: string) => {
    if (!val || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const summary = data?.summary || {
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
  const payments = data?.payments || [];
  const pagination = data?.pagination;

  const detailPayment = detailData?.payment;
  const detailOrder =
    detailPayment && typeof detailPayment.orderId === 'object' ? detailPayment.orderId : null;
  const detailCustomer =
    detailPayment && typeof detailPayment.userId === 'object' ? detailPayment.userId : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white flex items-center gap-2.5">
            <Coins className="w-6 h-6 text-emerald-400" />
            ROZO Cryptocurrency Payments
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Audit stablecoin transactions, verify Base settlements, inspect histories, and export accounting ledgers.
          </p>
        </div>

        <button
          id="admin-export-payments-btn"
          type="button"
          onClick={handleExportCsv}
          disabled={exporting}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold shadow-lg shadow-emerald-950/40 transition disabled:opacity-50"
        >
          <Download className="w-4 h-4" />
          {exporting ? 'Exporting CSV...' : 'Export Payment Records (CSV)'}
        </button>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('PAID');
            setPage(1);
          }}
          className="text-left p-5 bg-slate-950 rounded-3xl border border-slate-800 hover:border-emerald-500/50 transition space-y-1.5"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              Confirmed Crypto Settlement
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-white">{formatINR(summary.paidInr)}</div>
          <p className="text-xs font-bold text-emerald-400">
            {summary.paidUsdc} USDC • {summary.paidCount} Verified Paid
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('PENDING_OR_PROCESSING');
            setPage(1);
          }}
          className="text-left p-5 bg-slate-950 rounded-3xl border border-slate-800 hover:border-amber-500/50 transition space-y-1.5"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              Pending & Processing
            </span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black text-white">
            {summary.pendingCount + summary.processingCount}
          </div>
          <p className="text-xs text-slate-400">
            {summary.pendingCount} Pending • {summary.processingCount} Processing
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('FAILED_OR_EXPIRED');
            setPage(1);
          }}
          className="text-left p-5 bg-slate-950 rounded-3xl border border-slate-800 hover:border-rose-500/50 transition space-y-1.5"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              Failed & Expired Quotes
            </span>
            <XCircle className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-black text-white">
            {summary.failedCount + summary.expiredCount}
          </div>
          <p className="text-xs text-rose-400">
            {summary.failedCount} Failed • {summary.expiredCount} Expired
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('REFUNDED');
            setPage(1);
          }}
          className="text-left p-5 bg-slate-950 rounded-3xl border border-slate-800 hover:border-purple-500/50 transition space-y-1.5"
        >
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-[11px] font-bold uppercase tracking-wider">
              Total Ledger / Refunded
            </span>
            <ShieldCheck className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-2xl font-black text-white">{summary.totalRecords}</div>
          <p className="text-xs text-purple-300">{summary.refundedCount} Refunded records</p>
        </button>
      </div>

      {/* Security Policy Notice */}
      <div className="rounded-2xl bg-slate-950 border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <span>
            Financial Integrity Policy: Unverified crypto payments cannot be manually marked as{' '}
            <strong className="text-emerald-400">PAID</strong>. All settlements require independent ROZO verification and full audit logging.
          </span>
        </div>
      </div>

      {actionMsg && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            actionMsg.type === 'ok'
              ? 'bg-emerald-950/60 border-emerald-800 text-emerald-200'
              : 'bg-rose-950/60 border-rose-800 text-rose-200'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button type="button" onClick={() => setActionMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Status Filter Pills & Search Toolbar */}
      <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-4">
        <div className="flex flex-wrap gap-2">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setStatusFilter(tab.key);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                statusFilter === tab.key
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="relative md:col-span-6">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              placeholder="Search by Order #, Customer Name/Email/Phone, ROZO ID, or TX Hash..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            aria-label="From date"
            className="md:col-span-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          />

          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            aria-label="To date"
            className="md:col-span-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          />

          <div className="md:col-span-2 flex gap-2">
            <button
              type="submit"
              className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold px-3 py-2 transition"
            >
              Search
            </button>
            {(debouncedSearch || statusFilter !== 'ALL' || dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedSearch('');
                  setStatusFilter('ALL');
                  setDateFrom('');
                  setDateTo('');
                  setPage(1);
                }}
                className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs font-bold text-slate-300 hover:text-white"
              >
                Reset
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Main Ledger Table */}
      {isLoading ? (
        <LoadingState message="Loading ROZO payment ledger..." minHeight="min-h-[45vh]" />
      ) : isError ? (
        <div className="p-4 bg-rose-950/60 border border-rose-800 rounded-2xl text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>{(error as any)?.message || 'Failed to load payment records.'}</span>
        </div>
      ) : payments.length === 0 ? (
        <EmptyState
          title="No crypto payment records found"
          description="No ROZO cryptocurrency payment transactions match your current filter criteria."
          icon={Coins}
        />
      ) : (
        <div className="bg-slate-950 border border-slate-800 rounded-3xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300 min-w-[1100px]">
              <thead className="bg-slate-900/70 text-slate-400 uppercase text-[11px] font-bold border-b border-slate-800 tracking-wider">
                <tr>
                  <th className="py-3.5 px-4">Order ID</th>
                  <th className="py-3.5 px-4">Customer</th>
                  <th className="py-3.5 px-4">Medicines</th>
                  <th className="py-3.5 px-4">INR / USDC</th>
                  <th className="py-3.5 px-4">Method & Network</th>
                  <th className="py-3.5 px-4">TX Hashes</th>
                  <th className="py-3.5 px-4">Payment Status</th>
                  <th className="py-3.5 px-4">Dates</th>
                  <th className="py-3.5 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {payments.map((p: any) => {
                  const cust = typeof p.userId === 'object' && p.userId !== null ? p.userId : null;
                  const ord = typeof p.orderId === 'object' && p.orderId !== null ? p.orderId : null;
                  const medCount = p.medicines?.length || ord?.items?.length || 0;
                  const firstMed = p.medicines?.[0]?.name || ord?.items?.[0]?.name || 'Order items';
                  const payinUrl = getBlockExplorerTxUrl(p.sourceChainId || p.chainId, p.paymentTxHash);
                  const payoutUrl = getBlockExplorerTxUrl(p.chainId, p.settlementTxHash);

                  return (
                    <tr key={p._id} className="hover:bg-slate-900/40 transition align-top">
                      <td className="py-3.5 px-4">
                        <div className="font-mono font-bold text-white">
                          #{ord?.orderNumber || p.orderNumber}
                        </div>
                        <div className="mt-1">
                          <StatusBadge status={ord?.status || 'PENDING_PAYMENT'} size="sm" />
                        </div>
                        <div className="text-[10px] text-slate-500 mt-1">
                          Attempt #{p.attemptNumber || 1}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-white">
                          {cust?.fullName || ord?.shippingAddress?.fullName || 'Customer'}
                        </div>
                        <div className="text-[11px] text-slate-400">{cust?.email || 'No email'}</div>
                        {cust?.phone && (
                          <div className="text-[10px] text-slate-500">{cust.phone}</div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 max-w-[180px]">
                        <div className="font-semibold text-slate-200 truncate" title={firstMed}>
                          {firstMed}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {medCount} line item{medCount === 1 ? '' : 's'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-black text-white">
                          {formatINR(p.originalAmountInr)}
                        </div>
                        <div className="font-extrabold text-emerald-400">
                          {p.paidUsdcAmount || p.quotedUsdcAmount} {p.tokenSymbol || 'USDC'}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          @ ₹{Number(p.exchangeRateInrPerUsd || 0).toFixed(2)}/USD
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-200">
                          ROZO Pay • {p.blockchainNetwork || getChainDisplayName(p.chainId)} ({p.chainId})
                        </div>
                        <div className="text-[11px] text-slate-400">Token: {p.tokenSymbol}</div>
                        {p.rozoPaymentId && (
                          <div className="font-mono text-[10px] text-slate-500 truncate max-w-[145px]">
                            ID: {p.rozoPaymentId}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 font-mono text-[11px] space-y-1">
                        <div>
                          <span className="text-slate-500 mr-1">Src:</span>
                          {p.paymentTxHash && payinUrl ? (
                            <a
                              href={payinUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-slate-300 hover:text-emerald-400 inline-flex items-center gap-0.5"
                            >
                              {p.paymentTxHash.slice(0, 8)}...{p.paymentTxHash.slice(-4)}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-500 mr-1">Settle:</span>
                          {p.settlementTxHash && payoutUrl ? (
                            <a
                              href={payoutUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-emerald-400 font-bold hover:underline inline-flex items-center gap-0.5"
                            >
                              {p.settlementTxHash.slice(0, 8)}...{p.settlementTxHash.slice(-4)}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <StatusBadge status={p.status} size="sm" />
                      </td>

                      <td className="py-3.5 px-4 text-[11px]">
                        <div className="text-slate-300">
                          Created: {new Date(p.paymentCreatedAt || p.createdAt).toLocaleDateString()}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          Verified:{' '}
                          {p.verifiedAt ? new Date(p.verifiedAt).toLocaleDateString() : 'Unverified'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setActionMsg(null);
                            setSelectedPaymentId(p._id);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-bold text-slate-200 transition"
                        >
                          <Eye className="w-3.5 h-3.5" /> Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="px-6 py-3.5 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
              <span>
                Page {pagination.page} of {pagination.totalPages} ({pagination.total} records)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-white font-bold disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-white font-bold disabled:opacity-40"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Transaction Inspection & History Modal */}
      {selectedPaymentId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-4xl w-full p-6 space-y-5 shadow-2xl overflow-y-auto max-h-[90vh]">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-black text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-400" />
                  Payment Transaction & Verification Inspector
                </h2>
                {detailPayment && (
                  <p className="text-xs text-slate-400 mt-0.5">
                    Order #{detailOrder?.orderNumber || detailPayment.orderNumber} • Record ID:{' '}
                    <span className="font-mono">{detailPayment._id}</span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedPaymentId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading || !detailPayment ? (
              <LoadingState message="Loading transaction verification trail..." minHeight="min-h-[30vh]" />
            ) : (
              <div className="space-y-5 text-xs">
                {/* Summary Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2">
                    <h4 className="text-[11px] font-bold uppercase text-slate-400">
                      Customer & Order
                    </h4>
                    <div className="text-white font-bold text-sm">
                      {detailCustomer?.fullName || detailOrder?.shippingAddress?.fullName || 'Customer'}
                    </div>
                    <div className="text-slate-400">{detailCustomer?.email}</div>
                    <div className="text-slate-400">{detailCustomer?.phone || detailOrder?.shippingAddress?.phone}</div>
                    <div className="pt-1 flex items-center gap-2">
                      <span className="text-slate-400">Order Status:</span>
                      <StatusBadge status={detailOrder?.status || 'PENDING_PAYMENT'} size="sm" />
                    </div>
                  </div>

                  <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2">
                    <h4 className="text-[11px] font-bold uppercase text-slate-400">
                      Financial & Blockchain Route
                    </h4>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Total INR:</span>
                      <strong className="text-white">{formatINR(detailPayment.originalAmountInr)}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">USDC Quote / Paid:</span>
                      <strong className="text-emerald-400">
                        {detailPayment.paidUsdcAmount || detailPayment.quotedUsdcAmount} {detailPayment.tokenSymbol}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Network / Token:</span>
                      <span className="text-slate-200 font-semibold">
                        {detailPayment.blockchainNetwork} ({detailPayment.chainId})
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400">Payment Status:</span>
                      <StatusBadge status={detailPayment.status} size="sm" />
                    </div>
                  </div>

                  <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2">
                    <h4 className="text-[11px] font-bold uppercase text-slate-400">
                      Timestamps & Verification Action
                    </h4>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Created:</span>
                      <span className="text-slate-200">
                        {new Date(detailPayment.paymentCreatedAt || detailPayment.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Verified:</span>
                      <span className="text-slate-200">
                        {detailPayment.verifiedAt
                          ? new Date(detailPayment.verifiedAt).toLocaleString()
                          : 'Not yet verified'}
                      </span>
                    </div>
                    <div className="pt-2">
                      <button
                        type="button"
                        disabled={reconcileMutation.isPending}
                        onClick={() => reconcileMutation.mutate(detailPayment._id)}
                        className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${reconcileMutation.isPending ? 'animate-spin' : ''}`}
                        />
                        {reconcileMutation.isPending
                          ? 'Querying ROZO API...'
                          : 'Re-Verify With ROZO API'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Addresses & Transaction Hashes */}
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2.5 font-mono text-[11px]">
                  {[
                    { key: 'rozoId', label: 'ROZO Payment ID', val: detailPayment.rozoPaymentId },
                    { key: 'contract', label: 'Token Contract', val: detailPayment.tokenContractAddress },
                    { key: 'wallet', label: 'Merchant Wallet', val: detailPayment.receivingWalletAddress },
                    {
                      key: 'payin',
                      label: 'Customer TX Hash',
                      val: detailPayment.paymentTxHash,
                      url: getBlockExplorerTxUrl(detailPayment.sourceChainId || detailPayment.chainId, detailPayment.paymentTxHash),
                    },
                    {
                      key: 'payout',
                      label: 'Settlement TX Hash',
                      val: detailPayment.settlementTxHash,
                      url: getBlockExplorerTxUrl(detailPayment.chainId, detailPayment.settlementTxHash),
                    },
                  ].map((row) => (
                    <div
                      key={row.key}
                      className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-slate-800/70 last:border-0"
                    >
                      <span className="text-slate-400 font-sans font-semibold">{row.label}:</span>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-slate-200 truncate max-w-[360px]">
                          {row.val || '—'}
                        </span>
                        {row.val && (
                          <button
                            type="button"
                            onClick={() => handleCopy(row.key, row.val)}
                            className="text-slate-400 hover:text-emerald-400"
                          >
                            {copiedId === row.key ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        {row.url && (
                          <a
                            href={row.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-400 hover:underline inline-flex items-center gap-0.5 font-sans font-bold"
                          >
                            Explorer <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Medicines Snapshot */}
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                  <h4 className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-emerald-400" /> Medicine Breakdown
                  </h4>
                  <div className="divide-y divide-slate-800/70">
                    {(detailPayment.medicines || detailOrder?.items || []).map((med: any, idx: number) => (
                      <div key={idx} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-white">{med.name}</span>{' '}
                          <span className="text-slate-400">
                            (SKU: {med.sku}) × {med.quantity}
                          </span>
                        </div>
                        <span className="font-bold text-emerald-400">
                          {formatINR(
                            med.lineTotalInr ??
                              (med.discountPrice ?? med.price ?? 0) * (med.quantity || 1)
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Status Transition History & Audit Trail */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                    <h4 className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-emerald-400" /> Status & Attempt History
                    </h4>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {(detailPayment.statusHistory || []).map((st: any, idx: number) => (
                        <div key={idx} className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-white">
                              {st.fromStatus ? `${st.fromStatus} → ${st.toStatus}` : st.toStatus}
                            </span>
                            <span className="text-[10px] text-slate-400 uppercase">{st.actorType}</span>
                          </div>
                          <p className="text-slate-400 text-[11px]">{st.reason}</p>
                          <span className="text-[10px] text-slate-500 block">
                            {new Date(st.timestamp).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                    <h4 className="text-[11px] font-bold uppercase text-slate-400 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Security Audit & Webhooks
                    </h4>
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {(detailData?.auditLogs || []).map((log: any) => (
                        <div key={log._id} className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-bold text-emerald-300">{log.action}</span>
                            <span className="text-[10px] text-slate-500">
                              {new Date(log.timestamp).toLocaleString()}
                            </span>
                          </div>
                          {log.actorEmail && (
                            <span className="text-[10px] text-slate-400 block">
                              Actor: {log.actorEmail} ({log.actorRole})
                            </span>
                          )}
                        </div>
                      ))}
                      {(detailData?.auditLogs || []).length === 0 && (
                        <p className="text-slate-500 text-xs">No audit entries recorded yet.</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

