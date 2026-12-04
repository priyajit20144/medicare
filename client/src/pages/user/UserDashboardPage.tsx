import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ShoppingBag,
  FileText,
  Calendar,
  Activity,
  Crown,
  ArrowRight,
  Upload,
  Plus,
  Clock,
  Video,
  ExternalLink,
  Coins,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../../api/client';
import { getBlockExplorerTxUrl, getChainDisplayName } from '../../config/rozo';
import { useAuthStore } from '../../store/authStore';
import { StatusBadge } from '../../components/common/StatusBadge';
import { LoadingState } from '../../components/common/LoadingState';
import { QUICK_HEALTH_SERVICES } from '../../constants/quickServices';
import { formatINR } from '../../utils/currency';

export const UserDashboardPage: React.FC = () => {
  const { user } = useAuthStore();

  const { data: summaryData, isLoading } = useQuery({
    queryKey: ['userDashboardSummary'],
    queryFn: () => api.get<any>('/user/dashboard-summary'),
  });

  if (isLoading) {
    return <LoadingState message="Loading your patient healthcare dashboard..." />;
  }

  const metrics = summaryData?.metrics || {};
  const recentOrders = summaryData?.recentOrders || [];
  const recentPayments = summaryData?.recentPayments || [];
  const upcomingAppointments = summaryData?.upcomingAppointments || [];
  const recentPrescriptions = summaryData?.recentPrescriptions || [];
  const activeMembership = summaryData?.activeMembership;
  const upcomingCheckups = summaryData?.upcomingCheckups || [];

  return (
    <div className="space-y-8">
      {/* Welcome header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-6 border-b border-slate-200 gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            Welcome back, {user?.fullName?.split(' ')[0]} 👋
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Here is your health ecosystem overview, appointments, and medication fulfillments.
          </p>
        </div>

        {/* Quick action buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/prescriptions/upload"
            className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold rounded-xl border border-emerald-200 transition flex items-center gap-1.5 shadow-sm"
          >
            <Upload className="w-3.5 h-3.5 text-emerald-600" /> Upload Rx
          </Link>
          <Link
            to="/doctors"
            className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shadow-sm"
          >
            <Calendar className="w-3.5 h-3.5" /> Book Doctor
          </Link>
        </div>
      </div>

      {/* Responsive Quick Healthcare Action Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {QUICK_HEALTH_SERVICES.map((service) => {
          const ServiceIcon = service.icon;
          return (
            <Link
              key={service.id}
              to={service.route}
              className="group p-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm hover:shadow-md hover:border-emerald-500/80 hover:-translate-y-0.5 transition-all flex flex-col sm:flex-row items-center sm:items-start gap-3 text-center sm:text-left"
            >
              <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0 group-hover:bg-emerald-600 group-hover:text-white transition-colors shadow-sm">
                <ServiceIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs sm:text-sm font-extrabold text-slate-900 group-hover:text-emerald-700 transition-colors">
                  {service.fullLabel}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                  {service.description}
                </p>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 mt-1.5">
                  Open <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                </span>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Metric Stat Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-semibold">Active Orders</span>
            <ShoppingBag className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">{metrics.activeOrders || 0}</div>
          <p className="text-[11px] text-slate-400">{metrics.totalOrders || 0} total lifetime</p>
        </div>

        <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-semibold">Prescriptions</span>
            <FileText className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">{metrics.totalPrescriptions || 0}</div>
          <p className="text-[11px] text-slate-400">
            {metrics.pendingPrescriptions || 0} pending review
          </p>
        </div>

        <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-semibold">Consultations</span>
            <Calendar className="w-4 h-4 text-violet-600" />
          </div>
          <div className="text-2xl font-black text-slate-900">
            {metrics.upcomingAppointmentsCount || 0}
          </div>
          <p className="text-[11px] text-slate-400">Upcoming visits</p>
        </div>

        <div className="p-5 bg-white rounded-2xl border border-slate-200/80 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-slate-400">
            <span className="text-xs font-semibold">VIP Status</span>
            <Crown className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-black text-slate-900">
            {metrics.hasActiveMembership ? 'ACTIVE' : 'FREE'}
          </div>
          <p className="text-[11px] text-slate-400">
            {metrics.hasActiveMembership
              ? `${metrics.membershipDaysRemaining} days remaining`
              : 'Upgrade to VIP Care'}
          </p>
        </div>
      </div>

      {/* Grid: Upcoming Appointments & Active Orders */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* Upcoming Appointments Card */}
        <div className="bg-white rounded-3xl p-4 sm:p-6 border border-slate-200/80 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-600 flex-shrink-0" /> Upcoming Consultations
            </h2>
            <Link to="/user/appointments" className="text-xs font-semibold text-emerald-600 hover:underline">
              View All
            </Link>
          </div>

          {upcomingAppointments.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No upcoming appointments scheduled.
            </div>
          ) : (
            <div className="space-y-3">
              {upcomingAppointments.map((apt: any) => (
                <div
                  key={apt._id}
                  className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={apt.doctorId?.avatar || 'https://images.unsplash.com/photo-1594824813511-19d452093e9a?auto=format&fit=crop&q=80&w=150'}
                      alt={apt.doctorId?.name || 'Doctor'}
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = 'https://images.unsplash.com/photo-1594824813511-19d452093e9a?auto=format&fit=crop&q=80&w=150';
                      }}
                      className="w-10 h-10 rounded-xl object-cover flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <h4 className="font-bold text-slate-900 truncate">{apt.doctorId?.name}</h4>
                      <p className="text-[11px] text-slate-500 truncate">{apt.doctorId?.specialization}</p>
                      <span className="text-[10px] text-slate-400 block mt-0.5">
                        {apt.date} at {apt.timeSlot} ({apt.consultationType})
                      </span>
                    </div>
                  </div>

                  <div className="sm:text-right space-y-1 flex-shrink-0">
                    <StatusBadge status={apt.status} size="sm" />
                    {apt.meetingLink && apt.consultationType === 'VIDEO' && (
                      <a
                        href={apt.meetingLink}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 hover:underline"
                      >
                        <Video className="w-3 h-3" /> Join Room
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Orders Card */}
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-emerald-600" /> Recent Pharmacy Orders
            </h2>
            <Link to="/user/orders" className="text-xs font-semibold text-emerald-600 hover:underline">
              View All
            </Link>
          </div>

          {recentOrders.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No orders placed yet.
            </div>
          ) : (
            <div className="space-y-3">
              {recentOrders.map((ord: any) => {
                const isRozo = ord.payment?.provider === 'rozo';
                const pmt = ord.latestPayment;
                const pmtStatus = pmt?.status || ord.payment?.status;
                const sourceTx = pmt?.paymentTxHash || ord.payment?.paymentTxHash;
                const payoutTx = pmt?.settlementTxHash || ord.payment?.settlementTxHash;
                const usdcAmt = pmt?.paidUsdcAmount || pmt?.quotedUsdcAmount || ord.payment?.quotedUsdcAmount;
                const networkName = pmt?.blockchainNetwork || getChainDisplayName(pmt?.chainId || ord.payment?.chainId);
                const pmtDate = pmt?.paidAt || pmt?.verifiedAt || pmt?.paymentCreatedAt || ord.createdAt;

                return (
                  <Link
                    key={ord._id}
                    to={`/user/orders/${ord._id}`}
                    className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-2 text-xs hover:bg-slate-100/70 transition block"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">{ord.orderNumber}</span>
                          {isRozo ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100/80 text-emerald-800">
                              <Coins className="w-3 h-3" /> ROZO Pay
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/80 text-slate-700 uppercase">
                              {ord.payment?.provider || 'COD'}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 block mt-0.5">
                          {ord.items?.length || 0} items • {formatINR(ord.total)}
                          {isRozo && usdcAmt ? ` (${usdcAmt} USDC • ${networkName})` : ''}
                        </span>
                      </div>

                      <div className="text-right space-y-1">
                        <div className="flex items-center justify-end gap-1.5">
                          <StatusBadge status={ord.status} size="sm" />
                          {isRozo && pmtStatus && <StatusBadge status={pmtStatus} size="sm" />}
                        </div>
                        <span className="text-[10px] text-slate-400 block">
                          {new Date(pmtDate).toLocaleDateString()}
                        </span>
                      </div>
                    </div>

                    {isRozo && (sourceTx || payoutTx) && (
                      <div className="pt-1.5 border-t border-slate-200/70 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500 font-mono">
                        {sourceTx && <span>Pay-In: {sourceTx.slice(0, 10)}...{sourceTx.slice(-4)}</span>}
                        {payoutTx && <span className="text-emerald-700 font-semibold">Settlement: {payoutTx.slice(0, 10)}...{payoutTx.slice(-4)}</span>}
                      </div>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent ROZO Cryptocurrency Payment Records */}
      {recentPayments.length > 0 && (
        <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Coins className="w-4 h-4 text-emerald-600" /> ROZO Cryptocurrency Payments
            </h2>
            <Link to="/user/orders?paymentProvider=rozo" className="text-xs font-semibold text-emerald-600 hover:underline">
              View All Crypto Orders
            </Link>
          </div>

          <div className="space-y-3">
            {recentPayments.map((pmt: any) => {
              const ordObj = typeof pmt.orderId === 'object' && pmt.orderId !== null ? pmt.orderId : null;
              const orderIdStr = ordObj?._id || pmt.orderId;
              const orderStatus = ordObj?.status || 'PENDING_PAYMENT';
              const payinUrl = getBlockExplorerTxUrl(pmt.sourceChainId || pmt.chainId, pmt.paymentTxHash);
              const payoutUrl = getBlockExplorerTxUrl(pmt.chainId, pmt.settlementTxHash);

              return (
                <div
                  key={pmt._id}
                  className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-slate-900">
                        {ordObj?.orderNumber || pmt.orderNumber}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 inline-flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" /> ROZO Pay
                      </span>
                      <StatusBadge status={pmt.status} size="sm" />
                      <StatusBadge status={orderStatus} size="sm" />
                    </div>
                    <p className="text-slate-600">
                      <strong>{formatINR(pmt.originalAmountInr)}</strong> •{' '}
                      <strong className="text-emerald-700">
                        {pmt.paidUsdcAmount || pmt.quotedUsdcAmount} {pmt.tokenSymbol || 'USDC'}
                      </strong>{' '}
                      • Network: <strong>{pmt.blockchainNetwork} ({pmt.chainId})</strong> •{' '}
                      {new Date(pmt.paidAt || pmt.verifiedAt || pmt.paymentCreatedAt || pmt.createdAt).toLocaleString()}
                    </p>
                    {(pmt.paymentTxHash || pmt.settlementTxHash) && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono">
                        {pmt.paymentTxHash && payinUrl && (
                          <a href={payinUrl} target="_blank" rel="noreferrer" className="text-slate-600 hover:text-emerald-700 inline-flex items-center gap-1">
                            Source TX: {pmt.paymentTxHash.slice(0, 10)}...{pmt.paymentTxHash.slice(-6)} <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {pmt.settlementTxHash && payoutUrl && (
                          <a href={payoutUrl} target="_blank" rel="noreferrer" className="text-emerald-700 font-semibold hover:underline inline-flex items-center gap-1">
                            Settlement TX: {pmt.settlementTxHash.slice(0, 10)}...{pmt.settlementTxHash.slice(-6)} <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )}
                  </div>

                  {orderIdStr && (
                    <Link
                      to={`/user/orders/${orderIdStr}`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 font-bold text-emerald-700 transition flex-shrink-0"
                    >
                      View Order <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recent Prescriptions Preview */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200/80 shadow-sm space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-600" /> Recent Prescriptions
          </h2>
          <Link to="/user/prescriptions" className="text-xs font-semibold text-emerald-600 hover:underline">
            View All
          </Link>
        </div>

        {recentPrescriptions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No prescriptions uploaded yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {recentPrescriptions.map((rx: any) => (
              <Link
                key={rx._id}
                to={`/user/prescriptions/${rx._id}`}
                className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-2 hover:bg-slate-100/80 transition text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 truncate">
                    Patient: {rx.patientName}
                  </span>
                  <StatusBadge status={rx.status} size="sm" />
                </div>
                <p className="text-[11px] text-slate-500 line-clamp-1">
                  Doctor: {rx.doctorName || 'Not specified'}
                </p>
                <span className="text-[10px] text-slate-400 block">
                  {rx.files?.length || 0} file(s) attached
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
