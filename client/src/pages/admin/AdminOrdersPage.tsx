import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ShoppingBag,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  Truck,
  Eye,
  X,
  FileCheck,
  AlertCircle,
  Coins,
  ExternalLink,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { getBlockExplorerTxUrl, getChainDisplayName } from '../../config/rozo';
import { Order } from '../../types';
import { StatusBadge } from '../../components/common/StatusBadge';
import { LoadingState } from '../../components/common/LoadingState';
import { EmptyState } from '../../components/common/EmptyState';
import { formatINR } from '../../utils/currency';

export const AdminOrdersPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('ALL');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('ALL');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [newStatus, setNewStatus] = useState<string>('');
  const [trackingNumber, setTrackingNumber] = useState<string>('');
  const [statusNotes, setStatusNotes] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['adminOrders', statusFilter, paymentMethodFilter],
    queryFn: () => {
      const qs = new URLSearchParams({ limit: '50' });
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (paymentMethodFilter !== 'ALL') qs.set('paymentProvider', paymentMethodFilter);
      return api.get<{ orders: Order[]; pagination?: { total: number; totalPages: number }; total?: number }>(
        `/orders/admin/all?${qs.toString()}`
      );
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: (vars: { id: string; status: string; trackingNumber?: string; notes?: string }) =>
      api.patch(`/orders/admin/${vars.id}/status`, {
        status: vars.status,
        trackingNumber: vars.trackingNumber,
        notes: vars.notes,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['adminOrders'] });
      queryClient.invalidateQueries({ queryKey: ['adminAnalyticsOverview'] });
      setSelectedOrder(null);
      setNewStatus('');
      setTrackingNumber('');
      setStatusNotes('');
      setActionError(null);
    },
    onError: (err: any) => {
      setActionError(err.message || 'Failed to update order status');
    },
  });

  const handleOpenStatusModal = (order: Order) => {
    setSelectedOrder(order);
    setNewStatus(order.status);
    setTrackingNumber(order.trackingNumber || '');
    setStatusNotes(order.notes || '');
    setActionError(null);
  };

  const orders = data?.orders || [];
  const totalOrdersCount = data?.pagination?.total ?? data?.total ?? orders.length;
  const filteredOrders = orders.filter((o: any) => {
    const term = searchTerm.toLowerCase();
    const orderNum = o.orderNumber?.toLowerCase() || '';
    const rozoId = (o.latestPayment?.rozoPaymentId || o.payment?.rozoPaymentId || '').toLowerCase();
    const userName = (o.userId?.fullName || o.user?.name || o.shippingAddress?.fullName || '').toLowerCase();
    const userEmail = (o.userId?.email || o.user?.email || '').toLowerCase();
    const matchesSearch =
      orderNum.includes(term) ||
      rozoId.includes(term) ||
      userName.includes(term) ||
      userEmail.includes(term);

    if (!matchesSearch) return false;

    if (paymentStatusFilter !== 'ALL') {
      const pmtStatus = String(o.latestPayment?.status || o.payment?.status || 'PENDING').toUpperCase();
      if (paymentStatusFilter === 'FAILED_OR_EXPIRED') {
        return ['FAILED', 'EXPIRED'].includes(pmtStatus);
      }
      if (paymentStatusFilter === 'PAID') {
        return ['PAID', 'COMPLETED'].includes(pmtStatus);
      }
      return pmtStatus === paymentStatusFilter;
    }

    return true;
  });

  if (isLoading) {
    return <LoadingState message="Loading administrative pharmacy orders..." minHeight="min-h-[50vh]" />;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white">Orders & Prescription Fulfillment</h1>
          <p className="text-sm text-slate-400">
            Oversee pharmacy order dispatch, prescription verification requirements, and fulfillment tracking ({totalOrdersCount} total).
          </p>
        </div>

        <Link
          to="/admin/payments"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-950 hover:bg-slate-900 border border-slate-800 text-xs font-bold text-emerald-400 transition"
        >
          <Coins className="w-4 h-4" /> Open ROZO Payment Ledger
        </Link>
      </div>

      {isError && (
        <div className="p-4 bg-red-950/60 border border-red-800 rounded-2xl text-xs text-red-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{(error as any)?.message || 'Failed to load orders from server.'}</span>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col lg:flex-row gap-3 justify-between bg-slate-950 p-4 rounded-2xl border border-slate-800">
        <div className="relative flex-1">
          <Search className="w-5 h-5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            placeholder="Search by Order #, ROZO Payment ID, Patient name or email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-11 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Filter className="w-4 h-4 text-slate-400 hidden sm:block" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="ALL">All Order Statuses</option>
            <option value="PENDING_PAYMENT">Pending Payment</option>
            <option value="PAID">Paid</option>
            <option value="PROCESSING">Processing</option>
            <option value="PHARMACY_REVIEW">Pharmacy Review</option>
            <option value="READY_TO_SHIP">Ready to Ship</option>
            <option value="SHIPPED">Shipped</option>
            <option value="DELIVERED">Delivered</option>
            <option value="REFUNDED">Refunded</option>
            <option value="CANCELLED">Cancelled</option>
          </select>

          <select
            value={paymentMethodFilter}
            onChange={(e) => setPaymentMethodFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="ALL">All Methods</option>
            <option value="rozo">ROZO Crypto Pay</option>
            <option value="cod">Pay on Delivery</option>
            <option value="mock">Sandbox</option>
          </select>

          <select
            value={paymentStatusFilter}
            onChange={(e) => setPaymentStatusFilter(e.target.value)}
            className="bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-500"
          >
            <option value="ALL">All Payment Statuses</option>
            <option value="PAID">Paid / Confirmed</option>
            <option value="PROCESSING">Processing</option>
            <option value="PENDING">Pending</option>
            <option value="FAILED_OR_EXPIRED">Failed & Expired</option>
            <option value="REFUNDED">Refunded</option>
          </select>
        </div>
      </div>

      {/* Orders Table */}
      {filteredOrders.length === 0 ? (
        <EmptyState
          title="No orders found"
          description="No customer pharmacy orders match your current search and filter criteria."
          icon={ShoppingBag}
        />
      ) : (
        <div className="bg-slate-950 border border-slate-800 rounded-3xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto -webkit-overflow-scrolling-touch">
            <table className="w-full text-left text-sm text-slate-300 min-w-[780px]">
              <thead className="bg-slate-900/60 text-slate-400 uppercase text-xs font-bold border-b border-slate-800 tracking-wider">
                <tr>
                  <th className="py-4 px-6">Order ID</th>
                  <th className="py-4 px-6">Customer</th>
                  <th className="py-4 px-6">Items</th>
                  <th className="py-4 px-6">Amount</th>
                  <th className="py-4 px-6">Prescription</th>
                  <th className="py-4 px-6">Fulfillment</th>
                  <th className="py-4 px-6">Payment</th>
                  <th className="py-4 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredOrders.map((order) => (
                  <tr key={order._id} className="hover:bg-slate-900/40 transition">
                    <td className="py-4 px-6 font-mono font-bold text-white">
                      #{order.orderNumber}
                      <div className="text-xs font-normal text-slate-500">
                        {new Date(order.createdAt).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="py-4 px-6">
                      <div className="font-semibold text-white">
                        {(order as any).userId?.fullName || (order as any).user?.name || order.shippingAddress?.fullName || 'Customer'}
                      </div>
                      <div className="text-xs text-slate-400">
                        {(order as any).userId?.email || (order as any).user?.email || 'No email'}
                      </div>
                    </td>
                    <td className="py-4 px-6">
                      <span className="font-medium text-slate-200">
                        {order.items?.length || 0} item{order.items?.length === 1 ? '' : 's'}
                      </span>
                    </td>
                    <td className="py-4 px-6 font-bold text-emerald-400">
                      {formatINR(order.total)}
                    </td>
                    <td className="py-4 px-6">
                      {order.prescriptionStatus === 'VERIFIED' ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-400 font-semibold bg-emerald-950/60 px-2 py-0.5 rounded-full border border-emerald-800/40">
                          <CheckCircle2 className="w-3 h-3" /> Verified
                        </span>
                      ) : order.prescriptionStatus === 'REQUIRED_PENDING' ? (
                        <span className="inline-flex items-center gap-1 text-xs text-amber-400 font-semibold bg-amber-950/60 px-2 py-0.5 rounded-full border border-amber-800/40">
                          <FileCheck className="w-3 h-3" /> Rx Required
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500">OTC / None</span>
                      )}
                    </td>
                    <td className="py-4 px-6">
                      <StatusBadge status={order.status} />
                    </td>
                    <td className="py-4 px-6">
                      <div className="space-y-1">
                        <StatusBadge
                          status={order.latestPayment?.status || order.payment?.status || order.paymentStatus || 'PENDING'}
                        />
                        <div className="text-[11px] text-slate-400 flex items-center gap-1">
                          {order.payment?.provider === 'rozo' ? (
                            <>
                              <Coins className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-400 font-semibold">
                                ROZO ({order.latestPayment?.quotedUsdcAmount || order.payment?.quotedUsdcAmount || '—'} USDC)
                              </span>
                            </>
                          ) : (
                            <span className="uppercase">{order.payment?.provider || 'COD'}</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-4 px-6 text-right">
                      <button
                        onClick={() => handleOpenStatusModal(order)}
                        className="inline-flex items-center gap-1 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-slate-200 px-3 py-1.5 rounded-xl border border-slate-700 transition"
                      >
                        <Eye className="w-3.5 h-3.5" /> Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Manage Status Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-xl w-full p-6 space-y-6 shadow-2xl overflow-y-auto max-h-[90vh]">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <ShoppingBag className="w-5 h-5 text-emerald-400" /> Order #{selectedOrder.orderNumber}
                </h3>
                <p className="text-xs text-slate-400">
                  Customer: {(selectedOrder as any).userId?.fullName || (selectedOrder as any).user?.name || selectedOrder.shippingAddress?.fullName || 'Customer'} ({(selectedOrder as any).userId?.email || (selectedOrder as any).user?.email || 'N/A'})
                </p>
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {actionError && (
              <div className="p-3 bg-red-950/50 border border-red-800 rounded-xl text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                {actionError}
              </div>
            )}

            {/* Order Items Preview */}
            <div className="space-y-3 bg-slate-950 p-4 rounded-2xl border border-slate-800/80">
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider">Ordered Medications</h4>
              <div className="space-y-2">
                {selectedOrder.items?.map((item: any, idx) => {
                  const unitPrice = Number(item.discountPrice ?? item.price ?? 0);
                  return (
                    <div key={idx} className="flex justify-between items-center text-sm py-1 border-b border-slate-800/40 last:border-0">
                      <div>
                        <span className="font-semibold text-white">{item.name || item.medicine?.name || 'Medicine'}</span>
                        <span className="text-xs text-slate-400 ml-2">Qty: {item.quantity}</span>
                      </div>
                      <span className="font-mono text-emerald-400 font-semibold">
                        {formatINR(unitPrice * item.quantity)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="pt-2 flex justify-between items-center text-sm font-bold border-t border-slate-800">
                <span className="text-slate-300">Total Charged</span>
                <span className="text-emerald-400">{formatINR(selectedOrder.total)}</span>
              </div>
            </div>

            {/* ROZO Crypto Payment Details (Read-only Audit View) */}
            {selectedOrder.payment?.provider === 'rozo' && (
              <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800/80 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Coins className="w-4 h-4 text-emerald-400" /> ROZO Crypto Verification
                  </h4>
                  <StatusBadge
                    status={selectedOrder.latestPayment?.status || selectedOrder.payment?.status}
                    size="sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-slate-400">
                  <span>
                    USDC Quote:{' '}
                    <strong className="text-emerald-400">
                      {selectedOrder.latestPayment?.quotedUsdcAmount || selectedOrder.payment?.quotedUsdcAmount || '—'}{' '}
                      {selectedOrder.latestPayment?.tokenSymbol || selectedOrder.payment?.tokenSymbol || 'USDC'}
                    </strong>
                  </span>
                  <span>
                    Network:{' '}
                    <strong className="text-white">
                      {selectedOrder.latestPayment?.blockchainNetwork ||
                        getChainDisplayName(selectedOrder.latestPayment?.chainId || selectedOrder.payment?.chainId)}
                    </strong>
                  </span>
                </div>
                {(selectedOrder.latestPayment?.rozoPaymentId || selectedOrder.payment?.rozoPaymentId) && (
                  <div className="font-mono text-[11px] text-slate-400 truncate">
                    ROZO ID: {selectedOrder.latestPayment?.rozoPaymentId || selectedOrder.payment?.rozoPaymentId}
                  </div>
                )}
                {(selectedOrder.latestPayment?.settlementTxHash || selectedOrder.payment?.settlementTxHash) && (
                  <a
                    href={
                      getBlockExplorerTxUrl(
                        selectedOrder.latestPayment?.chainId || selectedOrder.payment?.chainId || 8453,
                        selectedOrder.latestPayment?.settlementTxHash || selectedOrder.payment?.settlementTxHash
                      ) || '#'
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400 hover:underline"
                  >
                    Settlement TX:{' '}
                    {(selectedOrder.latestPayment?.settlementTxHash || selectedOrder.payment?.settlementTxHash || '').slice(0, 14)}...
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {selectedOrder.payment?.status !== 'COMPLETED' && (
                  <div className="p-2.5 rounded-xl bg-amber-950/50 border border-amber-800/70 text-amber-200 text-[11px] flex items-start gap-2">
                    <Lock className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
                    <span>
                      Payment unverified: cannot mark as PAID or ship until ROZO verifies settlement.{' '}
                      <Link to="/admin/payments" className="underline font-bold text-amber-300">
                        Inspect in Payment Ledger
                      </Link>
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Status Update Form */}
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Update Fulfillment Status
                </label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="PENDING_PAYMENT">Pending Payment</option>
                  <option
                    value="PAID"
                    disabled={
                      selectedOrder.payment?.provider === 'rozo' &&
                      selectedOrder.payment?.status !== 'COMPLETED'
                    }
                  >
                    Paid (Awaiting Processing)
                  </option>
                  <option
                    value="PROCESSING"
                    disabled={
                      selectedOrder.payment?.provider === 'rozo' &&
                      selectedOrder.payment?.status !== 'COMPLETED'
                    }
                  >
                    Processing in Pharmacy
                  </option>
                  <option
                    value="PHARMACY_REVIEW"
                    disabled={
                      selectedOrder.payment?.provider === 'rozo' &&
                      selectedOrder.payment?.status !== 'COMPLETED'
                    }
                  >
                    Pharmacy Pharmacist Review
                  </option>
                  <option
                    value="READY_TO_SHIP"
                    disabled={
                      selectedOrder.payment?.provider === 'rozo' &&
                      selectedOrder.payment?.status !== 'COMPLETED'
                    }
                  >
                    Ready for Dispatch / Shipment
                  </option>
                  <option
                    value="SHIPPED"
                    disabled={
                      selectedOrder.payment?.provider === 'rozo' &&
                      selectedOrder.payment?.status !== 'COMPLETED'
                    }
                  >
                    Shipped (In Transit)
                  </option>
                  <option
                    value="DELIVERED"
                    disabled={
                      selectedOrder.payment?.provider === 'rozo' &&
                      selectedOrder.payment?.status !== 'COMPLETED'
                    }
                  >
                    Delivered to Patient
                  </option>
                  <option value="CANCELLED">Cancelled & Refunded</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Courier Tracking Number (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. TRK-8829103-MD"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Internal Pharmacy Notes
                </label>
                <textarea
                  rows={2}
                  placeholder="Notes on batch validation or delivery conditions..."
                  value={statusNotes}
                  onChange={(e) => setStatusNotes(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="px-4 py-2 text-sm font-semibold text-slate-400 hover:text-white transition"
              >
                Close
              </button>
              <button
                type="button"
                disabled={updateStatusMutation.isPending}
                onClick={() =>
                  updateStatusMutation.mutate({
                    id: selectedOrder._id,
                    status: newStatus,
                    trackingNumber,
                    notes: statusNotes,
                  })
                }
                className="px-6 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm rounded-xl transition shadow-lg shadow-emerald-950/40 disabled:opacity-50"
              >
                {updateStatusMutation.isPending ? 'Updating...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
