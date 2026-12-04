import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { TokenSymbol } from '@rozoai/intent-common/dist/token';

const wagmiMockState: {
  address: string | undefined;
  isConnected: boolean;
  connector: { name: string } | undefined;
  chainId: number;
  connectors: Array<{ id: string; name: string }>;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  switchChain: ReturnType<typeof vi.fn>;
  connectError: { message: string } | null;
} = {
  address: undefined,
  isConnected: false,
  connector: undefined,
  chainId: 8453,
  connectors: [
    { id: 'metaMask', name: 'MetaMask' },
    { id: 'coinbaseWalletSDK', name: 'Coinbase Wallet' },
  ],
  connect: vi.fn(),
  disconnect: vi.fn(),
  switchChain: vi.fn(),
  connectError: null,
};

const showSpy = vi.fn();

vi.mock('wagmi', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useAccount: () => ({
      address: wagmiMockState.address,
      isConnected: wagmiMockState.isConnected,
      connector: wagmiMockState.connector,
    }),
    useChainId: () => wagmiMockState.chainId,
    useConnect: () => ({
      connectors: wagmiMockState.connectors,
      connect: wagmiMockState.connect,
      isPending: false,
      error: wagmiMockState.connectError,
    }),
    useDisconnect: () => ({ disconnect: wagmiMockState.disconnect }),
    useSwitchChain: () => ({ switchChain: wagmiMockState.switchChain, isPending: false }),
  };
});

vi.mock('@rozoai/intent-pay', () => {
  const RozoPayButtonCustom = ({ children }: any) =>
    children({ show: showSpy, hide: vi.fn() });
  const RozoPayButton: any = () => null;
  RozoPayButton.Custom = RozoPayButtonCustom;
  const RozoPayProvider = ({ children }: any) => React.createElement(React.Fragment, null, children);
  const getDefaultConfig = (cfg: any) => ({
    chains: [{ id: 8453, name: 'Base' }],
    transports: cfg.transports || {},
    ...cfg,
  });
  return {
    RozoPayButton,
    RozoPayProvider,
    getDefaultConfig,
    useRozoConnectStellar: () => ({
      isConnected: false,
      publicKey: undefined,
      disconnect: vi.fn(),
    }),
  };
});

const cartMockState = {
  items: [
    {
      medicineId: {
        _id: 'med_1',
        name: 'CardioCare Softgels',
        price: 600,
        discountPrice: 500,
        stock: 10,
        requiresPrescription: false,
        images: [],
      },
      quantity: 1,
      price: 600,
      discountPrice: 500,
    },
  ],
  summary: {
    itemCount: 1,
    subtotal: 600,
    discount: 100,
    deliveryFee: 49,
    tax: 25,
    total: 574,
    hasPrescriptionRequiredItems: false,
  },
  isLoading: false,
  clearCart: vi.fn(),
  fetchCart: vi.fn(),
  addToCart: vi.fn(),
};

vi.mock('../store/cartStore', () => ({
  useCartStore: () => cartMockState,
}));

import { createMedicareWagmiConfig } from '../config/rozoWagmi';
import { RozoWeb3Provider } from '../providers/RozoWeb3Provider';
import { WalletConnection } from '../components/payments/WalletConnection.jsx';
import { RozoPaymentButton } from '../components/payments/RozoPaymentButton.jsx';
import { RozoCheckout } from '../components/payments/RozoCheckout.jsx';
import { CheckoutPage } from '../pages/checkout/CheckoutPage';
import { UserOrdersPage } from '../pages/user/UserOrdersPage';
import { UserDashboardPage } from '../pages/user/UserDashboardPage';
import { AdminPaymentsPage } from '../pages/admin/AdminPaymentsPage';
import { useAuthStore } from '../store/authStore';

function findElements(
  node: any,
  predicate: (el: React.ReactElement<any>) => boolean
): React.ReactElement<any>[] {
  const results: React.ReactElement<any>[] = [];
  if (!node) return results;
  if (Array.isArray(node)) {
    for (const child of node) {
      results.push(...findElements(child, predicate));
    }
    return results;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) results.push(node);
    const children = (node.props as any)?.children;
    if (children) {
      results.push(...findElements(children, predicate));
    }
  }
  return results;
}

describe('ROZO Wallet Connection, SDK Modal Button & Mobile Responsive UI Suite', () => {
  beforeEach(() => {
    showSpy.mockReset();
    wagmiMockState.address = undefined;
    wagmiMockState.isConnected = false;
    wagmiMockState.connector = undefined;
    wagmiMockState.chainId = 8453;
    wagmiMockState.connectError = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  });

  it('configures Wagmi with Base (8453) and mounts RozoWeb3Provider around children cleanly', () => {
    const config = createMedicareWagmiConfig();
    expect(config).toBeTruthy();

    const qc = new QueryClient();
    const html = renderToStaticMarkup(
      React.createElement(RozoWeb3Provider, {
        queryClient: qc,
        children: React.createElement('div', { id: 'medicare-app-root' }, 'Medicare Child'),
      })
    );
    expect(html).toContain('medicare-app-root');
    expect(html).toContain('Medicare Child');
  });

  it('renders WalletConnection connector buttons, wrong-chain Base switch prompt, and connected state (#5)', () => {
    // 1. Disconnected: lists available wallet connectors + rejection error
    wagmiMockState.connectError = { message: 'User rejected wallet signature request' };
    const disconnectedHtml = renderToStaticMarkup(
      React.createElement(WalletConnection, { targetChainId: 8453 })
    );
    expect(disconnectedHtml).toContain('MetaMask');
    expect(disconnectedHtml).toContain('Coinbase Wallet');
    expect(disconnectedHtml).toContain('User rejected wallet signature request');
    expect(disconnectedHtml).toContain('WalletConnect, Coinbase, exchange transfer, or mobile QR');

    // 2. Connected on wrong network (Polygon 137) -> Switch to Base CTA
    wagmiMockState.isConnected = true;
    wagmiMockState.address = '0xabcdef1234567890abcdef1234567890abcdef12';
    wagmiMockState.connector = { name: 'MetaMask' };
    wagmiMockState.chainId = 137;
    wagmiMockState.connectError = null;
    const wrongChainHtml = renderToStaticMarkup(
      React.createElement(WalletConnection, { targetChainId: 8453 })
    );
    expect(wrongChainHtml).toContain('Switch to Base');
    expect(wrongChainHtml).toContain('Polygon (137)');
    expect(wrongChainHtml).toContain('Base (Chain ID 8453)');

    // 3. Connected on Base (8453) -> no switch warning, shows Disconnect CTA
    wagmiMockState.chainId = 8453;
    const baseHtml = renderToStaticMarkup(
      React.createElement(WalletConnection, { targetChainId: 8453 })
    );
    expect(baseHtml).toContain('0xabcd...ef12');
    expect(baseHtml).toContain('Base (8453)');
    expect(baseHtml).toContain('Disconnect');
    expect(baseHtml).not.toContain('Switch to Base');
  });

  it('wires RozoPaymentButton props cleanly, invokes SDK show() on click, and forwards lifecycle events (#6)', () => {
    const onPaymentStartedEvent = vi.fn();
    const onPaymentCompletedEvent = vi.fn();
    const onPayoutCompletedEvent = vi.fn();
    const onPaymentBouncedEvent = vi.fn();

    const loadingTree = RozoPaymentButton({ rozoPayload: null });
    expect(JSON.stringify(loadingTree)).toContain('Generating Quote Parameters');

    const tree = RozoPaymentButton({
      selectedTokenSymbol: TokenSymbol.USDT,
      preferredChains: [8453, 137],
      rozoPayload: {
        appId: 'rozoSandbox',
        rozoPaymentId: undefined,
        toChain: 8453,
        blockchainNetwork: 'Base',
        toToken: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        tokenSymbol: 'USDC',
        toAddress: '0x1111111111111111111111111111111111111111',
        toUnits: '12.352941',
        orderId: 'ORD-2026-888',
        externalId: 'mongo_ord_888',
      },
      onPaymentStartedEvent,
      onPaymentCompletedEvent,
      onPayoutCompletedEvent,
      onPaymentBouncedEvent,
    });

    const customNodes = findElements(
      tree,
      (el) => Boolean((el.props as any)?.toChain === 8453 && typeof (el.props as any)?.children === 'function')
    );
    expect(customNodes).toHaveLength(1);
    const customProps: any = customNodes[0].props;
    expect(customProps.appId).toBe('rozoSandbox');
    expect(customProps.toAddress).toBe('0x1111111111111111111111111111111111111111');
    expect(customProps.toUnits).toBe('12.352941');
    expect(customProps.externalId).toBe('mongo_ord_888');
    expect(customProps.preferredSymbol).toEqual([TokenSymbol.USDT]);
    expect(customProps.preferredChains).toEqual([8453, 137]);

    // Execute render prop & simulate button click -> calls SDK show()
    const renderedChild = customProps.children({ show: showSpy });
    expect(renderedChild.props.id).toBe('rozo-launch-pay-modal-btn');
    renderedChild.props.onClick();
    expect(showSpy).toHaveBeenCalledTimes(1);

    // Forward SDK lifecycle callbacks cleanly to parent backend-verification handlers
    const evStart = { paymentId: 'rozo_888', txHash: '0x123' };
    const evComp = { paymentId: 'rozo_888', txHash: '0x456' };
    const evBounce = { paymentId: 'rozo_888', reason: 'networkError' };
    customProps.onPaymentStarted(evStart);
    customProps.onPaymentCompleted(evComp);
    customProps.onPayoutCompleted(evComp);
    customProps.onPaymentBounced(evBounce);

    expect(onPaymentStartedEvent).toHaveBeenCalledWith(evStart);
    expect(onPaymentCompletedEvent).toHaveBeenCalledWith(evComp);
    expect(onPayoutCompletedEvent).toHaveBeenCalledWith(evComp);
    expect(onPaymentBouncedEvent).toHaveBeenCalledWith(evBounce);
  });

  it('preserves mobile-responsive grid, accordion, flex wrapping, and horizontal table scroll across Medicare + ROZO UIs (#28)', () => {
    const qc = new QueryClient();

    useAuthStore.setState({
      user: {
        _id: 'u_1',
        fullName: 'Aarav Sharma',
        email: 'aarav@medicare.health',
        phone: '+919876543210',
        role: 'USER',
        isActive: true,
      } as any,
      token: 'jwt_test',
      isAuthenticated: true,
      isLoading: false,
    });

    const checkoutHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(
          StaticRouter,
          { location: '/checkout' },
          React.createElement(CheckoutPage)
        )
      )
    );
    // Mobile accordion (< lg) + responsive single-to-two column checkout layout
    expect(checkoutHtml).toContain('lg:hidden');
    expect(checkoutHtml).toContain('Show order summary');
    expect(checkoutHtml).toContain('grid-cols-1 lg:grid-cols-12');

    const rozoCheckoutHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(
          StaticRouter,
          { location: '/checkout' },
          React.createElement(RozoCheckout, { totalInr: 574, items: [] })
        )
      )
    );
    expect(rozoCheckoutHtml).toContain('grid-cols-1 sm:grid-cols-2');
    expect(rozoCheckoutHtml).toContain('p-5 sm:p-6');

    const rozoOrderFixture = {
      _id: 'ord_resp_1',
      orderNumber: 'ORD-RESP-1',
      createdAt: '2026-12-04T10:00:00.000Z',
      total: 1050,
      status: 'PAID',
      items: [{ name: 'CardioCare Softgels', quantity: 2, price: 600, discountPrice: 500 }],
      payment: {
        provider: 'rozo',
        status: 'COMPLETED',
        rozoPaymentId: 'rozo_resp_1',
        blockchainNetwork: 'Base',
        chainId: 8453,
        quotedUsdcAmount: '12.352941',
        settlementTxHash: `0x${'c'.repeat(64)}`,
      },
      latestPayment: {
        _id: 'pay_resp_1',
        orderId: 'ord_resp_1',
        orderNumber: 'ORD-RESP-1',
        status: 'PAID',
        originalAmountInr: 1050,
        quotedUsdcAmount: '12.352941',
        paidUsdcAmount: '12.352941',
        tokenSymbol: 'USDC',
        blockchainNetwork: 'Base',
        chainId: 8453,
        paymentTxHash: `0x${'a'.repeat(64)}`,
        settlementTxHash: `0x${'c'.repeat(64)}`,
        paymentCreatedAt: '2026-12-04T10:00:00.000Z',
      },
    };

    qc.setQueryData(['myOrders', '', '', 1], {
      orders: [rozoOrderFixture],
      pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
    });

    const userOrdersHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(
          StaticRouter,
          { location: '/user/orders' },
          React.createElement(UserOrdersPage)
        )
      )
    );
    expect(userOrdersHtml).toContain('grid-cols-2 sm:grid-cols-3 lg:grid-cols-6');
    expect(userOrdersHtml).toContain('p-4 sm:p-6');

    qc.setQueryData(['userDashboardSummary'], {
      metrics: {
        totalOrders: 1,
        activeOrders: 1,
        totalPrescriptions: 0,
        pendingPrescriptions: 0,
        upcomingAppointmentsCount: 0,
        hasActiveMembership: false,
        membershipDaysRemaining: 0,
        unreadNotifications: 0,
        rozoPaymentsCount: 1,
      },
      recentOrders: [rozoOrderFixture],
      recentPayments: [rozoOrderFixture.latestPayment],
      recentPrescriptions: [],
      upcomingAppointments: [],
      activeMembership: null,
      upcomingCheckups: [],
    });

    const userDashboardHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(
          StaticRouter,
          { location: '/user/dashboard' },
          React.createElement(UserDashboardPage)
        )
      )
    );
    expect(userDashboardHtml).toContain('flex-col sm:flex-row');
    expect(userDashboardHtml).toContain('ROZO Cryptocurrency Payments');

    qc.setQueryData(['adminRozoPayments', 'ALL', '', '', '', 1], {
      payments: [
        {
          ...rozoOrderFixture.latestPayment,
          orderId: { _id: 'ord_resp_1', orderNumber: 'ORD-RESP-1', status: 'PAID', items: rozoOrderFixture.items },
          userId: { fullName: 'Aarav Sharma', email: 'aarav@medicare.health', phone: '+919876543210' },
          exchangeRateInrPerUsd: 85,
          attemptNumber: 1,
        },
      ],
      summary: {
        totalRecords: 1,
        paidCount: 1,
        paidInr: 1050,
        paidUsdc: 12.352941,
        pendingCount: 0,
        processingCount: 0,
        failedCount: 0,
        expiredCount: 0,
        refundedCount: 0,
      },
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });

    const adminHtml = renderToStaticMarkup(
      React.createElement(
        QueryClientProvider,
        { client: qc },
        React.createElement(
          StaticRouter,
          { location: '/admin/payments' },
          React.createElement(AdminPaymentsPage)
        )
      )
    );
    expect(adminHtml).toContain('overflow-x-auto');
    expect(adminHtml).toContain('min-w-[1100px]');
    expect(adminHtml).toContain('ORD-RESP-1');
  });
});
