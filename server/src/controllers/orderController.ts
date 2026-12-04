import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { Order, OrderStatus } from '../models/Order';
import { Payment } from '../models/Payment';
import { Medicine } from '../models/Medicine';
import { Notification } from '../models/Notification';
import { User, IUser } from '../models/User';
import { paymentService } from '../services/paymentService';
import { reconcileExpiredRozoPayments } from '../services/rozoVerificationService';
import {
  OrderPreparationError,
  prepareValidatedOrder,
} from '../services/orderCalculationService';
import { emailService } from '../services/emailService';
import { sendSuccess, sendError } from '../utils/response';
import { logAudit } from '../utils/audit';
import { CURRENCY_CODE, formatINR } from '../utils/pricing';
import { escapeRegex } from '../utils/regex';

export async function createOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = req.user as IUser;
    const { shippingAddress, prescriptionId, paymentMethod = 'mock', notes, items } = req.body;

    let prepared;
    try {
      prepared = await prepareValidatedOrder(user, {
        shippingAddress,
        prescriptionId,
        items,
      });
    } catch (err: any) {
      if (err instanceof OrderPreparationError) {
        sendError(res, err.message, err.statusCode);
        return;
      }
      throw err;
    }

    const {
      cart,
      orderItems,
      subtotal: cleanSubtotal,
      discount: cleanDiscount,
      deliveryFee,
      tax,
      total,
      prescriptionRequired,
      prescriptionStatus,
    } = prepared;

    const orderNumber = `ORD-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

    // Preserve COD vs existing Sandbox / payment provider abstraction (e.g. Cashfree / Sandbox)
    const normalizedMethod = String(paymentMethod || 'mock').toLowerCase();
    let paymentResult;
    if (normalizedMethod === 'cod') {
      paymentResult = {
        provider: 'cod',
        status: 'PENDING' as const,
        transactionId: `COD-${orderNumber}`,
      };
    } else {
      paymentResult = await paymentService.createPayment({
        amount: total,
        currency: CURRENCY_CODE,
        description: `Medicare Order ${orderNumber}`,
        customer: {
          name: user.fullName,
          email: user.email,
          phone: user.phone,
        },
      });
    }

    // Determine initial order status
    let initialStatus: OrderStatus = 'PROCESSING';
    if (prescriptionRequired && prescriptionStatus !== 'VERIFIED') {
      initialStatus = 'PHARMACY_REVIEW';
    }

    const order = await Order.create({
      orderNumber,
      userId: user._id,
      items: orderItems,
      subtotal: cleanSubtotal,
      discount: cleanDiscount,
      tax,
      deliveryFee,
      total,
      shippingAddress,
      payment: {
        provider: paymentResult.provider,
        status: paymentResult.status === 'COMPLETED' ? 'COMPLETED' : 'PENDING',
        transactionId: paymentResult.transactionId,
        paidAt: paymentResult.status === 'COMPLETED' ? new Date() : undefined,
      },
      status: initialStatus,
      prescriptionId: prescriptionId || undefined,
      prescriptionStatus,
      trackingNumber: `TRK-${Math.random().toString(36).substring(2, 10).toUpperCase()}`,
      notes,
    });

    // Decrement stock safely
    for (const item of orderItems) {
      await Medicine.findByIdAndUpdate(item.medicineId, {
        $inc: { stock: -item.quantity },
      });
    }

    // Clear cart
    cart.items = [];
    await cart.save();

    // Create confirmation notification
    await Notification.create({
      userId: user._id,
      type: 'ORDER',
      title: 'Order Placed Successfully! 📦',
      message: `Your order #${orderNumber} for ${formatINR(total)} has been confirmed. Tracking ID: ${order.trackingNumber}`,
      link: `/user/orders/${order._id}`,
    });

    await logAudit({
      req,
      action: 'ORDER_CREATED',
      resourceType: 'Order',
      resourceId: order._id.toString(),
      metadata: { orderNumber, total, itemCount: orderItems.length },
    });

    // Send order confirmation email
    const formattedShippingAddress = shippingAddress
      ? [shippingAddress.addressLine1, shippingAddress.addressLine2, shippingAddress.city, shippingAddress.state]
          .filter(Boolean)
          .join(', ')
      : undefined;

    emailService.sendOrderConfirmation(
      user.email,
      orderNumber,
      total,
      orderItems.length,
      formattedShippingAddress
    ).catch(() => {});

    sendSuccess(res, order, 'Order placed successfully', 201);
  } catch (error) {
    next(error);
  }
}

function enrichOrderWithRozoPayments(orderDoc: any, paymentsForOrder: any[] = []) {
  const plain = typeof orderDoc?.toObject === 'function' ? orderDoc.toObject() : { ...orderDoc };
  const sorted = [...paymentsForOrder].sort(
    (a, b) => Number(b?.attemptNumber || 1) - Number(a?.attemptNumber || 1)
  );
  const latestPayment = sorted[0] || null;
  const canRetryPayment =
    plain?.payment?.provider === 'rozo' &&
    plain?.status === 'PENDING_PAYMENT' &&
    Boolean(latestPayment && ['FAILED', 'EXPIRED'].includes(latestPayment.status));

  return {
    ...plain,
    latestPayment,
    paymentAttempts: sorted,
    canRetryPayment,
  };
}

export async function getUserOrders(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = req.user as IUser;
    const { status, paymentProvider, paymentStatus, page = 1, limit = 10 } = req.query;

    const query: any = { userId: user._id };
    if (status) query.status = status;
    if (paymentProvider) query['payment.provider'] = String(paymentProvider).toLowerCase();
    if (paymentStatus) query['payment.status'] = String(paymentStatus).toUpperCase();

    const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(String(limit), 10) || 10));
    const skip = (pageNum - 1) * limitNum;

    const [orders, total] = await Promise.all([
      Order.find(query).sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      Order.countDocuments(query),
    ]);

    const rozoOrderIds = orders
      .filter((o: any) => o?.payment?.provider === 'rozo')
      .map((o: any) => o._id);

    const paymentsByOrderId = new Map<string, any[]>();
    if (rozoOrderIds.length > 0) {
      const paymentDocs = await Payment.find({
        userId: user._id,
        orderId: { $in: rozoOrderIds },
      }).sort({ attemptNumber: -1 });

      for (const p of paymentDocs) {
        const key = String(p.orderId);
        if (!paymentsByOrderId.has(key)) paymentsByOrderId.set(key, []);
        paymentsByOrderId.get(key)!.push(p);
      }
    }

    const enrichedOrders = orders.map((o: any) =>
      enrichOrderWithRozoPayments(o, paymentsByOrderId.get(String(o._id)) || [])
    );

    sendSuccess(res, {
      orders: enrichedOrders,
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

export async function getOrderById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = req.user as IUser;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      sendError(res, 'Order not found', 404);
      return;
    }

    let order = await Order.findById(id).populate('prescriptionId');
    if (!order) {
      sendError(res, 'Order not found', 404);
      return;
    }

    // Strict ownership validation
    const isOwner = order.userId.toString() === user._id.toString();
    const isStaff = ['ADMIN', 'PHARMACIST'].includes(user.role);

    if (!isOwner && !isStaff) {
      sendError(res, 'Access denied. You do not have permission to view this order.', 403);
      return;
    }

    let paymentAttempts: any[] = [];
    if (order.payment?.provider === 'rozo') {
      if (order.status === 'PENDING_PAYMENT') {
        await reconcileExpiredRozoPayments({
          orderId: order._id,
          actorId: user._id.toString(),
        }).catch(() => {});
        const refreshed = await Order.findById(id).populate('prescriptionId');
        if (refreshed) order = refreshed;
      }

      paymentAttempts = await Payment.find({
        orderId: order._id,
        ...(isStaff ? {} : { userId: user._id }),
      }).sort({ attemptNumber: -1 });
    }

    sendSuccess(res, enrichOrderWithRozoPayments(order, paymentAttempts));
  } catch (error) {
    next(error);
  }
}

export async function cancelOrder(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = req.user as IUser;
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      sendError(res, 'Order not found', 404);
      return;
    }

    const order = await Order.findById(id);
    if (!order) {
      sendError(res, 'Order not found', 404);
      return;
    }

    if (order.userId.toString() !== user._id.toString() && user.role !== 'ADMIN') {
      sendError(res, 'Access denied.', 403);
      return;
    }

    if (['SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED'].includes(order.status)) {
      sendError(res, `Cannot cancel order in '${order.status}' status.`, 400);
      return;
    }

    order.status = 'CANCELLED';
    await order.save();

    // Restock items
    for (const item of order.items) {
      await Medicine.findByIdAndUpdate(item.medicineId, {
        $inc: { stock: item.quantity },
      });
    }

    await logAudit({
      req,
      action: 'ORDER_CANCELLED',
      resourceType: 'Order',
      resourceId: order._id.toString(),
    });

    // Dispatch cancellation email
    User.findById(order.userId).then((u) => {
      if (u) emailService.sendOrderStatusEmail(u.email, order.orderNumber, 'CANCELLED').catch(() => {});
    }).catch(() => {});

    sendSuccess(res, order, 'Order cancelled successfully. Restocked items.');
  } catch (error) {
    next(error);
  }
}

export async function getAllOrders(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { status, paymentProvider, search, page = 1, limit = 15 } = req.query;

    const query: any = {};
    if (status) query.status = status;
    if (paymentProvider) query['payment.provider'] = String(paymentProvider).toLowerCase();
    if (search) {
      const searchRegex = new RegExp(escapeRegex(String(search).trim()), 'i');
      const matchedUsers = await User.find({
        $or: [{ fullName: searchRegex }, { email: searchRegex }, { phone: searchRegex }],
      })
        .select('_id')
        .limit(50);
      const matchedUserIds = matchedUsers.map((u) => u._id);
      query.$or = [
        { orderNumber: searchRegex },
        { 'shippingAddress.fullName': searchRegex },
        { 'payment.rozoPaymentId': searchRegex },
        ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
      ];
    }

    const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
    const limitNum = Math.min(50, Math.max(1, parseInt(String(limit), 10) || 15));
    const skip = (pageNum - 1) * limitNum;

    const [orders, total] = await Promise.all([
      Order.find(query).populate('userId', 'fullName email phone').sort({ createdAt: -1 }).skip(skip).limit(limitNum),
      Order.countDocuments(query),
    ]);

    const rozoOrderIds = orders
      .filter((o: any) => o?.payment?.provider === 'rozo')
      .map((o: any) => o._id);

    const paymentsByOrderId = new Map<string, any[]>();
    if (rozoOrderIds.length > 0) {
      const paymentDocs = await Payment.find({
        orderId: { $in: rozoOrderIds },
      }).sort({ attemptNumber: -1 });
      for (const p of paymentDocs) {
        const key = String(p.orderId);
        if (!paymentsByOrderId.has(key)) paymentsByOrderId.set(key, []);
        paymentsByOrderId.get(key)!.push(p);
      }
    }

    const enrichedOrders = orders.map((o: any) =>
      enrichOrderWithRozoPayments(o, paymentsByOrderId.get(String(o._id)) || [])
    );

    sendSuccess(res, {
      orders: enrichedOrders,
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

export async function updateOrderStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    const { status, trackingNumber, notes, paymentStatus } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      sendError(res, 'Order not found', 404);
      return;
    }

    const order = await Order.findById(id);
    if (!order) {
      sendError(res, 'Order not found', 404);
      return;
    }

    const fulfillmentOrPaidStatuses = [
      'PAID',
      'PROCESSING',
      'PHARMACY_REVIEW',
      'READY_TO_SHIP',
      'SHIPPED',
      'DELIVERED',
    ];

    if (
      order.payment?.provider === 'rozo' &&
      ((status && fulfillmentOrPaidStatuses.includes(String(status).toUpperCase())) ||
        ['PAID', 'COMPLETED'].includes(String(paymentStatus || '').toUpperCase()))
    ) {
      const verifiedPayment = await Payment.findOne({
        orderId: order._id,
        status: 'PAID',
        verifiedAt: { $exists: true },
      });

      if (!verifiedPayment || !['COMPLETED', 'PAID'].includes(String(order.payment?.status || ''))) {
        await logAudit({
          req,
          action: 'ADMIN_UNVERIFIED_PAYMENT_OVERRIDE_BLOCKED',
          resourceType: 'Order',
          resourceId: order._id.toString(),
          metadata: {
            orderNumber: order.orderNumber,
            currentOrderStatus: order.status,
            currentPaymentStatus: order.payment?.status,
            attemptedOrderStatus: status,
            attemptedPaymentStatus: paymentStatus,
          },
        });
        sendError(
          res,
          'Security policy violation: Cannot mark an unverified ROZO cryptocurrency payment as PAID or advance order fulfillment.',
          403
        );
        return;
      }
    }

    const previousStatus = order.status;
    if (status) order.status = status;
    if (trackingNumber !== undefined) order.trackingNumber = trackingNumber;
    if (notes !== undefined) order.notes = notes;

    await order.save();

    const effectiveLabel = String(status || order.status).replace(/_/g, ' ');
    await Notification.create({
      userId: order.userId,
      type: 'ORDER',
      title: `Order Status: ${effectiveLabel}`,
      message: `Your order #${order.orderNumber} is now marked as ${effectiveLabel}.`,
      link: `/user/orders/${order._id}`,
    });

    await logAudit({
      req,
      action:
        status && ['PAID', 'REFUNDED', 'CANCELLED'].includes(String(status).toUpperCase())
          ? 'ADMIN_FINANCIAL_ORDER_STATUS_UPDATED'
          : 'ORDER_STATUS_UPDATED',
      resourceType: 'Order',
      resourceId: order._id.toString(),
      metadata: {
        orderNumber: order.orderNumber,
        previousStatus,
        newStatus: order.status,
        paymentProvider: order.payment?.provider,
        trackingNumber: order.trackingNumber,
      },
    });

    // Send order status update email
    User.findById(order.userId).then((u) => {
      if (u) emailService.sendOrderStatusEmail(u.email, order.orderNumber, order.status, order.trackingNumber).catch(() => {});
    }).catch(() => {});

    sendSuccess(res, order, `Order status updated to ${order.status}`);
  } catch (error) {
    next(error);
  }
}
