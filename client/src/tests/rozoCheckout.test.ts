import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { TokenSymbol } from '@rozoai/intent-common/dist/token';

vi.mock('wagmi', () => ({
  useAccount: () => ({
    address: '0x1234567890abcdef1234567890abcdef12345678',
    isConnected: true,
    connector: { name: 'MetaMask' },
  }),
  useChainId: () => 8453,
  useConnect: () => ({ connectors: [], connect: vi.fn(), isPending: false, error: null }),
  useDisconnect: () => ({ disconnect: vi.fn() }),
  useSwitchChain: () => ({ switchChain: vi.fn(), isPending: false }),
}));

vi.mock('@rozoai/intent-pay', () => {
  const RozoPayButtonCustom = ({ children }: any) => children({ show: vi.fn(), hide: vi.fn() });
  const RozoPayButton: any = () => null;
  RozoPayButton.Custom = RozoPayButtonCustom;
  return {
    RozoPayButton,
    useRozoConnectStellar: () => ({ isConnected: false, publicKey: undefined, disconnect: vi.fn() }),
  };
});

import {
  getBlockExplorerTxUrl,
  getChainDisplayName,
  getSupportedCryptoPaymentOptions,
} from '../config/rozo';
import { rozoPaymentApi } from '../api/rozoPaymentApi';
import { WalletConnection } from '../components/payments/WalletConnection.jsx';
import { RozoPaymentButton } from '../components/payments/RozoPaymentButton.jsx';
import { PaymentStatus } from '../components/payments/PaymentStatus.jsx';
import { PaymentSuccess } from '../components/payments/PaymentSuccess.jsx';
import { PaymentFailed } from '../components/payments/PaymentFailed.jsx';
import { RozoCheckout } from '../components/payments/RozoCheckout.jsx';
import { StatusBadge } from '../components/common/StatusBadge';

describe('ROZO Frontend Checkout Integration & Components', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('derives USDC, USDT, and merchant-allowlisted additional tokens strictly from SDK + merchant config', () => {
    const defaultOptions = getSupportedCryptoPaymentOptions(undefined, [{ symbol: 'USDC' }]);
    const defaultSymbols = defaultOptions.map((o) => o.symbol);
    expect(defaultSymbols).toContain(TokenSymbol.USDC);
    expect(defaultSymbols).toContain(TokenSymbol.USDT);
    expect(defaultSymbols).not.toContain(TokenSymbol.EURC);
    expect(defaultSymbols).not.toContain(TokenSymbol.USDT0);

    const extendedOptions = getSupportedCryptoPaymentOptions(undefined, [
      { symbol: 'USDC' },
      { symbol: 'EURC' },
    ]);
    expect(extendedOptions.map((o) => o.symbol)).toContain(TokenSymbol.EURC);

    // Restricting pay-in chains to Stellar-only (1500) excludes USDT if unsupported there
    const stellarOnly = getSupportedCryptoPaymentOptions([1500], [{ symbol: 'USDC' }]);
    expect(stellarOnly.map((o) => o.symbol)).toContain(TokenSymbol.USDC);
  });

  it('resolves Base chain name and explorer URLs accurately', () => {
    expect(getChainDisplayName(8453)).toBe('Base');
    expect(getBlockExplorerTxUrl(8453, '0xabc123')).toBe('https://basescan.org/tx/0xabc123');
    expect(getBlockExplorerTxUrl(137, '0xdef456')).toBe('https://polygonscan.com/tx/0xdef456');
  });

  it('calls authenticated backend create-order, attach, status, and retry ROZO endpoints cleanly', async () => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((k: string) => (k === 'medicare_token' ? 'jwt_test_token_123' : null)),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/payments/rozo/create-order')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              order: { _id: 'ord_1', orderNumber: 'ORD-2026-1001', total: 850, status: 'PENDING_PAYMENT' },
              payment: { _id: 'pay_1', status: 'PENDING', quotedUsdcAmount: '10.000000' },
              rozo: { appId: 'rozoSandbox', toChain: 8453, toUnits: '10.000000', tokenSymbol: 'USDC' },
            },
          }),
          { status: 201 }
        );
      }
      if (url.endsWith('/payments/rozo/attach')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              order: { _id: 'ord_1', status: 'PENDING_PAYMENT' },
              payment: { _id: 'pay_1', status: 'PROCESSING', rozoPaymentId: 'rozo_123' },
              rozoStatus: 'payment_payin_completed',
              fulfillmentTriggered: false,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/payments/rozo/status/ord_1')) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              orderId: 'ord_1',
              orderNumber: 'ORD-2026-1001',
              orderStatus: 'PAID',
              paymentStatus: 'PAID',
              isPaid: true,
              payment: {
                _id: 'pay_1',
                status: 'PAID',
                settlementTxHash: `0x${'a'.repeat(64)}`,
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            order: { _id: 'ord_1', status: 'PENDING_PAYMENT' },
            payment: { _id: 'pay_2', attemptNumber: 2, status: 'PENDING', quotedUsdcAmount: '10.050000' },
            rozo: { appId: 'rozoSandbox', attemptNumber: 2, toChain: 8453, toUnits: '10.050000' },
          },
        }),
        { status: 201 }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const created = await rozoPaymentApi.createOrder({
      shippingAddress: {
        fullName: 'Anita Roy',
        phone: '+919999999999',
        addressLine1: '12 Park St',
        city: 'Kolkata',
        state: 'WB',
        postalCode: '700016',
        country: 'India',
      },
      items: [{ medicineId: 'med_1', quantity: 1 }],
      idempotencyKey: 'idem_1',
    });
    expect(created.order.status).toBe('PENDING_PAYMENT');
    expect(created.rozo.toChain).toBe(8453);

    const attached = await rozoPaymentApi.attachPayment({
      orderId: 'ord_1',
      rozoPaymentId: 'rozo_123',
      paymentTxHash: '0xpayin',
    });
    expect(attached.payment.status).toBe('PROCESSING');
    expect(attached.fulfillmentTriggered).toBe(false);

    const statusRes = await rozoPaymentApi.getOrderStatus('ord_1', true);
    expect(statusRes.isPaid).toBe(true);
    expect(statusRes.paymentStatus).toBe('PAID');

    const retried = await rozoPaymentApi.retryOrderPayment('ord_1');
    expect(retried.payment.attemptNumber).toBe(2);

    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/payments/rozo/create-order'),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer jwt_test_token_123' }),
      })
    );
  });

  it('renders PaymentStatus, PaymentSuccess, and PaymentFailed cleanly with TX hashes and retry CTA', () => {
    const statusHtml = renderToStaticMarkup(
      React.createElement(PaymentStatus, {
        orderNumber: 'ORD-2026-501',
        isPolling: true,
        payment: {
          status: 'PROCESSING',
          orderNumber: 'ORD-2026-501',
          originalAmountInr: 850,
          quotedUsdcAmount: '10.000000',
          tokenSymbol: 'USDC',
          blockchainNetwork: 'Base',
          chainId: 8453,
          rozoPaymentId: 'rozo_tx_501',
          paymentTxHash: '0xpayin1234567890abcdef',
          quoteExpiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      })
    );
    expect(statusHtml).toContain('Verifying Crypto Settlement with ROZO');
    expect(statusHtml).toContain('10.000000 USDC');
    expect(statusHtml).toContain('0xpayin1234567890abcdef');

    const successHtml = renderToStaticMarkup(
      React.createElement(
        StaticRouter,
        { location: '/' },
        React.createElement(PaymentSuccess, {
          orderId: 'ord_501',
          orderNumber: 'ORD-2026-501',
          autoRedirectSeconds: 0,
          payment: {
            orderNumber: 'ORD-2026-501',
            originalAmountInr: 850,
            quotedUsdcAmount: '10.000000',
            paidUsdcAmount: '10.000000',
            tokenSymbol: 'USDC',
            blockchainNetwork: 'Base',
            chainId: 8453,
            settlementTxHash: '0xpayout9999999999abcdef',
            verifiedAt: '2026-12-04T09:00:00.000Z',
          },
        })
      )
    );
    expect(successHtml).toContain('Cryptocurrency Payment Confirmed!');
    expect(successHtml).toContain('0xpayout9999999999abcdef');
    expect(successHtml).toContain('/user/orders/ord_501?success=true');

    const failedHtml = renderToStaticMarkup(
      React.createElement(
        StaticRouter,
        { location: '/' },
        React.createElement(PaymentFailed, {
          orderId: 'ord_501',
          orderNumber: 'ORD-2026-501',
          payment: {
            orderNumber: 'ORD-2026-501',
            status: 'EXPIRED',
            originalAmountInr: 850,
            attemptNumber: 1,
          },
          onRetry: () => {},
        })
      )
    );
    expect(failedHtml).toContain('USDC Payment Quote Expired');
    expect(failedHtml).toContain('Generate Fresh Quote');

    const walletHtml = renderToStaticMarkup(
      React.createElement(WalletConnection, { targetChainId: 8453 })
    );
    expect(walletHtml).toContain('0x1234...5678');
    expect(walletHtml).toContain('Base (8453)');
    expect(walletHtml).toContain('Non-Custodial');

    const buttonHtml = renderToStaticMarkup(
      React.createElement(RozoPaymentButton, {
        selectedTokenSymbol: TokenSymbol.USDC,
        rozoPayload: {
          appId: 'rozoSandbox',
          rozoPaymentId: 'rozo_pay_btn_1',
          toChain: 8453,
          blockchainNetwork: 'Base',
          toToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
          tokenSymbol: 'USDC',
          toAddress: '0x1111111111111111111111111111111111111111',
          toUnits: '10.000000',
          orderId: 'ORD-2026-501',
          externalId: 'ord_501',
        },
      })
    );
    expect(buttonHtml).toContain('Pay 10.000000 USDC via ROZO Pay');

    const qc = new QueryClient();
    const checkoutHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(
          StaticRouter,
          { location: '/' },
          React.createElement(RozoCheckout, {
            totalInr: 850,
            items: [],
          })
        )
      )
    );
    expect(checkoutHtml).toContain('ROZO Cryptocurrency Checkout');
    expect(checkoutHtml).toContain('USDC (USD Coin)');
    expect(checkoutHtml).toContain('USDT (Tether)');
    expect(checkoutHtml).toContain('Base Network (ID 8453)');

    // Verify all 6 payment lifecycle statuses render distinctly in StatusBadge
    for (const status of ['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'EXPIRED', 'REFUNDED']) {
      const badgeHtml = renderToStaticMarkup(React.createElement(StatusBadge, { status }));
      expect(badgeHtml).toContain(status);
    }

    // Verify PaymentFailed hides retry CTA when backend does NOT allow retry (onRetry omitted)
    const nonRetryableHtml = renderToStaticMarkup(
      React.createElement(
        StaticRouter,
        { location: '/' },
        React.createElement(PaymentFailed, {
          orderId: 'ord_501',
          orderNumber: 'ORD-2026-501',
          payment: { status: 'FAILED', originalAmountInr: 850, attemptNumber: 1 },
        })
      )
    );
    expect(nonRetryableHtml).toContain('Retry disabled');
    expect(nonRetryableHtml).not.toContain('Generate Fresh Quote & Retry Payment');
  });
});

