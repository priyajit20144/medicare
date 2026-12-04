import dotenv from 'dotenv';
import path from 'path';

// Load .env from workspace root or current directory with override support
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), override: true });
dotenv.config({ path: path.resolve(__dirname, '../../.env'), override: true });
dotenv.config({ override: true });

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT || '5000', 10),
  APP_URL: process.env.APP_URL || process.env.FRONTEND_URL || 'http://localhost:5173',
  API_URL: process.env.API_URL || 'http://localhost:5000',
  MONGODB_URI: process.env.MONGODB_URI || '',
  JWT_SECRET: process.env.JWT_SECRET || 'REPLACE_WITH_YOUR_JWT_SECRET',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  SESSION_SECRET: process.env.SESSION_SECRET || 'REPLACE_WITH_YOUR_SESSION_SECRET',
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:5173',
  STORAGE_PROVIDER: process.env.STORAGE_PROVIDER || 'local',
  UPLOAD_DIR: process.env.UPLOAD_DIR || './uploads',
  MAX_FILE_SIZE_MB: parseInt(process.env.MAX_FILE_SIZE_MB || '10', 10),
  PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER || 'mock',
  PAYMENT_SECRET: process.env.PAYMENT_SECRET || '',
  // SMTP / Email Service
  SMTP_HOST: process.env.SMTP_HOST || 'smtp-relay.brevo.com',
  SMTP_PORT: parseInt(process.env.SMTP_PORT || '587', 10),
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASSWORD: process.env.SMTP_PASSWORD || '',
  SMTP_FROM_EMAIL: process.env.SMTP_FROM_EMAIL || 'kayaroy345@gmail.com',
  SMTP_FROM_NAME: process.env.SMTP_FROM_NAME || 'Medicare',
  BREVO_API_KEY: process.env.BREVO_API_KEY || '',
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5173',
  AUTH0_AUDIENCE: process.env.AUTH0_AUDIENCE || 'http://localhost:5000',
  AUTH0_DOMAIN: process.env.AUTH0_DOMAIN || '',
  AUTH0_ISSUER_URL: process.env.AUTH0_ISSUER_URL || (process.env.AUTH0_DOMAIN ? `https://${process.env.AUTH0_DOMAIN}/` : ''),
  AUTH0_API_ID: process.env.AUTH0_API_ID || '6abc42caa9ce5f0ef7176151',
  // ROZO Intent Pay (Server-side secret credentials & Base USDC default settlement)
  ROZO_API_BASE_URL:
    process.env.ROZO_API_BASE_URL || 'https://intentapiv4.rozo.ai/functions/v1/payment-api',
  ROZO_APP_ID: process.env.ROZO_APP_ID || 'rozoSandbox',
  ROZO_API_KEY: process.env.ROZO_API_KEY || '',
  ROZO_WEBHOOK_SECRET: process.env.ROZO_WEBHOOK_SECRET || '',
  ROZO_MERCHANT_WALLET: process.env.ROZO_MERCHANT_WALLET || '',
  ROZO_SETTLEMENT_CHAIN_ID: parseInt(process.env.ROZO_SETTLEMENT_CHAIN_ID || '8453', 10),
  ROZO_SETTLEMENT_TOKEN:
    process.env.ROZO_SETTLEMENT_TOKEN || '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  ROZO_ALLOWED_SETTLEMENT_ROUTES:
    process.env.ROZO_ALLOWED_SETTLEMENT_ROUTES ||
    '8453:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  ROZO_ALLOWED_PAYIN_CHAINS: process.env.ROZO_ALLOWED_PAYIN_CHAINS || '',
  ROZO_WEBHOOK_TOLERANCE_SECONDS: parseInt(
    process.env.ROZO_WEBHOOK_TOLERANCE_SECONDS || '300',
    10
  ),
  ROZO_INR_PER_USD_FALLBACK: Number(process.env.ROZO_INR_PER_USD_FALLBACK || '85'),
};

export const isDev = ENV.NODE_ENV === 'development';
export const isProd = ENV.NODE_ENV === 'production';
