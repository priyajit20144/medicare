import express from 'express';
import { handleRozoWebhook } from '../controllers/rozoPaymentController';

/**
 * Dedicated webhook router mounted BEFORE ordinary express.json() middleware so
 * POST /api/payments/rozo/webhook always receives the untouched raw request Buffer
 * and verifies X-Rozo-Signature prior to any JSON parsing.
 */
const rozoWebhookRouter = express.Router();

rozoWebhookRouter.post(
  '/rozo/webhook',
  express.raw({
    type: '*/*',
    limit: '2mb',
  }),
  handleRozoWebhook
);

export default rozoWebhookRouter;

