import React, { useEffect, useState } from 'react';
import {
  Clock,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  ShieldCheck,
  Loader2,
  CheckCircle2,
  Activity,
} from 'lucide-react';
import { getBlockExplorerTxUrl, getChainDisplayName } from '../../config/rozo';
import { formatINR } from '../../utils/currency';

function formatCountdown(expiresAtIso) {
  if (!expiresAtIso) return null;
  const diffMs = new Date(expiresAtIso).getTime() - Date.now();
  if (diffMs <= 0) return '00:00';
  const totalSec = Math.floor(diffMs / 1000);
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

/**
 * @param {object} props
 * @param {any} props.payment
 * @param {string} [props.orderNumber]
 * @param {boolean} [props.isPolling]
 * @param {boolean} [props.isRefreshing]
 * @param {string | null} [props.verificationMessage]
 * @param {() => void} [props.onManualRefresh]
 */
export const PaymentStatus = ({
  payment,
  orderNumber,
  isPolling = false,
  isRefreshing = false,
  verificationMessage = null,
  onManualRefresh,
}) => {
  const [countdown, setCountdown] = useState(() => formatCountdown(payment?.quoteExpiresAt));
  const [copiedHash, setCopiedHash] = useState(null);

  useEffect(() => {
    setCountdown(formatCountdown(payment?.quoteExpiresAt));
    if (!payment?.quoteExpiresAt || payment?.status === 'PAID') return;
    const timer = setInterval(() => {
      setCountdown(formatCountdown(payment.quoteExpiresAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [payment?.quoteExpiresAt, payment?.status]);

  const handleCopy = async (label, value) => {
    if (!value || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedHash(label);
      setTimeout(() => setCopiedHash(null), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (!payment) return null;

  const isProcessing = payment.status === 'PROCESSING';
  const payinExplorerUrl = getBlockExplorerTxUrl(
    payment.sourceChainId || payment.chainId,
    payment.paymentTxHash
  );
  const settlementExplorerUrl = getBlockExplorerTxUrl(
    payment.chainId,
    payment.settlementTxHash
  );

  const stages = [
    {
      label: 'USDC Quote Locked',
      done: true,
      active: payment.status === 'PENDING',
    },
    {
      label: 'Pay-In Transaction',
      done: isProcessing || Boolean(payment.paymentTxHash),
      active: isProcessing && !payment.settlementTxHash,
    },
    {
      label: 'Base Settlement Verified',
      done: payment.status === 'PAID',
      active: isProcessing,
    },
  ];

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4 shadow-xs">
      {/* Header status row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${
              isProcessing
                ? 'bg-blue-50 text-blue-600'
                : 'bg-amber-50 text-amber-600'
            }`}
          >
            {isProcessing ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Clock className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">
                {isProcessing
                  ? 'Verifying Crypto Settlement with ROZO'
                  : 'Awaiting Wallet Payment Confirmation'}
              </h4>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                  isProcessing
                    ? 'bg-blue-50 text-blue-700 border border-blue-200'
                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
                {payment.status}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Order #{orderNumber || payment.orderNumber} • Backend polls ROZO settlement before order confirmation.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onManualRefresh?.()}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 transition disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          {isRefreshing ? 'Checking...' : 'Check Status'}
        </button>
      </div>

      {/* Verification Progress Stepper */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {stages.map((st, idx) => (
          <div
            key={idx}
            className={`rounded-xl px-3 py-2.5 border flex items-center gap-2 text-xs ${
              st.done
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                : st.active
                  ? 'bg-blue-50/70 border-blue-200 text-blue-900'
                  : 'bg-slate-50 border-slate-200 text-slate-500'
            }`}
          >
            {st.done ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            ) : st.active ? (
              <Loader2 className="w-4 h-4 text-blue-600 animate-spin flex-shrink-0" />
            ) : (
              <span className="w-4 h-4 rounded-full border border-slate-300 text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                {idx + 1}
              </span>
            )}
            <span className="font-bold truncate">{st.label}</span>
          </div>
        ))}
      </div>

      {/* Quote & Network Telemetry */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs bg-slate-50/80 border border-slate-200/80 rounded-xl p-3">
        <div>
          <span className="text-[10px] text-slate-500 font-semibold uppercase block">
            Order Amount
          </span>
          <span className="font-black text-slate-900">{formatINR(payment.originalAmountInr)}</span>
        </div>
        <div>
          <span className="text-[10px] text-slate-500 font-semibold uppercase block">
            Locked USDC Quote
          </span>
          <span className="font-black text-emerald-700">
            {payment.quotedUsdcAmount} {payment.tokenSymbol || 'USDC'}
          </span>
        </div>
        <div>
          <span className="text-[10px] text-slate-500 font-semibold uppercase block">
            Settlement Route
          </span>
          <span className="font-bold text-slate-800">
            {payment.blockchainNetwork || getChainDisplayName(payment.chainId)} ({payment.chainId})
          </span>
        </div>
        <div>
          <span className="text-[10px] text-slate-500 font-semibold uppercase block">
            Quote Timer
          </span>
          <span
            className={`font-mono font-bold ${
              countdown === '00:00' ? 'text-rose-600' : 'text-slate-800'
            }`}
          >
            {countdown || 'Active'}
          </span>
        </div>
      </div>

      {/* ROZO Payment ID & Transaction Hashes */}
      {(payment.rozoPaymentId || payment.paymentTxHash || payment.settlementTxHash) && (
        <div className="space-y-2 text-xs">
          {payment.rozoPaymentId && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 font-semibold">ROZO Payment ID:</span>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-slate-800 truncate max-w-[200px] sm:max-w-xs">
                  {payment.rozoPaymentId}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('rozoId', payment.rozoPaymentId)}
                  className="text-slate-400 hover:text-emerald-700"
                  title="Copy ROZO Payment ID"
                >
                  {copiedHash === 'rozoId' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          )}

          {payment.paymentTxHash && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 font-semibold">Pay-In TX Hash:</span>
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-slate-800 truncate max-w-[170px] sm:max-w-xs">
                  {payment.paymentTxHash}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('payin', payment.paymentTxHash)}
                  className="text-slate-400 hover:text-emerald-700"
                >
                  {copiedHash === 'payin' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                {payinExplorerUrl && (
                  <a
                    href={payinExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline font-bold"
                  >
                    Explorer <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}

          {payment.settlementTxHash && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50/60 border border-emerald-200">
              <span className="text-emerald-800 font-semibold">Settlement TX Hash:</span>
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-emerald-900 truncate max-w-[170px] sm:max-w-xs">
                  {payment.settlementTxHash}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy('payout', payment.settlementTxHash)}
                  className="text-emerald-600 hover:text-emerald-800"
                >
                  {copiedHash === 'payout' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                {settlementExplorerUrl && (
                  <a
                    href={settlementExplorerUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline font-bold"
                  >
                    BaseScan <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {verificationMessage && (
        <div className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-200 text-blue-800 text-[11px] flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 flex-shrink-0" />
          <span>{verificationMessage}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          Order confirmation unlocks strictly after verified server settlement.
        </span>
        {isPolling && (
          <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
            Live verification active
          </span>
        )}
      </div>
    </div>
  );
};
