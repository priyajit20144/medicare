/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_ROZO_APP_ID?: string;
  readonly VITE_ROZO_APP_NAME?: string;
  readonly VITE_ROZO_APP_DESCRIPTION?: string;
  readonly VITE_ROZO_APP_URL?: string;
  readonly VITE_ROZO_MERCHANT_ADDRESS?: string;
  readonly VITE_ROZO_SETTLEMENT_CHAIN_ID?: string;
  readonly VITE_ROZO_SETTLEMENT_TOKEN?: string;
  readonly VITE_ROZO_ALLOWED_SETTLEMENT_ROUTES?: string;
  readonly VITE_ROZO_ALLOWED_PAYIN_CHAINS?: string;
  readonly VITE_ROZO_API_VERSION?: string;
  readonly VITE_ROZO_PAY_API_URL?: string;
  readonly VITE_ROZO_BASE_RPC_URL?: string;
  readonly VITE_ROZO_DEBUG?: string;
  readonly VITE_ROZO_TELEMETRY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
