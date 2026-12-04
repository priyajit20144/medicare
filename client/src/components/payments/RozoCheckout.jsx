import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAccount } from 'wagmi';
import { TokenSymbol } from '@rozoai/intent-common/dist/token';
import {
  ShieldCheck,
  Coins,
  AlertCircle,
  Loader2,
  ArrowRight,
  Lock,
  Sparkles,
  Check,
} from 'lucide-react';
import { rozoPaymentApi } from '../../api/rozoPaymentApi';
import {
  ROZO_DEFAULT_SETTLEMENT_CHAIN_ID,
  getSupportedCryptoPaymentOptions,
  rozoClientConfig,
} from '../../config/rozo';
import { formatINR } from '../../utils/currency';
import { WalletConnection } from './WalletConnection.jsx';
import { RozoPaymentButton } from './RozoPaymentButton.jsx';
import { PaymentStatus } from './PaymentStatus.jsx';
import { PaymentSuccess } from './PaymentSuccess.jsx';
import { PaymentFailed } from './PaymentFailed.jsx';

function buildIdempotencyKey(items, shippingAddress) {
  const sig = `${items?.length || 0}:${shippingAddress?.postalCode || ''}:${Date.now()}`;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `medicare-rozo-${crypto.randomUUID()}`;
  }
  return `medicare-rozo-${sig}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * @param {object} props
 * @param {any} [props.shippingAddress]
 * @param {string} [props.prescriptionId]
 * @param {string} [props.notes]
 * @param {any[]} [props.items]
 * @param {number} [props.totalInr]
 * @param {any} [props.existingOrder]
 * @param {any} [props.existingPayment]
 * @param {boolean} [props.canRetryFromBackend]
 * @param {() => boolean} [props.onValidateBeforeCreate]
 * @param {(order: any) => void} [props.onOrderCreated]
 * @param {(orderId: string) => any} [props.onPaymentVerifiedSuccess]
 * @param {() => void} [props.onSwitchPaymentMethod]
 */
export const RozoCheckout = ({
  shippingAddress,
  prescriptionId,
  notes,
  items = [],
  totalInr = 0,
  existingOrder = null,
  existingPayment = null,
  canRetryFromBackend,
  onValidateBeforeCreate,
  onOrderCreated,
  onPaymentVerifiedSuccess,
  onSwitchPaymentMethod,
}) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { address: connectedWalletAddress } = useAccount();

  const { data: publicConfig } = useQuery({
    queryKey: ['rozoPublicConfig'],
    queryFn: () => rozoPaymentApi.getConfig(),
    staleTime: 60_000,
  });

  const paymentTokenOptions = useMemo(() => {
    return getSupportedCryptoPaymentOptions(
      publicConfig?.allowedPayinChainIds ?? rozoClientConfig.allowedPayinChains,
      publicConfig?.allowedSettlementRoutes ?? rozoClientConfig.allowedSettlementRoutes
    );
  }, [publicConfig]);

  const [selectedTokenSymbol, setSelectedTokenSymbol] = useState(TokenSymbol.USDC);
  const [activeOrder, setActiveOrder] = useState(existingOrder);
  const [activePayment, setActivePayment] = useState(existingPayment);
  const [rozoInit, setRozoInit] = useState(null);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [pollingActive, setPollingActive] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [backendRetryAllowed, setBackendRetryAllowed] = useState(
    Boolean(canRetryFromBackend ?? existingOrder?.canRetryPayment)
  );
  const [verificationNote, setVerificationNote] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const verifiedHandledRef = useRef(false);
  const idempotencyKeyRef = useRef(null);

  useEffect(() => {
    if (!paymentTokenOptions.some((o) => o.symbol === selectedTokenSymbol) && paymentTokenOptions[0]) {
      setSelectedTokenSymbol(paymentTokenOptions[0].symbol);
    }
  }, [paymentTokenOptions, selectedTokenSymbol]);

  // Synchronize externally loaded unpaid order/payment (e.g. from UserOrderDetailPage)
  useEffect(() => {
    if (canRetryFromBackend !== undefined) {
      setBackendRetryAllowed(Boolean(canRetryFromBackend));
    } else if (existingOrder?.canRetryPayment !== undefined) {
      setBackendRetryAllowed(Boolean(existingOrder.canRetryPayment));
    }
    if (existingOrder) setActiveOrder(existingOrder);
    if (existingPayment) {
      setActivePayment(existingPayment);
      setRozoInit({
        appId: existingPayment.rozoAppId || publicConfig?.appId || rozoClientConfig.appId,
        rozoPaymentId: existingPayment.rozoPaymentId || null,
        payinDepositAddress: existingPayment.payinDepositAddress || null,
        initializationMode: existingPayment.rozoPaymentId ? 'rozo_api' : 'sdk_client_init',
        attemptNumber: existingPayment.attemptNumber || 1,
        toChain: existingPayment.chainId || ROZO_DEFAULT_SETTLEMENT_CHAIN_ID,
        blockchainNetwork: existingPayment.blockchainNetwork || 'Base',
        toToken: existingPayment.tokenContractAddress,
        tokenSymbol: existingPayment.tokenSymbol || 'USDC',
        toAddress: existingPayment.receivingWalletAddress,
        toUnits: existingPayment.quotedUsdcAmount,
        originalAmountInr: existingPayment.originalAmountInr,
        exchangeRateInrPerUsd: existingPayment.exchangeRateInrPerUsd,
        rateSource: existingPayment.rateSource,
        quoteExpiresAt: existingPayment.quoteExpiresAt,
        externalId: existingOrder?._id || existingPayment.orderId,
        orderId: existingOrder?.orderNumber || existingPayment.orderNumber,
      });
      if (['PROCESSING', 'PENDING'].includes(existingPayment.status) && existingPayment.rozoPaymentId) {
        setPollingActive(true);
      }
    }
  }, [existingOrder, existingPayment, publicConfig?.appId]);

  const handleVerifiedPaid = useCallback(
    async (orderIdToFinalize) => {
      if (verifiedHandledRef.current) return;
      verifiedHandledRef.current = true;
      setPollingActive(false);
      queryClient.invalidateQueries({ queryKey: ['myOrders'] });
      queryClient.invalidateQueries({ queryKey: ['userDashboardSummary'] });
      queryClient.invalidateQueries({ queryKey: ['orderDetail', orderIdToFinalize] });
      await onPaymentVerifiedSuccess?.(orderIdToFinalize);
    },
    [onPaymentVerifiedSuccess, queryClient]
  );

  const pollBackendStatus = useCallback(
    async (targetOrderId, showSpinner = false) => {
      if (!targetOrderId) return;
      if (showSpinner) setRefreshingStatus(true);
      try {
        const res = await rozoPaymentApi.getOrderStatus(targetOrderId, true);
        setBackendRetryAllowed(Boolean(res.canRetryPayment));
        if (res.payment) {
          setActivePayment(res.payment);
        }
        setActiveOrder((prev) =>
          prev
            ? {
                ...prev,
                status: res.orderStatus,
                fulfillment: res.fulfillment || prev.fulfillment,
              }
            : prev
        );

        if (res.isPaid || res.paymentStatus === 'PAID') {
          await handleVerifiedPaid(targetOrderId);
        } else if (['FAILED', 'EXPIRED', 'REFUNDED'].includes(res.paymentStatus)) {
          setPollingActive(false);
        }
      } catch (err) {
        if (showSpinner) {
          setErrorMsg(err?.message || 'Unable to reach verification server. Will retry cleanly.');
        }
      } finally {
        if (showSpinner) setRefreshingStatus(false);
      }
    },
    [handleVerifiedPaid]
  );

  // Authenticated backend polling loop (every 3s while PROCESSING / awaiting settlement)
  useEffect(() => {
    if (!pollingActive || !activeOrder?._id) return;
    const status = activePayment?.status;
    if (status && ['PAID', 'FAILED', 'EXPIRED', 'REFUNDED'].includes(status)) {
      setPollingActive(false);
      return;
    }

    const interval = setInterval(() => {
      pollBackendStatus(activeOrder._id, false);
    }, 3000);

    return () => clearInterval(interval);
  }, [pollingActive, activeOrder?._id, activePayment?.status, pollBackendStatus]);

  const handleCreateOrder = async () => {
    setErrorMsg('');
    if (onValidateBeforeCreate && !onValidateBeforeCreate()) {
      return;
    }

    setCreatingOrder(true);
    try {
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = buildIdempotencyKey(items, shippingAddress);
      }

      const payloadItems = items.map((i) => {
        const med =
          typeof i.medicineId === 'object' && i.medicineId !== null
            ? i.medicineId
            : i.product || i;
        return {
          medicineId: String(med?._id || med?.id || med?.slug),
          quantity: Number(i.quantity || 1),
        };
      });

      const defaultSettlement =
        publicConfig?.settlementRoute || rozoClientConfig.settlementRoute;

      const created = await rozoPaymentApi.createOrder({
        shippingAddress,
        prescriptionId: prescriptionId || undefined,
        notes,
        items: payloadItems,
        idempotencyKey: idempotencyKeyRef.current,
        settlementChainId: defaultSettlement.chainId,
        settlementTokenAddress: defaultSettlement.tokenAddress,
      });

      verifiedHandledRef.current = false;
      setActiveOrder(created.order);
      setActivePayment(created.payment);
      setRozoInit(created.rozo);
      setVerificationNote(
        created.idempotentReplay
          ? 'Restored your active locked USDC quote.'
          : 'Authoritative backend order & USDC quote locked for 15 minutes.'
      );
      onOrderCreated?.(created.order);

      if (created.payment?.rozoPaymentId) {
        setPollingActive(true);
      }
    } catch (err) {
      idempotencyKeyRef.current = null;
      setErrorMsg(err?.message || 'Failed to create ROZO cryptocurrency order.');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleAttachFromSdkEvent = useCallback(
    async (event, eventKind) => {
      const orderIdToVerify = activeOrder?._id;
      const resolvedRozoId = String(
        event?.rozoPaymentId || event?.paymentId || rozoInit?.rozoPaymentId || ''
      ).trim();

      const txHash =
        event?.payoutTx?.hash ||
        event?.paymentTx?.hash ||
        event?.txHash ||
        undefined;

      const payerWallet =
        event?.payerAddress || connectedWalletAddress || undefined;

      if (!orderIdToVerify) return;

      if (eventKind === 'bounced') {
        setVerificationNote(
          'Provider signaled payment_bounced; independently verifying with ROZO backend before changing status...'
        );
      } else if (eventKind === 'started') {
        setVerificationNote(
          'Transaction broadcast detected; registering ROZO payment ID & verifying on-chain settlement...'
        );
      } else {
        setVerificationNote(
          'ROZO flow submitted; awaiting backend confirmation of final Base USDC settlement...'
        );
      }

      // Immediately move local UI to PROCESSING/polling & never treat SDK callback as proof of PAID!
      setPollingActive(true);

      if (!resolvedRozoId) {
        await pollBackendStatus(orderIdToVerify, true);
        return;
      }

      setAttaching(true);
      setErrorMsg('');
      try {
        const attached = await rozoPaymentApi.attachPayment({
          orderId: orderIdToVerify,
          rozoPaymentId: resolvedRozoId,
          paymentTxHash: txHash,
          payerWalletAddress: payerWallet,
        });

        if (attached.payment) setActivePayment(attached.payment);
        if (attached.order) setActiveOrder(attached.order);
        setRozoInit((prev) =>
          prev ? { ...prev, rozoPaymentId: resolvedRozoId } : prev
        );

        if (attached.payment?.status === 'PAID') {
          setBackendRetryAllowed(false);
          await handleVerifiedPaid(orderIdToVerify);
        } else if (['FAILED', 'EXPIRED'].includes(attached.payment?.status)) {
          setPollingActive(false);
          await pollBackendStatus(orderIdToVerify, false);
        }
      } catch (err) {
        setErrorMsg(
          err?.message ||
            'Could not verify ROZO payment yet; automatic status polling will keep checking.'
        );
      } finally {
        setAttaching(false);
      }
    },
    [
      activeOrder?._id,
      rozoInit?.rozoPaymentId,
      connectedWalletAddress,
      pollBackendStatus,
      handleVerifiedPaid,
    ]
  );

  const handleRetryQuote = async () => {
    if (!activeOrder?._id || !backendRetryAllowed) return;
    setRetrying(true);
    setErrorMsg('');
    try {
      const retried = await rozoPaymentApi.retryOrderPayment(activeOrder._id);
      verifiedHandledRef.current = false;
      setBackendRetryAllowed(false);
      setActiveOrder(retried.order);
      setActivePayment(retried.payment);
      setRozoInit(retried.rozo);
      setVerificationNote(
        `Fresh USDC quote #${retried.payment?.attemptNumber || 2} locked for 15 minutes.`
      );
      if (retried.payment?.rozoPaymentId) {
        setPollingActive(true);
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Unable to generate a fresh retry quote.');
    } finally {
      setRetrying(false);
    }
  };

  const navigateToOrderConfirmation = useCallback(() => {
    if (activeOrder?._id) {
      navigate(`/user/orders/${activeOrder._id}?success=true`);
    }
  }, [activeOrder?._id, navigate]);

  const settlementChainId =
    rozoInit?.toChain ||
    publicConfig?.settlementRoute?.chainId ||
    ROZO_DEFAULT_SETTLEMENT_CHAIN_ID;
  const settlementSymbol =
    rozoInit?.tokenSymbol || publicConfig?.settlementRoute?.symbol || 'USDC';
  const isMerchantConfigured = publicConfig ? publicConfig.configured : true;

  // 1. Terminal Verified Success View
  if (activePayment?.status === 'PAID') {
    return (
      <PaymentSuccess
        orderId={activeOrder?._id}
        orderNumber={activeOrder?.orderNumber}
        payment={activePayment}
        autoRedirectSeconds={5}
        onNavigateToOrder={navigateToOrderConfirmation}
      />
    );
  }

  // 2. Terminal Failed / Expired View with backend-gated Retry
  if (activePayment && ['FAILED', 'EXPIRED'].includes(activePayment.status)) {
    return (
      <div className="space-y-4">
        <PaymentFailed
          orderId={activeOrder?._id}
          orderNumber={activeOrder?.orderNumber}
          payment={activePayment}
          errorMessage={errorMsg || activePayment.failureReason}
          isRetrying={retrying}
          onRetry={backendRetryAllowed ? handleRetryQuote : undefined}
          onSwitchPaymentMethod={onSwitchPaymentMethod}
        />
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-emerald-200/90 bg-white p-5 sm:p-6 shadow-xs space-y-5">
      {/* Crypto Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center flex-shrink-0">
            <Coins className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
              ROZO Cryptocurrency Checkout
            </h3>
            <p className="text-[11px] text-slate-500">
              Official multi-chain stablecoin settlement to Base {settlementSymbol} (Chain ID {settlementChainId}).
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          Verified Backend Settlement
        </span>
      </div>

      {!isMerchantConfigured && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-600" />
          <div>
            <strong className="block">Merchant Receiving Wallet Required</strong>
            <span>
              The backend `ROZO_MERCHANT_WALLET` environment setting is not configured yet. Configure the settlement wallet on the server or select COD / Test Mode.
            </span>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-start gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Selectable Payment Tokens (USDC, USDT, + merchant-enabled tokens only) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-extrabold text-slate-900">
            Select Crypto Payment Asset
          </span>
          <span className="text-[11px] text-slate-500 font-medium">
            Merchant receives: Base {settlementSymbol} (8453)
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {paymentTokenOptions.map((opt) => {
            const selected = selectedTokenSymbol === opt.symbol;
            return (
              <button
                key={opt.symbol}
                type="button"
                onClick={() => setSelectedTokenSymbol(opt.symbol)}
                className={`text-left p-3.5 rounded-2xl border transition flex items-start gap-3 ${
                  selected
                    ? 'border-emerald-600 bg-emerald-50/60 ring-2 ring-emerald-500/20'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full border flex items-center justify-center flex-shrink-0 mt-0.5 ${
                    selected
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {selected && <Check className="w-3 h-3" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-extrabold text-slate-900">{opt.label}</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600">
                      {opt.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    {opt.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step A: No pending backend order/quote yet -> request authoritative INR -> USDC quote */}
      {!activeOrder || !rozoInit ? (
        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-slate-500 font-semibold block">Cart Estimate</span>
              <span className="text-base font-black text-slate-900">{formatINR(totalInr)}</span>
            </div>
            <div className="text-right">
              <span className="text-slate-500 font-semibold block">Settlement Route</span>
              <span className="text-xs font-extrabold text-emerald-700 inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" /> Base Network (ID {settlementChainId}) • {settlementSymbol}
              </span>
            </div>
          </div>

          <button
            id="rozo-create-quote-btn"
            type="button"
            onClick={handleCreateOrder}
            disabled={creatingOrder || !isMerchantConfigured}
            className="w-full py-3.5 px-4 rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold text-sm shadow-sm flex items-center justify-center gap-2 transition disabled:opacity-50"
          >
            {creatingOrder ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Calculating Authoritative Total & Locking USDC Quote...</span>
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                <span>Create Pending Order & Lock Fixed USDC Quote</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>

          <p className="text-[11px] text-slate-500 text-center">
            Exact INR totals and live USD/INR exchange rates are computed securely by the MEDICARE server before payment begins.
          </p>
        </div>
      ) : (
        /* Step B: Backend order & fixed USDC quote ready -> wallet + ROZO button + status polling */
        <div className="space-y-4">
          {/* Quote Lock Summary */}
          <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase text-emerald-700 block">
                Locked Server Quote • Order #{activeOrder.orderNumber}
              </span>
              <div className="flex flex-wrap items-baseline gap-2 mt-0.5">
                <span className="text-xl font-black text-slate-900">
                  {rozoInit.toUnits} {rozoInit.tokenSymbol || 'USDC'}
                </span>
                <span className="text-xs font-bold text-slate-600">
                  ({formatINR(rozoInit.originalAmountInr)})
                </span>
              </div>
              <span className="text-[11px] text-slate-500">
                Rate locked: 1 USD = ₹{Number(rozoInit.exchangeRateInrPerUsd || 0).toFixed(2)} • Settling on{' '}
                {rozoInit.blockchainNetwork || 'Base'} ({rozoInit.toChain})
              </span>
            </div>

            <span className="px-3 py-1 rounded-xl bg-white border border-emerald-200 text-emerald-800 text-xs font-extrabold">
              Attempt #{rozoInit.attemptNumber || 1}
            </span>
          </div>

          <WalletConnection targetChainId={settlementChainId} />

          <RozoPaymentButton
            rozoPayload={rozoInit}
            selectedTokenSymbol={selectedTokenSymbol}
            preferredChains={publicConfig?.allowedPayinChainIds ?? rozoClientConfig.allowedPayinChains}
            isAttaching={attaching}
            onPaymentStartedEvent={(evt) => handleAttachFromSdkEvent(evt, 'started')}
            onPaymentCompletedEvent={(evt) => handleAttachFromSdkEvent(evt, 'completed')}
            onPayoutCompletedEvent={(evt) => handleAttachFromSdkEvent(evt, 'payout')}
            onPaymentBouncedEvent={(evt) => handleAttachFromSdkEvent(evt, 'bounced')}
          />

          <PaymentStatus
            payment={activePayment}
            orderNumber={activeOrder.orderNumber}
            isPolling={pollingActive}
            isRefreshing={refreshingStatus}
            verificationMessage={verificationNote}
            onManualRefresh={() => pollBackendStatus(activeOrder._id, true)}
          />
        </div>
      )}
    </div>
  );
};
