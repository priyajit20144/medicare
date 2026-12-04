import React from 'react';
import { RozoPayButton } from '@rozoai/intent-pay';
import { TokenSymbol } from '@rozoai/intent-common/dist/token';
import { ShieldCheck, Lock, ArrowRight, Loader2 } from 'lucide-react';

/**
 * @param {object} props
 * @param {any} props.rozoPayload
 * @param {any} [props.selectedTokenSymbol]
 * @param {number[]} [props.preferredChains]
 * @param {boolean} [props.disabled]
 * @param {boolean} [props.isAttaching]
 * @param {(event: any) => void} [props.onPaymentStartedEvent]
 * @param {(event: any) => void} [props.onPaymentCompletedEvent]
 * @param {(event: any) => void} [props.onPayoutCompletedEvent]
 * @param {(event: any) => void} [props.onPaymentBouncedEvent]
 * @param {() => void} [props.onOpen]
 * @param {() => void} [props.onClose]
 */
export const RozoPaymentButton = ({
  rozoPayload,
  selectedTokenSymbol = TokenSymbol.USDC,
  preferredChains,
  disabled = false,
  isAttaching = false,
  onPaymentStartedEvent,
  onPaymentCompletedEvent,
  onPayoutCompletedEvent,
  onPaymentBouncedEvent,
  onOpen,
  onClose,
}) => {
  if (!rozoPayload || !rozoPayload.toAddress || !rozoPayload.toUnits) {
    return (
      <button
        type="button"
        disabled
        className="w-full py-3.5 px-4 rounded-2xl bg-slate-200 text-slate-500 font-bold text-sm flex items-center justify-center gap-2 cursor-not-allowed"
      >
        <Lock className="w-4 h-4" />
        <span>Generating Quote Parameters...</span>
      </button>
    );
  }

  const preferredSymbolList = selectedTokenSymbol
    ? [selectedTokenSymbol]
    : [TokenSymbol.USDC, TokenSymbol.USDT];

  const commonProps = {
    preferredSymbol: preferredSymbolList,
    ...(Array.isArray(preferredChains) && preferredChains.length > 0
      ? { preferredChains }
      : {}),
    closeOnSuccess: true,
    resetOnSuccess: false,
    showProcessingPayout: true,
    confirmationMessage: `Verifying settlement for order #${rozoPayload.orderId} with Medicare backend...`,
    onOpen: () => onOpen?.(),
    onClose: () => onClose?.(),
    onPaymentStarted: (event) => onPaymentStartedEvent?.(event),
    onPaymentCompleted: (event) => onPaymentCompletedEvent?.(event),
    onPayoutCompleted: (event) => onPayoutCompletedEvent?.(event),
    onPaymentBounced: (event) => onPaymentBouncedEvent?.(event),
  };

  const buttonPaymentProps = rozoPayload.rozoPaymentId
    ? {
        payId: rozoPayload.rozoPaymentId,
        ...commonProps,
      }
    : {
        appId: rozoPayload.appId,
        toChain: Number(rozoPayload.toChain),
        toAddress: rozoPayload.toAddress,
        toToken: rozoPayload.toToken,
        toUnits: String(rozoPayload.toUnits),
        intent: `Pay Medicare Order #${rozoPayload.orderId}`,
        externalId: rozoPayload.externalId,
        metadata: {
          orderNumber: rozoPayload.orderId,
          mongoOrderId: rozoPayload.externalId,
          quotedUsdcAmount: String(rozoPayload.toUnits),
        },
        ...commonProps,
      };

  const isButtonDisabled = disabled || isAttaching;

  return (
    <div className="space-y-2.5">
      <RozoPayButton.Custom {...buttonPaymentProps}>
        {({ show }) => (
          <button
            id="rozo-launch-pay-modal-btn"
            type="button"
            onClick={() => {
              if (!isButtonDisabled) {
                show();
              }
            }}
            disabled={isButtonDisabled}
            className="w-full py-3.5 sm:py-4 px-5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white font-extrabold text-sm shadow-md shadow-emerald-700/20 flex items-center justify-center gap-2.5 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isAttaching ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Registering Transaction With Backend...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4 text-emerald-200" />
                <span>
                  Pay {rozoPayload.toUnits} {rozoPayload.tokenSymbol || 'USDC'} via ROZO Pay
                </span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        )}
      </RozoPayButton.Custom>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1 font-medium">
          <Lock className="w-3 h-3 text-emerald-600" />
          Settlement: {rozoPayload.blockchainNetwork || 'Base'} ({rozoPayload.tokenSymbol || 'USDC'})
        </span>
        <span>•</span>
        <span>Paying with: {selectedTokenSymbol} (cross-chain or direct)</span>
      </div>
    </div>
  );
};
