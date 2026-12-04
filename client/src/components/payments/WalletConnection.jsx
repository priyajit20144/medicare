import React, { useMemo, useState } from 'react';
import { useAccount, useChainId, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { useRozoConnectStellar } from '@rozoai/intent-pay';
import {
  Wallet,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  LogOut,
  Shield,
  Copy,
  Check,
  Sparkles,
} from 'lucide-react';
import { getChainDisplayName } from '../../config/rozo';

function shortenAddress(addr) {
  if (!addr || addr.length < 12) return addr || '';
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

/**
 * @param {object} props
 * @param {number} [props.targetChainId]
 * @param {string} [props.className]
 */
export const WalletConnection = ({ targetChainId = 8453, className = '' }) => {
  const { address, isConnected, connector } = useAccount();
  const chainId = useChainId();
  const { connectors, connect, isPending: isConnecting, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();
  const stellar = useRozoConnectStellar();

  const [copied, setCopied] = useState(false);

  const uniqueConnectors = useMemo(() => {
    const seen = new Set();
    return (connectors || []).filter((item) => {
      const key = `${item.id}:${item.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [connectors]);

  const isOnTargetChain = chainId === targetChainId;

  const handleCopyAddress = async () => {
    const val = address || stellar?.publicKey;
    if (!val || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS or sandboxed context
    }
  };

  return (
    <div
      className={`rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center flex-shrink-0">
            <Wallet className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">
              Web3 Wallet Connection
            </h4>
            <p className="text-[11px] text-slate-500">
              Connect an EVM wallet or scan QR inside ROZO Pay (no private keys stored).
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[10px] font-bold text-slate-600">
          <Shield className="w-3 h-3 text-emerald-600" />
          Non-Custodial
        </span>
      </div>

      {isConnected && address ? (
        <div className="rounded-xl bg-white border border-emerald-200 p-3.5 space-y-2.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-bold text-slate-900">
                    {shortenAddress(address)}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyAddress}
                    className="p-1 text-slate-400 hover:text-emerald-700 transition"
                    title="Copy connected wallet address"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <span className="text-[11px] text-slate-500 block">
                  {connector?.name || 'Connected Wallet'} • Network:{' '}
                  <strong className={isOnTargetChain ? 'text-emerald-700' : 'text-amber-700'}>
                    {getChainDisplayName(chainId)} ({chainId})
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!isOnTargetChain && typeof switchChain === 'function' && (
                <button
                  type="button"
                  onClick={() => switchChain({ chainId: targetChainId })}
                  disabled={isSwitching}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold transition disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${isSwitching ? 'animate-spin' : ''}`} />
                  {isSwitching ? 'Switching...' : `Switch to ${getChainDisplayName(targetChainId)}`}
                </button>
              )}

              <button
                type="button"
                onClick={() => disconnect()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 text-[11px] font-bold transition"
              >
                <LogOut className="w-3 h-3" /> Disconnect
              </button>
            </div>
          </div>

          {!isOnTargetChain && (
            <p className="text-[11px] text-amber-700 bg-amber-50/70 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
              You can pay directly from {getChainDisplayName(chainId)} via ROZO cross-chain routing, or switch to{' '}
              {getChainDisplayName(targetChainId)} (Chain ID {targetChainId}) for lowest gas fees.
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {uniqueConnectors.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {uniqueConnectors.map((conn) => (
                <button
                  key={`${conn.id}-${conn.name}`}
                  type="button"
                  onClick={() => connect({ connector: conn })}
                  disabled={isConnecting}
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-xs font-bold text-slate-800 shadow-xs transition disabled:opacity-50"
                >
                  <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{conn.name}</span>
                </button>
              ))}
            </div>
          )}

          {stellar?.isConnected && stellar?.publicKey && (
            <div className="rounded-xl bg-white border border-emerald-200 p-3 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  Stellar Wallet Connected:{' '}
                  <strong className="font-mono">{shortenAddress(stellar.publicKey)}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => stellar.disconnect?.()}
                className="text-[11px] font-bold text-slate-600 hover:text-rose-600"
              >
                Disconnect
              </button>
            </div>
          )}

          {connectError && (
            <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>{connectError.message || 'Wallet connection was rejected or failed.'}</span>
            </div>
          )}

          <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
            <span>
              No browser extension? Click the ROZO Pay button below to pay via WalletConnect, Coinbase, exchange transfer, or mobile QR.
            </span>
          </p>
        </div>
      )}
    </div>
  );
};
