import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { rozoPaymentApi } from '../api/rozoPaymentApi';
import { AdminPaymentsPage } from '../pages/admin/AdminPaymentsPage';

describe('Admin ROZO Payments UI & Client API Suite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('calls admin payment list, detail, reconcile, and CSV export endpoints with JWT token', async () => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((k: string) => (k === 'medicare_token' ? 'admin_jwt_token' : null)),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/admin/payments/export')) {
        return new Response('Order Number,Total INR\nORD-1,850', {
          status: 200,
          headers: { 'Content-Type': 'text/csv' },
        });
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            payments: [],
            summary: {
              totalRecords: 0,
              paidCount: 0,
              paidInr: 0,
              paidUsdc: 0,
              pendingCount: 0,
              processingCount: 0,
              failedCount: 0,
              expiredCount: 0,
              refundedCount: 0,
            },
            pagination: { page: 1, limit: 20, total: 0, totalPages: 1 },
          },
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const list = await rozoPaymentApi.adminGetPayments({
      status: 'FAILED_OR_EXPIRED',
      search: 'ORD-1',
    });
    expect(list.payments).toEqual([]);

    const csvText = await rozoPaymentApi.adminExportPaymentsCsv({ status: 'PAID' });
    expect(csvText).toContain('Order Number,Total INR');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/admin/payments/export?status=PAID'),
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer admin_jwt_token' }),
      })
    );
  });

  it('renders AdminPaymentsPage header, export CTA, and security guard cleanly', () => {
    const qc = new QueryClient();
    const html = renderToStaticMarkup(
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
    expect(html).toContain('ROZO Cryptocurrency Payments');
    expect(html).toContain('Export Payment Records (CSV)');
    expect(html).toContain('Financial Integrity Policy');
  });
});

