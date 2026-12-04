import mongoose from 'mongoose';
import { Cart } from '../models/Cart';
import { Medicine } from '../models/Medicine';
import { Prescription } from '../models/Prescription';
import { IUser } from '../models/User';
import { calculateOrderBreakdownINR } from '../utils/pricing';

export class OrderPreparationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface ValidatedOrderPreparation {
  cart: any;
  orderItems: Array<{
    medicineId: mongoose.Types.ObjectId;
    name: string;
    sku: string;
    image?: string;
    quantity: number;
    price: number;
    discountPrice?: number;
    requiresPrescription: boolean;
  }>;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  tax: number;
  total: number;
  prescriptionRequired: boolean;
  prescriptionStatus: 'NOT_REQUIRED' | 'ATTACHED' | 'VERIFIED';
  prescriptionId?: mongoose.Types.ObjectId;
}

/**
 * Resolves cart/item identifiers authoritatively from MongoDB Medicine documents,
 * rejects tampered client prices, checks stock availability, validates Rx attachments,
 * and computes INR totals strictly on the backend.
 */
export async function prepareValidatedOrder(
  user: IUser,
  params: {
    shippingAddress: any;
    prescriptionId?: string;
    items?: any[];
  }
): Promise<ValidatedOrderPreparation> {
  const { shippingAddress, prescriptionId, items } = params;

  if (
    !shippingAddress ||
    !String(shippingAddress.fullName || '').trim() ||
    !String(shippingAddress.addressLine1 || '').trim() ||
    !String(shippingAddress.city || '').trim()
  ) {
    throw new OrderPreparationError(
      'Please provide a valid delivery address with full name, address, and city.',
      400
    );
  }

  let cart = await Cart.findOne({ userId: user._id }).populate('items.medicineId');

  // If DB cart is empty, resolve submitted items strictly by DB medicine lookup (never client prices)
  if ((!cart || cart.items.length === 0) && Array.isArray(items) && items.length > 0) {
    if (!cart) cart = new Cart({ userId: user._id, items: [] });
    for (const itm of items) {
      const medIdStr = itm.medicineId || itm._id || itm.id || itm.slug;
      let medicine = null;
      if (medIdStr && mongoose.Types.ObjectId.isValid(medIdStr)) {
        medicine = await Medicine.findById(medIdStr);
      }
      if (!medicine && medIdStr) {
        medicine = await Medicine.findOne({
          $or: [{ slug: String(medIdStr) }, { sku: String(medIdStr) }],
        });
      }
      if (medicine && medicine.status !== 'INACTIVE') {
        const qty = Math.max(1, Math.floor(Number(itm.quantity) || 1));
        cart.items.push({
          medicineId: medicine._id,
          quantity: qty,
          price: medicine.price,
          discountPrice: medicine.discountPrice,
        });
      }
    }
    await cart.save();
    cart = await Cart.findOne({ userId: user._id }).populate('items.medicineId');
  }

  if (!cart || cart.items.length === 0) {
    throw new OrderPreparationError(
      'Your cart is empty. Please add items before checking out.',
      400
    );
  }

  let subtotal = 0;
  let totalDiscount = 0;
  let prescriptionRequired = false;
  const orderItems: ValidatedOrderPreparation['orderItems'] = [];

  for (const item of cart.items as any[]) {
    const med = item.medicineId;
    if (!med) continue;

    if (med.status === 'INACTIVE') {
      throw new OrderPreparationError(`Medicine "${med.name}" is currently unavailable.`, 400);
    }

    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
    if (med.stock < qty) {
      throw new OrderPreparationError(
        `Medicine "${med.name}" has only ${med.stock} units left in stock.`,
        400
      );
    }

    if (med.requiresPrescription) {
      prescriptionRequired = true;
    }

    const authoritativePrice = Number(med.price);
    const authoritativeDiscount =
      med.discountPrice != null && Number(med.discountPrice) > 0
        ? Number(med.discountPrice)
        : undefined;
    const effectiveUnitPrice = authoritativeDiscount ?? authoritativePrice;

    subtotal += authoritativePrice * qty;
    totalDiscount += Math.max(0, authoritativePrice - effectiveUnitPrice) * qty;

    orderItems.push({
      medicineId: med._id,
      name: med.name,
      sku: med.sku,
      image: med.images?.[0] || '',
      quantity: qty,
      price: authoritativePrice,
      discountPrice: authoritativeDiscount,
      requiresPrescription: Boolean(med.requiresPrescription),
    });
  }

  if (orderItems.length === 0) {
    throw new OrderPreparationError('No valid purchasable items found in your cart.', 400);
  }

  let prescriptionStatus: 'NOT_REQUIRED' | 'ATTACHED' | 'VERIFIED' = 'NOT_REQUIRED';
  let resolvedPrescriptionId: mongoose.Types.ObjectId | undefined;

  if (prescriptionRequired) {
    if (!prescriptionId || !mongoose.Types.ObjectId.isValid(String(prescriptionId))) {
      throw new OrderPreparationError(
        'Your order contains prescription medication. Please attach a valid prescription to proceed.',
        400
      );
    }

    const prescription = await Prescription.findOne({
      _id: prescriptionId,
      userId: user._id,
    });

    if (!prescription) {
      throw new OrderPreparationError(
        'Selected prescription record not found or does not belong to your account.',
        404
      );
    }

    resolvedPrescriptionId = prescription._id;
    prescriptionStatus = prescription.status === 'APPROVED' ? 'VERIFIED' : 'ATTACHED';
  }

  const breakdown = calculateOrderBreakdownINR(subtotal, totalDiscount);

  return {
    cart,
    orderItems,
    ...breakdown,
    prescriptionRequired,
    prescriptionStatus,
    prescriptionId: resolvedPrescriptionId,
  };
}

