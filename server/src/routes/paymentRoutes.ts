import { Router, Request, Response } from 'express';
import { getPublicRozoConfig } from '../config/rozo';
import {
  attachRozoPayment,
  createRozoOrder,
  getRozoOrderStatus,
  getRozoPaymentHistory,
  reconcileExpiredEndpoint,
  retryRozoOrderPayment,
} from '../controllers/rozoPaymentController';
import { authenticate, requireRole } from '../middleware/auth';
import { sendSuccess } from '../utils/response';

const router = Router();

/**
 * GET /api/payments/rozo/config
 * Returns non-secret merchant settlement routes and public ROZO configuration.
 */
router.get('/rozo/config', (_req: Request, res: Response) => {
  sendSuccess(res, getPublicRozoConfig());
});

/**
 * Authenticated customer ROZO payment endpoints (reuses existing JWT middleware)
 */
router.post('/rozo/create-order', authenticate, createRozoOrder);
router.post('/rozo/attach', authenticate, attachRozoPayment);
router.post('/rozo/retry/:orderId', authenticate, retryRozoOrderPayment);
router.get('/rozo/status/:orderId', authenticate, getRozoOrderStatus);
router.get('/rozo/history', authenticate, getRozoPaymentHistory);

/**
 * Admin expired quote reconciliation endpoint
 */
router.post('/rozo/reconcile-expired', authenticate, requireRole('ADMIN'), reconcileExpiredEndpoint);

export default router;
