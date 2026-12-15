import { useMemo, useState } from 'react'
import { buildScalevDirectCheckoutSnippet } from '@dvflow/shared'
import { authorizedRequest } from '../../lib/session'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/Field'
import { Modal } from '../../ui/Overlay'
import { useToast } from '../../ui/Toast'
import type { ScalevCatalogRow } from './types'

type Props = {
  row: ScalevCatalogRow | null
  onClose: () => void
  onUpdated: () => void
}

export function ScalevEmbedCodeModal({ row, onClose, onUpdated }: Props) {
  const toast = useToast()
  const [buttonLabel, setButtonLabel] = useState('Lanjut ke Pembayaran')
  const [coPageUrlInput, setCoPageUrlInput] = useState('')
  const [savingUrl, setSavingUrl] = useState(false)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [lastRowId, setLastRowId] = useState<string | null>(null)

  if (row !== null && row.id !== lastRowId) {
    setLastRowId(row.id)
    setCoPageUrlInput(row.co_page_url ?? '')
    setUrlError(null)
  }

  const embedCode = useMemo(() => {
    if (!row) return ''
    return buildScalevDirectCheckoutSnippet({
      storeId: row.store_id,
      storefrontApiKey: row.storefront_key,
      variantUniqueId: row.variant_unique_id,
      variantCode: row.variant_code,
      productTitle: row.scalev_product_name,
      price: row.price,
      buttonLabel,
    })
  }, [row, buttonLabel])

  if (!row) return null

  const missingStorefront = !row.store_id || !row.storefront_key

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.show(`${label} berhasil disalin.`, 'success')
    } catch {
      toast.show(`Gagal menyalin ${label}. Salin manual dari kotak teks.`, 'danger')
    }
  }

  async function handleSaveCoUrl() {
    if (!row) return
    setSavingUrl(true)
    setUrlError(null)
    try {
      await authorizedRequest(`/api/scalev/catalog/${row.id}`, {
        method: 'PATCH',
        body: { co_page_url: coPageUrlInput.trim() },
      })
      toast.show('Link CO Page diperbarui.', 'success')
      onUpdated()
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Gagal menyimpan Link CO Page.')
    } finally {
      setSavingUrl(false)
    }
  }

  return (
    <Modal
      open={true}
      onClose={onClose}
      size="lg"
      title="2 Output Checkout Scalev"
      footer={<Button variant="secondary" onClick={onClose}>Tutup</Button>}
    >
      <div className="space-y-4">
        <p className="text-xs text-ink-muted">
          <strong className="font-mono text-ink">{row.variant_code}</strong> • {row.connection_name}
        </p>

        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <Badge tone="neutral">Variant UID: {row.variant_unique_id}</Badge>
          {row.store_id && <Badge tone="neutral">Store ID: {row.store_id}</Badge>}
        </div>

        {/* Output 1: Link CTA -> CO Page */}
        <div className="space-y-2 rounded-lg border border-line bg-soft p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink">
              Output 1 — Link CTA langsung ke CO Page
            </p>
            {row.co_page_url && (
              <Button size="sm" variant="secondary" onClick={() => void copyText(row.co_page_url!, 'Link CO Page')}>
                Copy Link
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <TextInput
                id="scalev-co-url"
                label="URL CO Page (HTTPS)"
                value={coPageUrlInput}
                onChange={setCoPageUrlInput}
                placeholder="https://co.scalev.id/..."
                error={urlError}
              />
            </div>
            <div className="flex items-end">
              <Button size="sm" variant="secondary" disabled={savingUrl} onClick={() => void handleSaveCoUrl()}>
                {savingUrl ? 'Menyimpan...' : 'Simpan URL'}
              </Button>
            </div>
          </div>
        </div>

        {/* Output 2: Embed Code Checkout Mandiri */}
        <div className="space-y-2 rounded-lg border border-line bg-soft p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink">
              Output 2 — Embed Code Checkout Mandiri (HTML + JS)
            </p>
            <Button size="sm" onClick={() => void copyText(embedCode, 'Embed Code Checkout')}>
              Copy Embed Code
            </Button>
          </div>

          {missingStorefront && (
            <p className="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-ink">
              Store ID atau Storefront Key (<code>sfpk_...</code>) belum diisi di <strong>Integrasi &amp; API → Scalev</strong>.
              Kode di bawah memakai placeholder yang otomatis terisi begitu kunci disimpan.
            </p>
          )}

          <TextInput
            id="scalev-embed-btn-label"
            label="Label Tombol Checkout"
            value={buttonLabel}
            onChange={setButtonLabel}
            placeholder="Lanjut ke Pembayaran"
          />

          <div>
            <label htmlFor="scalev-embed-code" className="mb-1 block text-[12px] font-semibold text-ink-soft">
              Tempel di Landing Page (Berdu / WordPress / HTML)
            </label>
            <textarea
              id="scalev-embed-code"
              value={embedCode}
              readOnly
              rows={10}
              className="w-full rounded-sm border border-line bg-card px-3 py-2 font-mono text-xs text-ink"
            />
          </div>
          <p className="text-xs text-ink-muted">
            Pastikan domain LP sudah didaftarkan di Scalev → Settings → Storefront API → Allowed Origins.
          </p>
        </div>
      </div>
    </Modal>
  )
}
