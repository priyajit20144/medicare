import { Router } from 'express';
import mongoose from 'mongoose';
import { getUserDashboardSummary } from '../controllers/userDashboardController';
import { Address } from '../models/Address';
import { authenticate } from '../middleware/auth';
import { sendSuccess, sendError } from '../utils/response';

const router = Router();

router.use(authenticate);

router.get('/dashboard-summary', getUserDashboardSummary);

// User addresses
router.get('/addresses', async (req, res, next) => {
  try {
    const addresses = await Address.find({ userId: req.user!._id }).sort({ isDefault: -1, createdAt: -1 });
    sendSuccess(res, addresses);
  } catch (e) {
    next(e);
  }
});

router.post('/addresses', async (req, res, next) => {
  try {
    const { fullName, phone, addressLine1, addressLine2, city, state, postalCode, country, isDefault, addressType } = req.body;
    if (!fullName || !phone || !addressLine1 || !city || !state || !postalCode) {
      sendError(res, 'Full name, phone, street address, city, state, and postal code are required.', 400);
      return;
    }
    if (isDefault) {
      await Address.updateMany({ userId: req.user!._id }, { isDefault: false });
    }
    const address = await Address.create({
      userId: req.user!._id,
      fullName,
      phone,
      addressLine1,
      addressLine2,
      city,
      state,
      postalCode,
      country: country || 'India',
      isDefault: Boolean(isDefault),
      addressType: addressType || 'HOME',
    });
    sendSuccess(res, address, 'Address added successfully', 201);
  } catch (e) {
    next(e);
  }
});

router.patch('/addresses/:id/default', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      sendError(res, 'Address not found', 404);
      return;
    }
    const target = await Address.findOne({ _id: req.params.id, userId: req.user!._id });
    if (!target) {
      sendError(res, 'Address not found', 404);
      return;
    }
    await Address.updateMany({ userId: req.user!._id }, { isDefault: false });
    target.isDefault = true;
    await target.save();
    sendSuccess(res, target, 'Default delivery address updated');
  } catch (e) {
    next(e);
  }
});

router.delete('/addresses/:id', async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      sendError(res, 'Address not found', 404);
      return;
    }
    const address = await Address.findOneAndDelete({ _id: req.params.id, userId: req.user!._id });
    if (!address) {
      sendError(res, 'Address not found', 404);
      return;
    }
    sendSuccess(res, null, 'Address deleted successfully');
  } catch (e) {
    next(e);
  }
});

export default router;
