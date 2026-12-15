import type { ProductConfigSet } from '../types'
import { validateProductNameInput, type ProductNameField, type ProductNameInput } from './product-name'
import { parseProductRaw, type ParsedProductValid, type ProductParseFailureReason } from './product-parser'
import { normalizeBatch, normalizeCode } from './text'

/**
 * Domain Katalog Scalev (A112).
 *
 * Menyatukan tiga aturan inti Fase 3 secara murni (tanpa I/O):
 *   1. `buildCanonicalVariantCode` — menghasilkan Format 1 paling pendek
 *      (`[PRODUCT][ADV][TYPE][BATCH] - [SESSION] - [CITY]`) pada level VARIAN
 *      dengan Hard Guard round-trip `parseProductRaw()`.
 *   2. `extractScalevVariantDimensions` — mengurai 6 variabel produk dari data
 *      produk/varian Scalev (baik buatan DVFlow maupun buatan manual advertiser
 *      di dashboard Scalev) untuk tombol "Sinkronisasi Produk" on-demand.
 *   3. `buildScalevDirectCheckoutSnippet` — generator Output 2 (Embed Code
 *      Checkout Mandiri HTML+JS) siap tempel di LP advertiser (Berdu/WP/custom).
 */

export const SCALEV_TOPOLOGIES = ['multi_variant', 'single_variant'] as const
export type ScalevTopology = (typeof SCALEV_TOPOLOGIES)[number]

export const SCALEV_SOURCE_ORIGINS = [
  'dvflow_multi_variant',
  'dvflow_single_variant',
  'scalev_manual_sync',
] as const
export type ScalevSourceOrigin = (typeof SCALEV_SOURCE_ORIGINS)[number]

export const EVENT_PUBLISH_STATUSES = ['open', 'limited', 'sold_out', 'hidden'] as const
export type EventPublishStatus = (typeof EVENT_PUBLISH_STATUSES)[number]

export const CATEGORY_DEFAULT_EVENT_TYPE_CODE: Record<'Seminar' | 'Webinar' | 'Workshop', string> = {
  Seminar: 'SO',
  Webinar: 'WO',
  Workshop: 'WS',
}

export type CanonicalVariantCodeResult =
  | { ok: true; variantCode: string; parsed: ParsedProductValid }
  | {
      ok: false
      reason: 'INVALID_INPUT' | ProductParseFailureReason | 'ROUND_TRIP_MISMATCH'
      errors?: Partial<Record<ProductNameField, string>>
      detail: string
    }

/**
 * Bangun kode varian Format 1 paling pendek dan wajib lolos uji bolak-balik
 * `parseProductRaw()` terhadap katalog konfigurasi aktual (A75/A112).
 */
export function buildCanonicalVariantCode(
  slot: ProductNameInput,
  config: ProductConfigSet,
): CanonicalVariantCodeResult {
  const validated = validateProductNameInput(slot)
  if (!validated.ok) {
    return {
      ok: false,
      reason: 'INVALID_INPUT',
      errors: validated.errors,
      detail: Object.values(validated.errors).join(' '),
    }
  }

  const parsed = parseProductRaw(validated.value, config)
  if (parsed.product_parse_status !== 'valid') {
    return {
      ok: false,
      reason: parsed.failure_reason,
      detail: `Kode varian "${validated.value}" tidak lulus verifikasi parser DVFlow (${parsed.failure_reason}).`,
    }
  }

  const expectedBatch = normalizeBatch(slot.batch)
  const matches =
    normalizeCode(parsed.product_code) === normalizeCode(slot.productCode)
    && normalizeCode(parsed.advertiser_code) === normalizeCode(slot.advertiserCode)
    && normalizeCode(parsed.event_type_code) === normalizeCode(slot.typeCode)
    && normalizeBatch(parsed.batch) === expectedBatch
    && normalizeCode(parsed.session) === normalizeCode(slot.sessionCode)
    && parsed.city.trim().toLowerCase() === slot.city.trim().toLowerCase()

  if (!matches) {
    return {
      ok: false,
      reason: 'ROUND_TRIP_MISMATCH',
      detail: `Kode varian "${validated.value}" terurai menjadi dimensi berbeda pada parser DVFlow.`,
    }
  }

  return { ok: true, variantCode: validated.value, parsed }
}

export type ScalevRawVariantInput = {
  sku?: string | null
  fullname?: string | null
  name?: string | null
}

export type ScalevRawProductInput = {
  name?: string | null
}

export type ScalevMatchedFrom = 'variant.sku' | 'variant.fullname' | 'variant.name' | 'product.name'

export type ExtractScalevVariantResult =
  | {
      ok: true
      variantCode: string
      matchedFrom: ScalevMatchedFrom
      rawMatched: string
      parsed: ParsedProductValid
    }
  | {
      ok: false
      reason: ProductParseFailureReason | 'NO_CANDIDATE_TEXT'
      tried: string[]
    }

/**
 * Cocokkan satu varian dari API Scalev ke 6 variabel kode produk DVFlow.
 *
 * Menerima ketiga format sah DVFlow (Format 1, 2, dan 3) dari `sku`, `fullname`,
 * `name`, atau fallback `product.name`, lalu menormalisasi `variantCode` ke
 * Format 1 kanonikal agar konsisten di seluruh tabel & filter.
 */
export function extractScalevVariantDimensions(
  variant: ScalevRawVariantInput,
  product: ScalevRawProductInput,
  config: ProductConfigSet,
): ExtractScalevVariantResult {
  const candidates: Array<{ source: ScalevMatchedFrom; raw: string }> = []
  const seen = new Set<string>()
  const push = (source: ScalevMatchedFrom, value: string | null | undefined) => {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed === '' || seen.has(trimmed)) return
    seen.add(trimmed)
    candidates.push({ source, raw: trimmed })
  }

  push('variant.sku', variant.sku)
  push('variant.fullname', variant.fullname)
  push('variant.name', variant.name)
  push('product.name', product.name)

  if (candidates.length === 0) {
    return { ok: false, reason: 'NO_CANDIDATE_TEXT', tried: [] }
  }

  let lastReason: ProductParseFailureReason = 'EMPTY_PRODUCT_RAW'
  for (const candidate of candidates) {
    const parsed = parseProductRaw(candidate.raw, config)
    if (parsed.product_parse_status === 'valid') {
      const canonical = validateProductNameInput({
        productCode: parsed.product_code,
        advertiserCode: parsed.advertiser_code,
        typeCode: parsed.event_type_code,
        batch: parsed.batch,
        sessionCode: parsed.session,
        city: parsed.city,
      })
      const variantCode = canonical.ok ? canonical.value : candidate.raw
      return {
        ok: true,
        variantCode,
        matchedFrom: candidate.source,
        rawMatched: candidate.raw,
        parsed,
      }
    }
    lastReason = parsed.failure_reason
  }

  return {
    ok: false,
    reason: lastReason,
    tried: candidates.map((c) => c.raw),
  }
}

export type DirectCheckoutSnippetParams = {
  storeId: string | null
  storefrontApiKey: string | null
  variantUniqueId: string
  variantCode: string
  productTitle: string
  price: number
  apiBaseUrl?: string
  buttonLabel?: string
}

/**
 * Bangun Output 2: Embed Code Checkout Mandiri (HTML + JS) untuk LP advertiser
 * yang ingin membuat form checkout sendiri langsung di domainnya (tanpa CO Page).
 */
export function buildScalevDirectCheckoutSnippet(params: DirectCheckoutSnippetParams): string {
  const apiBase = (params.apiBaseUrl ?? 'https://api.scalev.com').replace(/\/+$/, '')
  const storeId = (params.storeId ?? '').trim() || 'ISI_STORE_ID_SCALEV'
  const sfpk = (params.storefrontApiKey ?? '').trim() || 'ISI_STOREFRONT_API_KEY_SFPK'
  const buttonLabel = (params.buttonLabel ?? 'Lanjut ke Pembayaran').trim() || 'Lanjut ke Pembayaran'
  const safeId = params.variantUniqueId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'item'
  const formId = `dvflow-scalev-co-${safeId}`
  const priceLabel = params.price > 0
    ? `Rp ${Math.round(params.price).toLocaleString('id-ID')}`
    : 'Gratis / Sesuai Paket'

  return [
    `<!-- DVFlow x Scalev Direct Checkout (${escapeHtmlComment(params.variantCode)}) -->`,
    `<div id="${formId}-wrap" style="max-width:440px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;font-family:system-ui,-apple-system,sans-serif;background:#fff;">`,
    `  <div style="margin-bottom:14px;">`,
    `    <div style="font-weight:700;font-size:16px;color:#0f172a;">${escapeHtml(params.productTitle)}</div>`,
    `    <div style="font-size:13px;color:#475569;margin-top:4px;">${escapeHtml(params.variantCode)} &middot; <strong>${escapeHtml(priceLabel)}</strong></div>`,
    `  </div>`,
    `  <form id="${formId}" style="display:grid;gap:10px;">`,
    `    <input name="customer_name" type="text" required placeholder="Nama Lengkap" style="padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;" />`,
    `    <input name="customer_phone" type="tel" required placeholder="Nomor WhatsApp (mis. 08123456789)" style="padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;" />`,
    `    <input name="customer_email" type="email" required placeholder="Alamat Email" style="padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;" />`,
    `    <button type="submit" style="padding:12px 16px;border:0;border-radius:8px;background:#0f766e;color:#fff;font-weight:600;font-size:15px;cursor:pointer;">${escapeHtml(buttonLabel)}</button>`,
    `    <div data-role="status" style="font-size:13px;color:#b91c1c;min-height:18px;"></div>`,
    `  </form>`,
    `</div>`,
    `<script>`,
    `(function(){`,
    `  var form = document.getElementById(${JSON.stringify(formId)});`,
    `  if (!form) return;`,
    `  var statusEl = form.querySelector('[data-role="status"]');`,
    `  var btn = form.querySelector('button[type="submit"]');`,
    `  function normalizePhone(v){`,
    `    var d = String(v || '').replace(/[^0-9]/g, '');`,
    `    if (d.indexOf('0') === 0) return '62' + d.slice(1);`,
    `    if (d.indexOf('8') === 0) return '62' + d;`,
    `    return d;`,
    `  }`,
    `  form.addEventListener('submit', async function(ev){`,
    `    ev.preventDefault();`,
    `    statusEl.textContent = '';`,
    `    btn.disabled = true;`,
    `    var prevText = btn.textContent;`,
    `    btn.textContent = 'Memproses pesanan...';`,
    `    try {`,
    `      var fd = new FormData(form);`,
    `      var res = await fetch(${JSON.stringify(`${apiBase}/v3/stores/${encodeURIComponent(storeId)}/public/checkout`)}, {`,
    `        method: 'POST',`,
    `        headers: {`,
    `          'Content-Type': 'application/json',`,
    `          'X-Scalev-Storefront-Api-Key': ${JSON.stringify(sfpk)}`,
    `        },`,
    `        body: JSON.stringify({`,
    `          customer_name: String(fd.get('customer_name') || '').trim(),`,
    `          customer_phone: normalizePhone(fd.get('customer_phone')),`,
    `          customer_email: String(fd.get('customer_email') || '').trim(),`,
    `          items: [{ type: 'variant', variant_id: ${JSON.stringify(params.variantUniqueId)}, quantity: 1 }],`,
    `          payment_method: 'payment_link'`,
    `        })`,
    `      });`,
    `      var json = await res.json().catch(function(){ return {}; });`,
    `      var payload = (json && json.data) ? json.data : json;`,
    `      var redirectUrl = payload && (payload.redirect_url || payload.redirectUrl);`,
    `      if (!res.ok || !redirectUrl) {`,
    `        throw new Error((json && (json.message || json.error)) || 'Checkout gagal diproses.');`,
    `      }`,
    `      window.location.assign(redirectUrl);`,
    `    } catch (err) {`,
    `      statusEl.textContent = (err && err.message) ? err.message : 'Terjadi kendala. Coba lagi.';`,
    `      btn.disabled = false;`,
    `      btn.textContent = prevText;`,
    `    }`,
    `  });`,
    `})();`,
    `</script>`,
  ].join('\n')
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function escapeHtmlComment(value: string): string {
  return value.replaceAll('--', '- -')
}
