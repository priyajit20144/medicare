import React from 'react';
import { Link } from 'react-router-dom';
import { XCircle, RefreshCw, AlertTriangle, ArrowRight, Loader2 } from 'lucide-react';
import { formatINR } from '../../utils/currency';

/**
 * @param {object} props
 * @param {string} [props.orderId]
 * @param {string} [props.orderNumber]
 * @param {any} props.payment
 * @param {string} [props.errorMessage]
 * @param {boolean} [props.isRetrying]
 * @param {() => void} [props.onRetry]
 * @param {() => void} [props.onSwitchPaymentMethod]
 */
export const PaymentFailed = ({
  orderId,
  orderNumber,
  payment,
  errorMessage,
  isRetrying = false,
  onRetry,
  onSwitchPaymentMethod,
}) => {
  const isExpired = payment?.status === 'EXPIRED';

  return (
    <div className="rounded-3xl border border-rose-200 bg-rose-50/50 p-5 sm:p-7 space-y-4">
      <div className="flex items-start gap-3.5">
        <div className="w-11 h-11 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center flex-shrink-0">
          {isExpired ? (
            <AlertTriangle className="w-6 h-6" />
          ) : (
            <XCircle className="w-6 h-6" />
          )}
        </div>
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm sm:text-base font-black text-slate-900">
              {isExpired
                ? 'USDC Payment Quote Expired'
                : 'Crypto Payment Could Not Complete'}
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-rose-100 text-rose-800 border border-rose-200">
              {payment?.status || 'FAILED'}
            </span>
          </div>

          <p className="text-xs text-slate-700 leading-relaxed">
            {errorMessage ||
              payment?.failureReason ||
              (isExpired
                ? 'Your 15-minute locked USDC exchange rate quote timed out before verified settlement. Generate a fresh quote to complete this order.'
                : 'The transaction could not be finalized or verified on-chain. Your order remains saved and no fulfillment occurred.')}
          </p>
        </div>
      </div>

      {payment && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 bg-white border border-rose-100 rounded-2xl p-3 text-xs">
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase block">Order Ref</span>
            <span className="font-extrabold text-slate-900">
              #{orderNumber || payment.orderNumber}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase block">Order Total</span>
            <span className="font-bold text-slate-900">
              {formatINR(payment.originalAmountInr || 0)}
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 font-bold uppercase block">Attempt</span>
            <span className="font-bold text-slate-700">#{payment.attemptNumber || 1}</span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        {onRetry ? (
          <button
            id="rozo-retry-quote-btn"
            type="button"
            onClick={() => onRetry()}
            disabled={isRetrying}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold shadow-xs transition disabled:opacity-50"
          >
            {isRetrying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Locking Fresh Quote...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-4 h-4" />
                <span>Generate Fresh Quote & Retry Payment</span>
              </>
            )}
          </button>
        ) : (
          <span className="text-[11px] font-semibold text-rose-700 bg-white border border-rose-200 rounded-xl px-3 py-2">
            Retry disabled: backend verification indicates this payment attempt is not currently retryable.
          </span>
        )}

        {onSwitchPaymentMethod && (
          <button
            type="button"
            onClick={() => onSwitchPaymentMethod()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold transition"
          >
            Choose Another Method
          </button>
        )}

        {orderId && (
          <Link
            to={`/user/orders/${orderId}`}
            className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-emerald-700 ml-auto"
          >
            Open Order Details <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        )}
      </div>
    </div>
  );
};
