/// <reference types="vite/client" />

/** The full commit SHA this build was made from (#270), fixed at build time. */
declare const __SOURCE_TASTER_SOURCE_REVISION__: string;

interface ImportMetaEnv {
  readonly VITE_SOURCE_TASTER_MODE?: "standalone" | "hosted";
  readonly VITE_SOURCE_TASTER_SERVICE_URL?: string;
  readonly VITE_SOURCE_TASTER_SENSITIVE_ACCOUNT_ACTIONS?:
    "enabled" | "disabled";
  /** Origin of the public website for help, contact and legal links (#115). */
  readonly VITE_SOURCE_TASTER_WEBSITE_URL?: string;
}
