/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STATIC_PAGES?: string;
  readonly VITE_IQ_GATEWAY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
