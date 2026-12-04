import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { Order } from '../models/Order';
import { Payment } from '../models/Payment';
import { User } from '../models/User';
import { Medicine } from '../models/Medicine';
import { Doctor } from '../models/Doctor';
import { Pharmacist } from '../models/Pharmacist';
import { Prescription } from '../models/Prescription';
import { Appointment } from '../models/Appointment';
import { UserMembership } from '../models/Membership';
import { HealthCheckupBooking } from '../models/HealthCheckup';
import { sendSuccess, sendError } from '../utils/response';
import { logAudit } from '../utils/audit';
import { escapeRegex } from '../utils/regex';

export async function getAnalyticsOverview(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const [
      totalUsers,
      totalDoctors,
      totalPharmacists,
      totalMedicines,
      totalOrders,
      pendingOrders,
      totalPrescriptions,
      pendingPrescriptions,
      totalAppointments,
      totalMemberships,
      totalCheckupBookings,
      revenueAggregation,
      rozoPaymentAgg,
      recentOrders,
    ] = await Promise.all([
      User.countDocuments({ role: 'USER' }),
      Doctor.countDocuments(),
      Pharmacist.countDocuments(),
      Medicine.countDocuments({ status: 'ACTIVE' }),
      Order.countDocuments(),
      Order.countDocuments({ status: { $in: ['PAID', 'PROCESSING', 'PHARMACY_REVIEW', 'READY_TO_SHIP'] } }),
      Prescription.countDocuments(),
      Prescription.countDocuments({ status: { $in: ['PENDING_REVIEW', 'UNDER_REVIEW'] } }),
      Appointment.countDocuments(),
      UserMembership.countDocuments({ status: 'ACTIVE' }),
      HealthCheckupBooking.countDocuments(),
      Order.aggregate([
        { $match: { 'payment.status': { $in: ['COMPLETED', 'PAID'] } } },
        { $group: { _id: null, totalRevenue: { $sum: '$total' } } },
      ]),
      Payment.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalInr: { $sum: '$originalAmountInr' },
            totalUsdc: { $sum: '$quotedUsdcNumeric' },
          },
        },
      ]),
      Order.find().populate('userId', 'fullName email').sort({ createdAt: -1 }).limit(5),
    ]);

    const totalRevenue = revenueAggregation[0]?.totalRevenue || 0;
    let rozoPaymentsCount = 0;
    let rozoPaidCount = 0;
    let rozoPendingCount = 0;
    let rozoRevenueInr = 0;
    let rozoRevenueUsdc = 0;
    for (const row of rozoPaymentAgg || []) {
      const cnt = Number(row.count || 0);
      rozoPaymentsCount += cnt;
      if (row._id === 'PAID') {
        rozoPaidCount = cnt;
        rozoRevenueInr = Number((row.totalInr || 0).toFixed(2));
        rozoRevenueUsdc = Number((row.totalUsdc || 0).toFixed(6));
      } else if (row._id === 'PENDING' || row._id === 'PROCESSING') {
        rozoPendingCount += cnt;
      }
    }

    // Monthly orders distribution
    const ordersByStatus = await Order.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    // Top selling medicines (fictional mock analytics fallback if few orders)
    const topMedicines = await Medicine.find({ status: 'ACTIVE' })
      .sort({ rating: -1, reviewCount: -1 })
      .limit(5)
      .select('name brand price stock requiresPrescription images');

    // Popular doctors
    const topDoctors = await Doctor.find({ isActive: true })
      .sort({ rating: -1 })
      .limit(4)
      .select('name specialization consultationFee rating avatar hospitalAffiliation');

    sendSuccess(res, {
      metrics: {
        totalRevenue: Number(totalRevenue.toFixed(2)),
        totalUsers,
        totalDoctors,
        totalPharmacists,
        totalMedicines,
        totalOrders,
        pendingOrders,
        totalPrescriptions,
        pendingPrescriptions,
        totalAppointments,
        totalMemberships,
        totalCheckupBookings,
        rozoPaymentsCount,
        rozoPaidCount,
        rozoPendingCount,
        rozoRevenueInr,
        rozoRevenueUsdc,
      },
      ordersByStatus,
      topMedicines,
      topDoctors,
      recentOrders,
    });
  } catch (error) {
    next(error);
  }
}

export async function getUsersList(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { role, search, page = 1, limit = 20 } = req.query;
    const query: any = {};

    if (role) query.role = role;
    if (search) {
      const searchRegex = new RegExp(escapeRegex(String(search).trim()), 'i');
      query.$or = [{ fullName: searchRegex }, { email: searchRegex }, { phone: searchRegex }];
    }

    const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(String(limit), 10) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [users, total] = await Promise.all([
      User.find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      User.countDocuments(query),
    ]);

    sendSuccess(res, {
      users,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUserStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    const { isActive, role } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      sendError(res, 'User not found', 404);
      return;
    }

    const user = await User.findById(id);
    if (!user) {
      sendError(res, 'User not found', 404);
      return;
    }

    if (isActive !== undefined) user.isActive = isActive;
    if (role && ['USER', 'DOCTOR', 'PHARMACIST', 'ADMIN'].includes(role)) {
      user.role = role;
    }

    await user.save();

    await logAudit({
      req,
      action: 'ADMIN_USER_UPDATED',
      resourceType: 'User',
      resourceId: user._id.toString(),
      metadata: { isActive, role },
    });

    sendSuccess(res, user, 'User updated successfully');
  } catch (error) {
    next(error);
  }
}

export async function getPharmacistsList(_req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const pharmacists = await Pharmacist.find().populate('userId', 'fullName email phone avatar isActive');
    sendSuccess(res, pharmacists);
  } catch (error) {
    next(error);
  }
}
