import { CHECKIN_QR_ELEMENT_ID, mountCheckinQr } from './qr'
import { watchCheckin } from './watch'

/**
 * Entry skrip QR halaman tiket peserta.
 *
 * Berkas ini dibangun menjadi `assets/ticket-qr.js` (lihat `vite.config.ts`) dan
 * dirujuk oleh HTML yang dirender backend. Halaman itu adalah HTML biasa tanpa
 * framework: yang dibutuhkan hanya mengganti isi satu `<div>` dengan SVG QR, lalu
 * menunggu check-in agar QR berganti stempel (A19).
 *
 * Sengaja TIDAK memuat React: halaman peserta dibuka di lapangan, sering dengan
 * koneksi buruk, jadi berkasnya harus sekecil mungkin.
 */
function ensureTextEncoder(): void {
  const scope = (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null) as Record<string, unknown> | null
  if (!scope || typeof scope['TextEncoder'] === 'function') return
  scope['TextEncoder'] = class FallbackTextEncoder {
    encode(input: string): Uint8Array {
      const encoded = unescape(encodeURIComponent(input))
      const out = new Uint8Array(encoded.length)
      for (let i = 0; i < encoded.length; i += 1) {
        out[i] = encoded.charCodeAt(i)
      }
      return out
    }
  }
}

function loadPageText(url: string): Promise<string> {
  if (typeof fetch === 'function') {
    return fetch(url, { cache: 'no-store', credentials: 'omit' }).then((res) => res.text())
  }
  return new Promise((resolve, reject) => {
    if (typeof XMLHttpRequest !== 'function') {
      reject(new Error('NO_HTTP_CLIENT'))
      return
    }
    const xhr = new XMLHttpRequest()
    xhr.open('GET', url, true)
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText)
      else reject(new Error(`HTTP_${xhr.status}`))
    }
    xhr.onerror = () => reject(new Error('NETWORK_ERROR'))
    xhr.send()
  })
}

function retryMount(): void {
  ensureTextEncoder()
  const container = document.getElementById(CHECKIN_QR_ELEMENT_ID)
  if (container === null || container.getAttribute('data-qr-ready') === 'true') return
  mountCheckinQr()
}

function start(): void {
  ensureTextEncoder()
  const mounted = mountCheckinQr()

  // Sebagian browser in-app menunda eksekusi/defer sampai tab kembali terlihat.
  // Coba pasang lagi tanpa mengganggu QR yang sudah berhasil. Lingkungan
  // verifikasi Node tidak punya `window`, jadi penjaga ini diperlukan.
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', retryMount)
    window.addEventListener('load', retryMount)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') retryMount()
    })
  }

  if (!mounted) return
  // Lingkungan tanpa `location`/`Promise` (mis. verifikasi artefak di Node / WebView sangat tua) cukup menggambar QR.
  if (
    typeof location === 'undefined' ||
    typeof Promise !== 'function' ||
    (typeof fetch !== 'function' && typeof XMLHttpRequest !== 'function')
  ) {
    return
  }
  try {
    // A62: tiket multi-tiket boleh hadir bertahap; muat ulang ketika jumlah tiket
    // hadir berubah supaya sisa tiket yang bisa dipindai ikut terlihat.
    const countEl = typeof document.querySelector === 'function'
      ? document.querySelector('[data-checkin-count]')
      : null
    const initialCount = countEl ? countEl.getAttribute('data-checkin-count') : null
    watchCheckin({
      url: location.href,
      fetchPage: loadPageText,
      onCheckedIn: () => location.reload(),
      initialCount,
      onChanged: () => location.reload(),
    })
  } catch {
    // Jangan pernah gagalkan tampilan QR hanya karena polling auto-reload tidak didukung.
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true })
} else {
  start()
}
