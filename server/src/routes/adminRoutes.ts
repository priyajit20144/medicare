import { Router } from 'express';
import {
  getAnalyticsOverview,
  getUsersList,
  updateUserStatus,
  getPharmacistsList,
} from '../controllers/adminController';
import {
  blockManualAdminPaymentStatusOverride,
  exportAdminPaymentsCsv,
  getAdminPaymentDetail,
  getAdminPayments,
  reconcileAdminPaymentWithRozo,
} from '../controllers/adminPaymentController';
import { authenticate, requireRole } from '../middleware/auth';

const router = Router();

router.use(authenticate);
router.use(requireRole('ADMIN'));

router.get('/analytics/overview', getAnalyticsOverview);
router.get('/users', getUsersList);
router.patch('/users/:id/status', updateUserStatus);
router.get('/pharmacists', getPharmacistsList);

// Admin ROZO cryptocurrency payment management endpoints
router.get('/payments', getAdminPayments);
router.get('/payments/export', exportAdminPaymentsCsv);
router.get('/payments/:id', getAdminPaymentDetail);
router.post('/payments/:id/reconcile', reconcileAdminPaymentWithRozo);
router.patch('/payments/:id/status', blockManualAdminPaymentStatusOverride);

export default router;
