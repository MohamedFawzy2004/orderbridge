/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" only in the isolated demo build: shows the non-dismissible demo banner (SCR-22). */
  readonly VITE_DEMO_MODE?: string;
}
