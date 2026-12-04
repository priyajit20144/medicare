import crypto from 'crypto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../app';
import { ENV } from '../config/env';
import { generateToken } from '../utils/jwt';
import { clearFxRateCacheForTests } from '../utils/fxRate';
import { calculateOrderBreakdownINR } from '../utils/pricing';
import { paymentService } from '../services/paymentService';
import { applyRozoPaymentTransition } from '../services/paymentPersistenceService';
import { User } from '../models/User';
import { Medicine } from '../models/Medicine';
import { Cart } from '../models/Cart';
import { Order } from '../models/Order';
import { Payment, PaymentWebhookEvent } from '../models/Payment';
import { Prescription } from '../models/Prescription';
import { Appointment } from '../models/Appointment';
import { UserMembership } from '../models/Membership';
import { HealthCheckupBooking } from '../models/HealthCheckup';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { emailService } from '../services/emailService';

function mockQuery<T>(value: T) {
  let current = value;
  const query: any = {
    select: () => query,
    populate: () => query,
    sort: () => query,
    skip: (n: number) => {
      if (Array.isArray(current)) current = current.slice(n) as unknown as T;
      return query;
    },
    limit: (n: number) => {
      if (Array.isArray(current)) current = current.slice(0, n) as unknown as T;
      return query;
    },
    lean: () => query,
    exec: async () => current,
    then: (resolve: (v: T) => any, reject?: (e: any) => any) =>
      Promise.resolve(current).then(resolve, reject),
  };
  return query;
}

describe('Medicare + ROZO Pay Complete End-to-End Integration Suite', () => {
  const userIdA = new mongoose.Types.ObjectId('6abc9033e9e7e2d492859101');
  const userIdB = new mongoose.Types.ObjectId('6abc9033e9e7e2d492859102');
  const medId1 = new mongoose.Types.ObjectId('6abc9033e9e7e2d492859201');
  const medId2 = new mongoose.Types.ObjectId('6abc9033e9e7e2d492859202');

  const merchantWallet = '0x1111111111111111111111111111111111111111';
  const baseUsdcAddr = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const webhookSecret = 'whsec_e2e_integration_secret_2026_deterministic';
  const apiKey = 'rozo_e2e_secret_api_key';

  const origWallet = ENV.ROZO_MERCHANT_WALLET;
  const origWebhookSecret = ENV.ROZO_WEBHOOK_SECRET;
  const origApiKey = ENV.ROZO_API_KEY;
  const origAppId = ENV.ROZO_APP_ID;
  const origInrPerUsd = ENV.ROZO_INR_PER_USD_FALLBACK;

  let medicinesStore: any[];
  let cartsStore: any[];
  let ordersStore: any[];
  let paymentsStore: any[];
  let webhookEventsStore: any[];
  let notificationsStore: any[];
  let usersStore: any[];

  function signRawWebhook(rawBody: string, tsMs = String(Date.now())) {
    const digest = crypto
      .createHmac('sha256', webhookSecret)
      .update(`${tsMs}.${rawBody}`, 'utf8')
      .digest('hex');
    return { tsMs, headerSig: `sha256=${digest}` };
  }

  function makeAuthToken(user: any) {
    return generateToken({
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
    });
  }

  function makeSavableDoc<T extends Record<string, any>>(store: T[], doc: T): T {
    const target: any = { ...doc };
    if (!target._id) {
      target._id = new mongoose.Types.ObjectId();
    }
    target.createdAt = target.createdAt || new Date();
    target.updatedAt = target.updatedAt || new Date();
    target.toObject = () => ({ ...target });
    target.save = vi.fn().mockImplementation(async () => {
      target.updatedAt = new Date();
      const idx = store.findIndex((item) => String(item._id) === String(target._id));
      if (idx === -1) {
        store.push(target);
      } else {
        store[idx] = target;
      }
      return target;
    });
    return target;
  }

  function matchesSimpleFilter(doc: any, filter: any): boolean {
    if (!filter) return true;
    for (const [key, expected] of Object.entries(filter)) {
      if (key === '$or' && Array.isArray(expected)) {
        if (!expected.some((sub) => matchesSimpleFilter(doc, sub))) return false;
        continue;
      }
      const val = key.includes('.')
        ? key.split('.').reduce((acc, part) => (acc != null ? acc[part] : undefined), doc)
        : doc?.[key];

      if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof mongoose.Types.ObjectId)) {
        const cond = expected as Record<string, any>;
        if ('$in' in cond && !cond.$in.map(String).includes(String(val))) return false;
        if ('$ne' in cond && String(val) === String(cond.$ne)) return false;
        if ('$gte' in cond && Number(val) < Number(cond.$gte)) return false;
        if ('$lte' in cond && new Date(val).getTime() > new Date(cond.$lte).getTime()) return false;
        if ('$exists' in cond && Boolean(cond.$exists) !== (val !== undefined)) return false;
        continue;
      }

      if (String(val) !== String(expected)) return false;
    }
    return true;
  }

  beforeEach(() => {
    clearFxRateCacheForTests();
    ENV.ROZO_MERCHANT_WALLET = merchantWallet;
    ENV.ROZO_WEBHOOK_SECRET = webhookSecret;
    ENV.ROZO_API_KEY = apiKey;
    ENV.ROZO_APP_ID = 'rozoSandbox';
    ENV.ROZO_INR_PER_USD_FALLBACK = 85;

    usersStore = [
      {
        _id: userIdA,
        fullName: 'Aarav Sharma',
        email: 'aarav@medicare.health',
        role: 'USER',
        phone: '+919876543210',
        isActive: true,
      },
      {
        _id: userIdB,
        fullName: 'Priya Verma',
        email: 'priya@medicare.health',
        role: 'USER',
        phone: '+919811112222',
        isActive: true,
      },
    ];

    medicinesStore = [
      makeSavableDoc([], {
        _id: medId1,
        name: 'CardioCare Softgels',
        slug: 'cardiocare-softgels',
        sku: 'MED-CARDIO-1',
        price: 600,
        discountPrice: 500,
        stock: 5,
        requiresPrescription: false,
        status: 'ACTIVE',
        images: ['/images/medicines/cardiocare.jpg'],
      }),
      makeSavableDoc([], {
        _id: medId2,
        name: 'GlucoBalance Tablets',
        slug: 'glucobalance-tablets',
        sku: 'MED-GLUCO-2',
        price: 300,
        discountPrice: 250,
        stock: 3,
        requiresPrescription: false,
        status: 'ACTIVE',
        images: ['/images/medicines/gluco.jpg'],
      }),
    ];

    cartsStore = [];
    ordersStore = [];
    paymentsStore = [];
    webhookEventsStore = [];
    notificationsStore = [];

    vi.spyOn(AuditLog, 'create').mockResolvedValue({} as any);
    vi.spyOn(emailService, 'sendOrderConfirmation').mockResolvedValue(true as any);
    vi.spyOn(Prescription, 'countDocuments').mockResolvedValue(0);
    vi.spyOn(Prescription, 'find').mockReturnValue(mockQuery([]));
    vi.spyOn(Appointment, 'find').mockReturnValue(mockQuery([]));
    vi.spyOn(UserMembership, 'findOne').mockReturnValue(mockQuery(null));
    vi.spyOn(HealthCheckupBooking, 'find').mockReturnValue(mockQuery([]));

    vi.spyOn(Notification, 'create').mockImplementation(async (doc: any) => {
      const created = makeSavableDoc(notificationsStore, doc);
      notificationsStore.push(created);
      return created;
    });
    vi.spyOn(Notification, 'countDocuments').mockImplementation(async (filter: any) => {
      return notificationsStore.filter((n) => matchesSimpleFilter(n, filter)).length;
    });

    vi.spyOn(User, 'findById').mockImplementation((id: any) => {
      const user = usersStore.find((u) => String(u._id) === String(id)) || null;
      return mockQuery(user);
    });

    vi.spyOn(Medicine, 'findById').mockImplementation((id: any) => {
      const med = medicinesStore.find((m) => String(m._id) === String(id)) || null;
      return mockQuery(med);
    });
    vi.spyOn(Medicine, 'findOne').mockImplementation((filter: any) => {
      const med = medicinesStore.find((m) => matchesSimpleFilter(m, filter)) || null;
      return mockQuery(med);
    });
    vi.spyOn(Medicine, 'findOneAndUpdate').mockImplementation(async (filter: any, update: any) => {
      const med = medicinesStore.find((m) => matchesSimpleFilter(m, filter));
      if (!med) return null;
      if (update?.$inc?.stock !== undefined) {
        const nextStock = Number(med.stock) + Number(update.$inc.stock);
        if (nextStock < 0) return null;
        med.stock = nextStock;
      }
      return med;
    });
    vi.spyOn(Medicine, 'findByIdAndUpdate').mockImplementation(async (id: any, update: any) => {
      const med = medicinesStore.find((m) => String(m._id) === String(id));
      if (!med) return null;
      if (update?.$inc?.stock !== undefined) {
        med.stock = Number(med.stock) + Number(update.$inc.stock);
      }
      return med;
    });

    vi.spyOn(Cart.prototype, 'save').mockImplementation(async function (this: any) {
      const normalizedItems = (this.items || []).map((i: any) => ({
        medicineId: i.medicineId?._id || i.medicineId,
        quantity: i.quantity,
        price: i.price,
        discountPrice: i.discountPrice,
      }));
      const existing = cartsStore.find((c) => String(c.userId) === String(this.userId));
      if (existing) {
        existing.items = normalizedItems;
        return existing;
      }
      const created = makeSavableDoc(cartsStore, {
        _id: this._id || new mongoose.Types.ObjectId(),
        userId: this.userId,
        items: normalizedItems,
      });
      cartsStore.push(created);
      return created;
    });

    vi.spyOn(Cart, 'findOne').mockImplementation((filter: any) => {
      const cart = cartsStore.find((c) => matchesSimpleFilter(c, filter)) || null;
      let populated = false;
      const buildResult = () => {
        if (!cart) return null;
        if (!populated) return cart;
        return {
          ...cart,
          items: (cart.items || []).map((item: any) => {
            const med = medicinesStore.find(
              (m) => String(m._id) === String(item.medicineId?._id || item.medicineId)
            );
            return {
              ...item,
              medicineId: med || item.medicineId,
            };
          }),
          save: async function (this: any) {
            cart.items = (this.items || []).map((i: any) => ({
              medicineId: i.medicineId?._id || i.medicineId,
              quantity: i.quantity,
              price: i.price,
              discountPrice: i.discountPrice,
            }));
            return cart.save();
          },
        };
      };
      const query: any = {
        populate: () => {
          populated = true;
          return query;
        },
        select: () => query,
        sort: () => query,
        lean: () => query,
        exec: async () => buildResult(),
        then: (resolve: (v: any) => any, reject?: (e: any) => any) =>
          Promise.resolve(buildResult()).then(resolve, reject),
      };
      return query;
    });
    vi.spyOn(Cart, 'create').mockImplementation(async (doc: any) => {
      const created = makeSavableDoc(cartsStore, { items: [], ...doc });
      cartsStore.push(created);
      return created;
    });
    vi.spyOn(Cart, 'findOneAndUpdate').mockImplementation(async (filter: any, update: any) => {
      const cart = cartsStore.find((c) => matchesSimpleFilter(c, filter));
      if (!cart) return null;
      if (update?.$set?.items) cart.items = update.$set.items;
      if (Array.isArray(update?.items)) cart.items = update.items;
      return cart;
    });

    vi.spyOn(Order, 'create').mockImplementation((async (input: any) => {
      if (Array.isArray(input)) {
        const createdList = input.map((doc) => {
          const created = makeSavableDoc(ordersStore, doc);
          ordersStore.push(created);
          return created;
        });
        return createdList;
      }
      const created = makeSavableDoc(ordersStore, input);
      ordersStore.push(created);
      return created;
    }) as any);
    vi.spyOn(Order, 'findById').mockImplementation((id: any) => {
      const found = ordersStore.find((o) => String(o._id) === String(id)) || null;
      return mockQuery(found);
    });
    vi.spyOn(Order, 'findOne').mockImplementation((filter: any) => {
      const found = ordersStore.find((o) => matchesSimpleFilter(o, filter)) || null;
      return mockQuery(found);
    });
    vi.spyOn(Order, 'find').mockImplementation((filter: any) => {
      const list = ordersStore.filter((o) => matchesSimpleFilter(o, filter));
      return mockQuery([...list].reverse());
    });
    vi.spyOn(Order, 'countDocuments').mockImplementation(async (filter: any) => {
      return ordersStore.filter((o) => matchesSimpleFilter(o, filter)).length;
    });

    vi.spyOn(Payment, 'create').mockImplementation((async (input: any) => {
      const list = Array.isArray(input) ? input : [input];
      const createdList = list.map((doc) => {
        const created = makeSavableDoc(paymentsStore, doc);
        paymentsStore.push(created);
        return created;
      });
      return Array.isArray(input) ? createdList : createdList[0];
    }) as any);
    vi.spyOn(Payment, 'findById').mockImplementation((id: any) => {
      const found = paymentsStore.find((p) => String(p._id) === String(id)) || null;
      return mockQuery(found);
    });
    vi.spyOn(Payment, 'findOne').mockImplementation((filter: any) => {
      const matches = paymentsStore.filter((p) => matchesSimpleFilter(p, filter));
      const latest = matches.sort(
        (a, b) => Number(b.attemptNumber || 1) - Number(a.attemptNumber || 1)
      )[0] || null;
      return mockQuery(latest);
    });
    vi.spyOn(Payment, 'find').mockImplementation((filter: any) => {
      const matches = paymentsStore.filter((p) => matchesSimpleFilter(p, filter));
      return mockQuery([...matches].reverse());
    });
    vi.spyOn(Payment, 'countDocuments').mockImplementation(async (filter: any) => {
      return paymentsStore.filter((p) => matchesSimpleFilter(p, filter)).length;
    });

    vi.spyOn(PaymentWebhookEvent, 'create').mockImplementation((async (input: any) => {
      const list = Array.isArray(input) ? input : [input];
      const createdList = [];
      for (const doc of list) {
        const duplicate = webhookEventsStore.find(
          (e) => e.provider === doc.provider && e.eventKey === doc.eventKey
        );
        if (duplicate) {
          const dupErr: any = new Error('E11000 duplicate key error collection: paymentwebhookevents');
          dupErr.code = 11000;
          throw dupErr;
        }
        const created = makeSavableDoc(webhookEventsStore, doc);
        webhookEventsStore.push(created);
        createdList.push(created);
      }
      return Array.isArray(input) ? createdList : createdList[0];
    }) as any);
    vi.spyOn(PaymentWebhookEvent, 'findOne').mockImplementation((filter: any) => {
      const found = webhookEventsStore.find((e) => matchesSimpleFilter(e, filter)) || null;
      return mockQuery(found);
    });
    vi.spyOn(PaymentWebhookEvent, 'find').mockImplementation((filter: any) => {
      const list = webhookEventsStore.filter((e) => matchesSimpleFilter(e, filter));
      return mockQuery(list);
    });
    vi.spyOn(PaymentWebhookEvent, 'findOneAndUpdate').mockImplementation(
      async (filter: any, update: any) => {
        const found = webhookEventsStore.find((e) => matchesSimpleFilter(e, filter));
        if (!found) return null;
        if (update?.$set) Object.assign(found, update.$set);
        if (update?.$inc) {
          for (const [k, v] of Object.entries(update.$inc)) {
            found[k] = Number(found[k] || 0) + Number(v);
          }
        }
        if (update?.$unset) {
          for (const k of Object.keys(update.$unset)) {
            delete found[k];
          }
        }
        return found;
      }
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    ENV.ROZO_MERCHANT_WALLET = origWallet;
    ENV.ROZO_WEBHOOK_SECRET = origWebhookSecret;
    ENV.ROZO_API_KEY = origApiKey;
    ENV.ROZO_APP_ID = origAppId;
    ENV.ROZO_INR_PER_USD_FALLBACK = origInrPerUsd;
  });

  it('executes complete end-to-end ROZO checkout lifecycle: cart -> quote -> create-order -> attach -> payin -> payout -> verified PAID & single fulfillment', async () => {
    const tokenA = makeAuthToken(usersStore[0]);
    const tokenB = makeAuthToken(usersStore[1]);
    const payinHash = `0x${'a'.repeat(64)}`;
    const payoutHash = `0x${'b'.repeat(64)}`;
    const rozoPayId = 'rozo_e2e_pay_001';

    let remoteStage: 'created' | 'payin' | 'payout' = 'created';
    let lastCreatedBody: any = null;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('open.er-api.com')) {
          return new Response(
            JSON.stringify({ result: 'success', rates: { INR: 85.0 } }),
            { status: 200 }
          );
        }
        if (url.endsWith('/payment-api') && init?.method === 'POST') {
          lastCreatedBody = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({
              id: rozoPayId,
              appId: ENV.ROZO_APP_ID,
              orderId: lastCreatedBody.orderId,
              status: 'payment_unpaid',
              source: {
                receiverAddress: '0x9999999999999999999999999999999999999999',
              },
              destination: lastCreatedBody.destination,
              metadata: lastCreatedBody.metadata,
            }),
            { status: 200 }
          );
        }
        if (url.includes(`/payments/${rozoPayId}`)) {
          const order = ordersStore[0];
          const payment = paymentsStore[0];
          if (remoteStage === 'payout') {
            return new Response(
              JSON.stringify({
                id: rozoPayId,
                appId: ENV.ROZO_APP_ID,
                orderId: order.orderNumber,
                externalId: order._id.toString(),
                status: 'payment_payout_completed',
                source: {
                  chainId: 137,
                  tokenSymbol: 'USDT',
                  tokenAddress: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
                  senderAddress: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                  txHash: payinHash,
                },
                destination: {
                  chainId: 8453,
                  tokenSymbol: 'USDC',
                  tokenAddress: baseUsdcAddr,
                  receiverAddress: merchantWallet,
                  amount: payment.quotedUsdcAmount,
                  txHash: payoutHash,
                },
                source_tx_hash: payinHash,
                destination_tx_hash: payoutHash,
                metadata: {
                  appId: ENV.ROZO_APP_ID,
                  orderNumber: order.orderNumber,
                  mongoOrderId: order._id.toString(),
                },
              }),
              { status: 200 }
            );
          }

          return new Response(
            JSON.stringify({
              id: rozoPayId,
              appId: ENV.ROZO_APP_ID,
              orderId: order.orderNumber,
              externalId: order._id.toString(),
              status: 'payment_payin_completed',
              source: {
                chainId: 137,
                tokenSymbol: 'USDT',
                txHash: payinHash,
              },
              destination: {
                chainId: 8453,
                tokenSymbol: 'USDC',
                tokenAddress: baseUsdcAddr,
                receiverAddress: merchantWallet,
                amount: payment.quotedUsdcAmount,
              },
              source_tx_hash: payinHash,
              metadata: {
                appId: ENV.ROZO_APP_ID,
                orderNumber: order.orderNumber,
                mongoOrderId: order._id.toString(),
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ error: 'unexpected fetch' }), { status: 404 });
      })
    );

    // 1. Add medicines to DB cart
    const addCartRes = await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ medicineId: medId1.toString(), quantity: 2 });
    expect(addCartRes.status).toBe(200);
    expect(addCartRes.body.data.summary.itemCount).toBe(2);

    // 2. Create pending ROZO order with tampered client prices (must be ignored!)
    const createRes = await request(app)
      .post('/api/payments/rozo/create-order')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        shippingAddress: {
          fullName: 'Aarav Sharma',
          phone: '+919876543210',
          addressLine1: '24B Park Street',
          city: 'Kolkata',
          state: 'WB',
          postalCode: '700016',
          country: 'India',
        },
        items: [{ medicineId: medId1.toString(), quantity: 2, price: 1, discountPrice: 1 }],
      });

    expect(createRes.status).toBe(201);
    const expectedBreakdown = calculateOrderBreakdownINR(1200, 200);
    expect(createRes.body.data.order.total).toBe(expectedBreakdown.total); // ₹1050.00
    expect(createRes.body.data.order.status).toBe('PENDING_PAYMENT');
    expect(createRes.body.data.order.payment.status).toBe('PENDING');
    expect(createRes.body.data.order.fulfillment.triggered).toBe(false);
    expect(createRes.body.data.payment.rozoPaymentId).toBe(rozoPayId);
    expect(createRes.body.data.payment.chainId).toBe(8453);
    expect(createRes.body.data.payment.tokenSymbol).toBe('USDC');
    expect(createRes.body.data.payment.tokenContractAddress).toBe(baseUsdcAddr);
    expect(createRes.body.data.payment.receivingWalletAddress).toBe(merchantWallet);
    expect(createRes.body.data.payment.exchangeRateInrPerUsd).toBe(85);

    const createdOrderId = createRes.body.data.order._id.toString();
    const orderNumber = createRes.body.data.order.orderNumber;
    const quotedUsdc = createRes.body.data.payment.quotedUsdcAmount;

    // 3. Attach / report payin completion -> Payment becomes PROCESSING, Order remains PENDING_PAYMENT
    remoteStage = 'payin';
    const attachRes = await request(app)
      .post('/api/payments/rozo/attach')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        orderId: createdOrderId,
        rozoPaymentId: rozoPayId,
        paymentTxHash: payinHash,
      });

    expect(attachRes.status).toBe(200);
    expect(attachRes.body.data.payment.status).toBe('PROCESSING');
    expect(attachRes.body.data.order.status).toBe('PENDING_PAYMENT');
    expect(attachRes.body.data.fulfillmentTriggered).toBe(false);
    expect(medicinesStore[0].stock).toBe(5); // Stock untouched prior to confirmed settlement

    // 4. Deliver signed `payment_payin_completed` webhook -> stays PROCESSING
    const payinWebhookRaw = JSON.stringify({
      type: 'payment_payin_completed',
      data: {
        id: rozoPayId,
        orderId: orderNumber,
        status: 'payment_payin_completed',
        source_tx_hash: payinHash,
        destination: {
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenAddress: baseUsdcAddr,
          receiverAddress: merchantWallet,
          amount: quotedUsdc,
        },
        metadata: { orderNumber, mongoOrderId: createdOrderId },
      },
    });
    const payinSig = signRawWebhook(payinWebhookRaw);
    const payinHookRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Signature', payinSig.headerSig)
      .set('X-Rozo-Timestamp', payinSig.tsMs)
      .send(payinWebhookRaw);

    expect(payinHookRes.status).toBe(200);
    expect(paymentsStore[0].status).toBe('PROCESSING');
    expect(ordersStore[0].status).toBe('PENDING_PAYMENT');

    // Duplicate payin webhook -> deduplicated
    const dupPayinSig = signRawWebhook(payinWebhookRaw);
    const dupPayinRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Signature', dupPayinSig.headerSig)
      .set('X-Rozo-Timestamp', dupPayinSig.tsMs)
      .send(payinWebhookRaw);
    expect(dupPayinRes.status).toBe(200);
    expect(dupPayinRes.body.data.deduplicated).toBe(true);

    // 5. Deliver signed `payment_payout_completed` webhook -> verifies independently via ROZO API -> PAID + single fulfillment
    remoteStage = 'payout';
    const payoutWebhookRaw = JSON.stringify({
      type: 'payment_payout_completed',
      data: {
        id: rozoPayId,
        orderId: orderNumber,
        status: 'payment_payout_completed',
        source_tx_hash: payinHash,
        destination_tx_hash: payoutHash,
        destination: {
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenAddress: baseUsdcAddr,
          receiverAddress: merchantWallet,
          amount: quotedUsdc,
          txHash: payoutHash,
        },
        metadata: { orderNumber, mongoOrderId: createdOrderId },
      },
    });
    const payoutSig = signRawWebhook(payoutWebhookRaw);
    const payoutHookRes = await request(app)
      .post('/api/payments/rozo/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Rozo-Signature', payoutSig.headerSig)
      .set('X-Rozo-Timestamp', payoutSig.tsMs)
      .send(payoutWebhookRaw);

    expect(payoutHookRes.status).toBe(200);
    expect(paymentsStore[0].status).toBe('PAID');
    expect(paymentsStore[0].paymentTxHash).toBe(payinHash);
    expect(paymentsStore[0].settlementTxHash).toBe(payoutHash);
    expect(paymentsStore[0].verifiedAt).toBeTruthy();
    expect(ordersStore[0].status).toBe('PAID');
    expect(ordersStore[0].fulfillment.triggered).toBe(true);
    expect(medicinesStore[0].stock).toBe(3); // 5 - 2 = 3
    expect(cartsStore[0].items).toHaveLength(0);
    expect(notificationsStore.length).toBeGreaterThanOrEqual(1);

    // 6. Status polling & history work for owner, while unauthorized Customer B is blocked
    const statusResA = await request(app)
      .get(`/api/payments/rozo/status/${createdOrderId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(statusResA.status).toBe(200);
    expect(statusResA.body.data.isPaid).toBe(true);
    expect(statusResA.body.data.paymentStatus).toBe('PAID');
    expect(statusResA.body.data.payment.settlementTxHash).toBe(payoutHash);

    const statusResB = await request(app)
      .get(`/api/payments/rozo/status/${createdOrderId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(statusResB.status).toBe(403);

    const historyResA = await request(app)
      .get('/api/payments/rozo/history')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(historyResA.status).toBe(200);
    expect(historyResA.body.data.payments).toHaveLength(1);
    expect(historyResA.body.data.payments[0].status).toBe('PAID');
  });

  it('prevents overselling under concurrent ROZO settlements and prevents double-fulfillment on concurrent duplicate webhooks (#25)', async () => {
    // Stock of medId2 is 3; two concurrent settlements each request quantity 2 -> max 1 succeeds!
    const orderId1 = new mongoose.Types.ObjectId();
    const orderId2 = new mongoose.Types.ObjectId();
    const payId1 = new mongoose.Types.ObjectId();
    const payId2 = new mongoose.Types.ObjectId();

    const commonItem = [
      {
        medicineId: medId2,
        name: 'GlucoBalance Tablets',
        sku: 'MED-GLUCO-2',
        quantity: 2,
        price: 300,
        discountPrice: 250,
        requiresPrescription: false,
      },
    ];

    ordersStore.push(
      makeSavableDoc(ordersStore, {
        _id: orderId1,
        orderNumber: 'ORD-CONC-1',
        userId: userIdA,
        items: commonItem,
        total: 525,
        status: 'PENDING_PAYMENT',
        payment: { provider: 'rozo', status: 'PROCESSING', rozoPaymentId: 'rozo_conc_1' },
        paymentHistory: [],
        fulfillment: { triggered: false, fulfillmentStatus: 'AWAITING_PAYMENT' },
      }),
      makeSavableDoc(ordersStore, {
        _id: orderId2,
        orderNumber: 'ORD-CONC-2',
        userId: userIdB,
        items: commonItem,
        total: 525,
        status: 'PENDING_PAYMENT',
        payment: { provider: 'rozo', status: 'PROCESSING', rozoPaymentId: 'rozo_conc_2' },
        paymentHistory: [],
        fulfillment: { triggered: false, fulfillmentStatus: 'AWAITING_PAYMENT' },
      })
    );

    paymentsStore.push(
      makeSavableDoc(paymentsStore, {
        _id: payId1,
        orderId: orderId1,
        orderNumber: 'ORD-CONC-1',
        userId: userIdA,
        attemptNumber: 1,
        provider: 'rozo',
        rozoAppId: 'rozoSandbox',
        rozoPaymentId: 'rozo_conc_1',
        originalAmountInr: 525,
        quotedUsdcAmount: '6.176471',
        quotedUsdcNumeric: 6.176471,
        chainId: 8453,
        blockchainNetwork: 'Base',
        tokenSymbol: 'USDC',
        tokenContractAddress: baseUsdcAddr,
        receivingWalletAddress: merchantWallet,
        status: 'PROCESSING',
        statusHistory: [],
      }),
      makeSavableDoc(paymentsStore, {
        _id: payId2,
        orderId: orderId2,
        orderNumber: 'ORD-CONC-2',
        userId: userIdB,
        attemptNumber: 1,
        provider: 'rozo',
        rozoAppId: 'rozoSandbox',
        rozoPaymentId: 'rozo_conc_2',
        originalAmountInr: 525,
        quotedUsdcAmount: '6.176471',
        quotedUsdcNumeric: 6.176471,
        chainId: 8453,
        blockchainNetwork: 'Base',
        tokenSymbol: 'USDC',
        tokenContractAddress: baseUsdcAddr,
        receivingWalletAddress: merchantWallet,
        status: 'PROCESSING',
        statusHistory: [],
      })
    );

    const results = await Promise.allSettled([
      applyRozoPaymentTransition({
        paymentId: payId1,
        orderId: orderId1,
        targetStatus: 'PAID',
        paidUsdcAmount: '6.176471',
        settlementTxHash: `0x${'1'.repeat(64)}`,
        reason: 'Concurrent settle 1',
        actorType: 'WEBHOOK',
        actorId: 'test',
      }),
      applyRozoPaymentTransition({
        paymentId: payId2,
        orderId: orderId2,
        targetStatus: 'PAID',
        paidUsdcAmount: '6.176471',
        settlementTxHash: `0x${'2'.repeat(64)}`,
        reason: 'Concurrent settle 2',
        actorType: 'WEBHOOK',
        actorId: 'test',
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason?.message || '')).toContain('Insufficient inventory');
    expect(medicinesStore[1].stock).toBe(1); // 3 - 2 = 1; never oversold!

    // Concurrent webhook delivery race for the same matched ROZO payment event key
    const orderId3 = new mongoose.Types.ObjectId();
    const payId3 = new mongoose.Types.ObjectId();
    const rozoRaceId = 'rozo_conc_race_003';
    const raceSettleHash = `0x${'f'.repeat(64)}`;
    medicinesStore[1].stock = 5;

    ordersStore.push(
      makeSavableDoc(ordersStore, {
        _id: orderId3,
        orderNumber: 'ORD-CONC-RACE-3',
        userId: userIdA,
        items: [
          {
            medicineId: medId2,
            name: 'GlucoBalance Tablets',
            sku: 'MED-GLUCO-2',
            quantity: 1,
            price: 300,
            discountPrice: 250,
            requiresPrescription: false,
          },
        ],
        total: 349,
        status: 'PENDING_PAYMENT',
        payment: { provider: 'rozo', status: 'PROCESSING', rozoPaymentId: rozoRaceId },
        paymentHistory: [],
        fulfillment: { triggered: false, fulfillmentStatus: 'AWAITING_PAYMENT' },
      })
    );
    paymentsStore.push(
      makeSavableDoc(paymentsStore, {
        _id: payId3,
        orderId: orderId3,
        orderNumber: 'ORD-CONC-RACE-3',
        userId: userIdA,
        attemptNumber: 1,
        provider: 'rozo',
        rozoAppId: 'rozoSandbox',
        rozoPaymentId: rozoRaceId,
        originalAmountInr: 349,
        quotedUsdcAmount: '4.105882',
        quotedUsdcNumeric: 4.105882,
        chainId: 8453,
        blockchainNetwork: 'Base',
        tokenSymbol: 'USDC',
        tokenContractAddress: baseUsdcAddr,
        receivingWalletAddress: merchantWallet,
        status: 'PROCESSING',
        statusHistory: [],
      })
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            id: rozoRaceId,
            appId: ENV.ROZO_APP_ID,
            orderId: 'ORD-CONC-RACE-3',
            externalId: orderId3.toString(),
            status: 'payment_payout_completed',
            destination: {
              chainId: 8453,
              tokenSymbol: 'USDC',
              tokenAddress: baseUsdcAddr,
              receiverAddress: merchantWallet,
              amount: '4.105882',
              txHash: raceSettleHash,
            },
            destination_tx_hash: raceSettleHash,
            metadata: {
              appId: ENV.ROZO_APP_ID,
              orderNumber: 'ORD-CONC-RACE-3',
              mongoOrderId: orderId3.toString(),
            },
          }),
          { status: 200 }
        )
      )
    );

    const concWebhookBody = JSON.stringify({
      type: 'payment_payout_completed',
      data: {
        id: rozoRaceId,
        orderId: 'ORD-CONC-RACE-3',
        status: 'payment_payout_completed',
        destination_tx_hash: raceSettleHash,
        destination: {
          chainId: 8453,
          tokenSymbol: 'USDC',
          tokenAddress: baseUsdcAddr,
          receiverAddress: merchantWallet,
          amount: '4.105882',
          txHash: raceSettleHash,
        },
        metadata: { orderNumber: 'ORD-CONC-RACE-3', mongoOrderId: orderId3.toString() },
      },
    });
    const sig1 = signRawWebhook(concWebhookBody);
    const sig2 = signRawWebhook(concWebhookBody);

    const [wh1, wh2] = await Promise.all([
      request(app)
        .post('/api/payments/rozo/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Rozo-Signature', sig1.headerSig)
        .set('X-Rozo-Timestamp', sig1.tsMs)
        .send(concWebhookBody),
      request(app)
        .post('/api/payments/rozo/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Rozo-Signature', sig2.headerSig)
        .set('X-Rozo-Timestamp', sig2.tsMs)
        .send(concWebhookBody),
    ]);

    expect(webhookEventsStore.filter((e) => e.rozoPaymentId === rozoRaceId)).toHaveLength(1);
    expect([200, 409]).toContain(wh1.status);
    expect([200, 409]).toContain(wh2.status);
    expect(ordersStore.find((o) => String(o._id) === String(orderId3))?.status).toBe('PAID');
    expect(medicinesStore[1].stock).toBe(4); // Strictly decremented once (5 - 1 = 4)
  });

  it('preserves existing SandboxPaymentProvider and non-ROZO COD / Mock order flows (#26)', async () => {
    // 1. Direct paymentService (SandboxPaymentProvider) contract
    const createdPay = await paymentService.createPayment({
      amount: 550,
      currency: 'INR',
      description: 'Order payment',
      customer: { name: 'Aarav', email: 'aarav@medicare.health' },
    });
    expect(createdPay.provider).toBe('sandbox');
    expect(createdPay.status).toBe('COMPLETED');
    expect(createdPay.transactionId).toMatch(/^txn_sandbox_/);

    const verifiedPay = await paymentService.verifyPayment(createdPay.transactionId!);
    expect(verifiedPay.status).toBe('COMPLETED');
    expect(verifiedPay.transactionId).toBe(createdPay.transactionId);
    const refundedPay = await paymentService.refundPayment(createdPay.transactionId!, 550);
    expect(refundedPay.status).toBe('REFUNDED');
    expect(refundedPay.transactionId).toBe(`ref_${createdPay.transactionId}`);

    // 2. Existing POST /api/orders with paymentMethod: 'cod'
    const tokenA = makeAuthToken(usersStore[0]);
    const codRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        paymentMethod: 'cod',
        shippingAddress: {
          fullName: 'Aarav Sharma',
          phone: '+919876543210',
          addressLine1: '10 MG Road',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560001',
          country: 'India',
        },
        items: [{ medicineId: medId1.toString(), quantity: 1 }],
      });

    expect(codRes.status).toBe(201);
    expect(codRes.body.data.payment.provider).toBe('cod');
    expect(codRes.body.data.payment.status).toBe('PENDING');
    expect(codRes.body.data.status).toBe('PROCESSING');
    expect(medicinesStore[0].stock).toBe(4);
    expect(paymentsStore).toHaveLength(0); // Existing non-ROZO order does not touch ROZO Payment collection

    // 3. Existing POST /api/orders with paymentMethod: 'mock' (SandboxPaymentProvider)
    const mockRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        paymentMethod: 'mock',
        shippingAddress: {
          fullName: 'Aarav Sharma',
          phone: '+919876543210',
          addressLine1: '10 MG Road',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560001',
          country: 'India',
        },
        items: [{ medicineId: medId2.toString(), quantity: 1 }],
      });

    expect(mockRes.status).toBe(201);
    expect(mockRes.body.data.payment.provider).toBe('sandbox');
    expect(mockRes.body.data.payment.status).toBe('COMPLETED');
    expect(medicinesStore[1].stock).toBe(2);
  });

  it('preserves existing Cart API and Customer Dashboard / Orders endpoints alongside ROZO orders (#27)', async () => {
    const tokenA = makeAuthToken(usersStore[0]);
    const tokenB = makeAuthToken(usersStore[1]);

    // Cart lifecycle: add -> get -> update quantity
    await request(app)
      .post('/api/cart/items')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ medicineId: medId1.toString(), quantity: 1 });

    const patchRes = await request(app)
      .patch(`/api/cart/items/${medId1.toString()}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ quantity: 2 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.summary.itemCount).toBe(2);

    const getCartRes = await request(app)
      .get('/api/cart')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(getCartRes.status).toBe(200);
    expect(getCartRes.body.data.cart.items).toHaveLength(1);

    // Seed mixed COD + ROZO orders for Customer A
    const codOrderId = new mongoose.Types.ObjectId();
    const rozoOrderId = new mongoose.Types.ObjectId();
    const rozoPaymentId = new mongoose.Types.ObjectId();

    ordersStore.push(
      makeSavableDoc(ordersStore, {
        _id: codOrderId,
        orderNumber: 'ORD-COD-101',
        userId: userIdA,
        items: [{ medicineId: medId2, name: 'GlucoBalance Tablets', quantity: 1, price: 300 }],
        total: 349,
        status: 'PROCESSING',
        payment: { provider: 'cod', status: 'PENDING' },
      }),
      makeSavableDoc(ordersStore, {
        _id: rozoOrderId,
        orderNumber: 'ORD-ROZO-102',
        userId: userIdA,
        items: [{ medicineId: medId1, name: 'CardioCare Softgels', quantity: 2, price: 600 }],
        total: 1050,
        status: 'PENDING_PAYMENT',
        payment: {
          provider: 'rozo',
          status: 'FAILED',
          rozoPaymentId: 'rozo_dash_102',
          blockchainNetwork: 'Base',
          quotedUsdcAmount: '12.352941',
        },
      })
    );
    paymentsStore.push(
      makeSavableDoc(paymentsStore, {
        _id: rozoPaymentId,
        orderId: rozoOrderId,
        orderNumber: 'ORD-ROZO-102',
        userId: userIdA,
        attemptNumber: 1,
        provider: 'rozo',
        rozoPaymentId: 'rozo_dash_102',
        originalAmountInr: 1050,
        quotedUsdcAmount: '12.352941',
        blockchainNetwork: 'Base',
        chainId: 8453,
        tokenSymbol: 'USDC',
        status: 'FAILED',
        paymentCreatedAt: new Date(),
      })
    );

    const summaryRes = await request(app)
      .get('/api/user/dashboard-summary')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.metrics.totalOrders).toBe(2);
    expect(summaryRes.body.data.metrics.rozoPaymentsCount).toBe(1);
    expect(summaryRes.body.data.recentPayments).toHaveLength(1);

    const myOrdersRes = await request(app)
      .get('/api/orders/my')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(myOrdersRes.status).toBe(200);
    expect(myOrdersRes.body.data.orders).toHaveLength(2);

    const rozoOrderDto = myOrdersRes.body.data.orders.find(
      (o: any) => o.orderNumber === 'ORD-ROZO-102'
    );
    expect(rozoOrderDto.canRetryPayment).toBe(true);

    // Cross-customer isolation on order detail
    const crossOrderRes = await request(app)
      .get(`/api/orders/${rozoOrderId.toString()}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossOrderRes.status).toBe(403);
  });
});

