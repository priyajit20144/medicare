import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  ArrowRight,
  ExternalLink,
  Copy,
  Check,
  ShieldCheck,
  PackageCheck,
} from 'lucide-react';
import { getBlockExplorerTxUrl, getChainDisplayName } from '../../config/rozo';
import { formatINR } from '../../utils/currency';

/**
 * @param {object} props
 * @param {string} [props.orderId]
 * @param {string} [props.orderNumber]
 * @param {any} props.payment
 * @param {number} [props.autoRedirectSeconds]
 * @param {() => void} [props.onNavigateToOrder]
 */
export const PaymentSuccess = ({
  orderId,
  orderNumber,
  payment,
  autoRedirectSeconds = 5,
  onNavigateToOrder,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(autoRedirectSeconds);
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    if (!autoRedirectSeconds || autoRedirectSeconds <= 0 || !onNavigateToOrder) return;
    if (secondsLeft <= 0) {
      onNavigateToOrder();
      return;
    }
    const timer = setTimeout(() => setSecondsLeft((prev) => prev - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft, autoRedirectSeconds, onNavigateToOrder]);

  const handleCopy = async (key, val) => {
    if (!val || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const settlementTxHash = payment?.settlementTxHash || payment?.paymentTxHash;
  const explorerUrl = getBlockExplorerTxUrl(payment?.chainId || 8453, settlementTxHash);

  return (
    <div className="rounded-3xl border border-emerald-200 bg-gradient-to-br from-emerald-50/90 via-white to-white p-6 sm:p-8 shadow-sm space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="w-14 h-14 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-md shadow-emerald-600/20 flex-shrink-0">
          <CheckCircle2 className="w-8 h-8" />
        </div>
        <div className="space-y-1">
          <span className="inline-flex items-center gap-1 text-[11px] font-black uppercase tracking-wider text-emerald-700">
            <ShieldCheck className="w-3.5 h-3.5" /> Server Settlement Verified
          </span>
          <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
            Cryptocurrency Payment Confirmed!
          </h3>
          <p className="text-xs sm:text-sm text-slate-600">
            Order <strong className="text-slate-900">#{orderNumber || payment?.orderNumber}</strong> is now confirmed and queued for clinical pharmacy fulfillment.
          </p>
        </div>
      </div>

      {/* Verified Amounts & Network Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white border border-emerald-100 rounded-2xl p-4 text-xs">
        <div>
          <span className="text-[10px] font-bold uppercase text-slate-400 block">INR Order Total</span>
          <span className="text-sm font-black text-slate-900">
            {formatINR(payment?.originalAmountInr || 0)}
          </span>
        </div>
        <div>
          <span className="text-[10px] font-bold uppercase text-slate-400 block">Settled Amount</span>
          <span className="text-sm font-black text-emerald-700">
            {payment?.paidUsdcAmount || payment?.quotedUsdcAmount} {payment?.tokenSymbol || 'USDC'}
          </span>
        </div>
        <div>
          <span className="text-[10px] font-bold uppercase text-slate-400 block">Network & Verified At</span>
          <span className="font-bold text-slate-800 block">
            {payment?.blockchainNetwork || getChainDisplayName(payment?.chainId)} ({payment?.chainId || 8453})
          </span>
          {payment?.verifiedAt && (
            <span className="text-[10px] text-slate-400">
              {new Date(payment.verifiedAt).toLocaleString()}
            </span>
          )}
        </div>
      </div>

      {/* Settlement Hash Box */}
      {settlementTxHash && (
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 font-bold">Verified Settlement TX:</span>
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-slate-900 truncate max-w-[180px] sm:max-w-xs">
              {settlementTxHash}
            </span>
            <button
              type="button"
              onClick={() => handleCopy('settlement', settlementTxHash)}
              className="text-slate-400 hover:text-emerald-700"
              title="Copy transaction hash"
            >
              {copiedKey === 'settlement' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            {explorerUrl && (
              <a
                href={explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-emerald-700 hover:underline font-bold"
              >
                View TX <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Confirmation CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
          <PackageCheck className="w-4 h-4 text-emerald-600" />
          {autoRedirectSeconds > 0 && onNavigateToOrder ? (
            <span>Redirecting to order confirmation in {secondsLeft}s...</span>
          ) : (
            <span>Your prescription & order tracking dashboard is ready.</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {orderId && (
            <Link
              to={`/user/orders/${orderId}?success=true`}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-xs transition"
            >
              View Order Confirmation <ArrowRight className="w-4 h-4" />
            </Link>
          )}
          <Link
            to="/medicines"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition"
          >
            Continue Shopping
          </Link>
        </div>
      </div>
    </div>
  );
};
