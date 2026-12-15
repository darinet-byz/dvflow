/**
 * Binding environment backend (04 §13, 06 §4).
 *
 * Semuanya SECRET backend. Tidak satu pun boleh muncul di bundle frontend
 * (`.env.example` hanya memuat `VITE_*`).
 */
export type Env = {
  /** Base64-encoded 32-byte AES key for integration credentials. */
  INTEGRATION_ENCRYPTION_KEY?: string
  /** URL project Supabase, mis. `https://xxxx.supabase.co`. */
  SUPABASE_URL: string
  /** Service key. Hanya backend (04 §5). */
  SUPABASE_SECRET_KEY: string
  /** Private key ES256 dalam PKCS#8 PEM. */
  APP_JWT_PRIVATE_KEY: string
  /** `kid` yang sama dengan signing key yang di-trust Supabase (A3). */
  APP_JWT_KEY_ID: string
  /**
   * Secret path webhook OrderOnline (01 §20). Bila tidak diset, seluruh
   * permintaan webhook ditolak 404 — gagal-tertutup.
   */
  ORDERONLINE_WEBHOOK_SECRET?: string
  /**
   * `"true"` untuk mengizinkan destination webinar non-HTTPS (mis. localhost) —
   * hanya untuk pengembangan. Default `false` (05 §F08).
   */
  ALLOW_INSECURE_WEBINAR_DESTINATION?: string
  /** `"true"` untuk mengizinkan Master Admin (developer/owner) membuat role setingkat (default false). */
  ALLOW_MASTER_ADMIN_CREATE_MASTER?: string
  /** Daftar origin tambahan yang diizinkan, dipisah koma (opsional). */
  APP_ALLOWED_ORIGINS?: string
  /**
   * Secret pemicu cron WA Admin Bot. Header `X-WA-Cron-Secret` harus sama.
   * Bila kosong, endpoint internal ditolak 404 (gagal-tertutup).
   */
  WA_CRON_SECRET?: string
  /**
   * Secret path webhook masuk Fonnte (A82). Bila kosong, webhook Citta
   * ditolak 404 — gagal-tertutup.
   */
  FONNTE_WEBHOOK_SECRET?: string
  /** Override base URL Fonnte; dipakai test dan bila gateway memakai domain lain. */
  WA_FONNTE_BASE_URL?: string
  /** Override base URL Scalev API v3; default `https://api.scalev.com`. */
  SCALEV_API_BASE_URL?: string
  /** Maksimum pesan per pemanggilan cron (default 10, dibatasi 25). */
  WA_BATCH_LIMIT?: string
  /** Jeda antar pesan dalam satu run (default 1500 ms). */
  WA_SEND_DELAY_MS?: string
  /** Commit deploy Cloudflare Pages; dipakai sebagai versi cache aset skrip QR. */
  CF_PAGES_COMMIT_SHA?: string
}
