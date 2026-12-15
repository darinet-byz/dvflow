import { useEffect, useState } from 'react'
import { hasPermission } from '../../lib/roles'
import { authorizedRequest } from '../../lib/session'
import { useAsyncData } from '../../lib/useAsyncData'
import { useSession } from '../../lib/useSession'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Select, Textarea, TextInput } from '../../ui/Field'
import { ErrorState, SkeletonRows } from '../../ui/Feedback'
import { Modal } from '../../ui/Overlay'
import { DataTable, TableCell, TableRow } from '../../ui/Table'
import { useToast } from '../../ui/Toast'
import { IntegrationSetupDrawer, type SetupDrawerConfig } from './IntegrationSetupDrawer'

type ScalevConnection = {
  id: string
  name: string
  slug: string
  active: boolean
  has_api_key: boolean
  has_storefront_key: boolean
  store_id: string | null
  store_unique_id: string | null
  store_domain: string | null
  co_base_domain: string | null
  allowed_origins: string[]
  platform_fee_percent: number
  last_received_at: string | null
  last_synced_at: string | null
}

type CoTemplate = {
  id: string
  product_id: string
  event_type_code: string
  scalev_connection_id: string
  name: string
  default_price: number
  html_template: string
  active: boolean
}

type CoTemplatesPayload = {
  rows: CoTemplate[]
  products: { id: string; code: string; name: string; active: boolean }[]
  event_types: { code: string; name: string; active: boolean }[]
}

const BASE = '/api/integrations/scalev'
const COLUMNS = [
  { key: 'name', header: 'Nama Toko' },
  { key: 'slug', header: 'Slug & Store' },
  { key: 'fee', header: 'Platform Fee' },
  { key: 'keys', header: 'Kredensial' },
  { key: 'status', header: 'Status' },
  { key: 'actions', header: 'Aksi' },
]

const SCALEV_SETUP_STEPS = [
  'Buat Secret API Key (sk_...) di dashboard Scalev lalu tempel pada form Koneksi Scalev dan klik Tes API.',
  'Jika memakai Direct Headless Checkout (Embed Code), tempel juga Storefront Public Key (sfpk_...) dan daftarkan domain LP di Scalev > Settings > Storefront API > Allowed Origins.',
  'Buka Scalev > Settings > Developers > Webhooks, tempel URL Webhook DVFlow, lalu centang event: order.created, payment.received, dan order.status_changed.',
  'Salin Signing Secret dari webhook Scalev ke form Koneksi Scalev (atau pakai Signing Secret yang tersedia) agar verifikasi HMAC-SHA256 berjalan.',
]

export function ScalevConnectionsTab({
  onSummaryChange,
}: {
  onSummaryChange?: (activeCount: number, totalCount: number) => void
}) {
  const { profile } = useSession()
  const toast = useToast()

  // Form koneksi Scalev
  const [id, setId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [storefrontKey, setStorefrontKey] = useState('')
  const [webhookSecret, setWebhookSecret] = useState('')
  const [storeId, setStoreId] = useState('')
  const [storeUniqueId, setStoreUniqueId] = useState('')
  const [storeDomain, setStoreDomain] = useState('')
  const [coBaseDomain, setCoBaseDomain] = useState('')
  const [allowedOriginsText, setAllowedOriginsText] = useState('')
  const [platformFee, setPlatformFee] = useState('0')
  const [active, setActive] = useState(true)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [setupDrawer, setSetupDrawer] = useState<SetupDrawerConfig | null>(null)
  const [deleting, setDeleting] = useState<ScalevConnection | null>(null)

  // Form Template CO Page
  const [tplProductId, setTplProductId] = useState('')
  const [tplEventType, setTplEventType] = useState('')
  const [tplConnId, setTplConnId] = useState('')
  const [tplName, setTplName] = useState('')
  const [tplPrice, setTplPrice] = useState('0')
  const [tplHtml, setTplHtml] = useState('')
  const [tplBusy, setTplBusy] = useState(false)

  const { data, loading, error, reload } = useAsyncData(
    () => authorizedRequest<{ rows: ScalevConnection[] }>(BASE),
    [],
  )
  const templatesState = useAsyncData(
    () => authorizedRequest<CoTemplatesPayload>(`${BASE}/co-templates`),
    [],
  )

  const rows = data?.rows ?? []
  useEffect(() => {
    if (data) onSummaryChange?.(rows.filter((r) => r.active).length, rows.length)
  }, [data, rows, onSummaryChange])

  function resetForm() {
    setId(null)
    setName('')
    setSlug('')
    setApiKey('')
    setStorefrontKey('')
    setWebhookSecret('')
    setStoreId('')
    setStoreUniqueId('')
    setStoreDomain('')
    setCoBaseDomain('')
    setAllowedOriginsText('')
    setPlatformFee('0')
    setActive(true)
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setFailure(null)
    try {
      await action()
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Permintaan gagal.')
    } finally {
      setBusy(false)
    }
  }

  async function openWebhookDrawer(row: ScalevConnection) {
    const res = await authorizedRequest<{
      url: string
      redirectUrl: string
      signing_secret: string
      events: string[]
    }>(`${BASE}/${row.id}/webhook`)
    setSetupDrawer({
      title: `Webhook & Setup Scalev (${row.name})`,
      subtitle: `Kode toko: ${row.slug} · Event wajib: ${res.events.join(', ')}`,
      fields: [
        {
          id: 'scalev-webhook-url',
          label: '1. URL Webhook Scalev',
          value: res.url,
          hint: 'Tempel di Scalev > Settings > Developers > Webhooks.',
        },
        {
          id: 'scalev-signing-secret',
          label: '2. Signing Secret (HMAC-SHA256)',
          value: res.signing_secret,
          secret: true,
          hint: 'Jika Scalev mengeluarkan Signing Secret sendiri, tempel secret tersebut pada form Edit koneksi ini.',
        },
        {
          id: 'scalev-redirect',
          label: '3. Pola Link Tiket / Zoom Peserta',
          value: res.redirectUrl,
          hint: 'Dipakai otomatis pada template konfirmasi WhatsApp Fonnte.',
        },
      ],
      steps: SCALEV_SETUP_STEPS,
    })
  }

  async function confirmDelete(row: ScalevConnection) {
    if (busy) return
    setBusy(true)
    try {
      await authorizedRequest(`${BASE}/${row.id}`, { method: 'DELETE' })
      if (id === row.id) resetForm()
      setDeleting(null)
      reload()
      templatesState.reload()
      toast.show('Koneksi Scalev dihapus.', 'success')
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Gagal menghapus koneksi Scalev.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function saveTemplate(e: React.FormEvent) {
    e.preventDefault()
    if (tplBusy) return
    setTplBusy(true)
    try {
      await authorizedRequest(`${BASE}/co-templates`, {
        method: 'POST',
        body: {
          product_id: tplProductId,
          event_type_code: tplEventType,
          scalev_connection_id: tplConnId,
          name: tplName,
          default_price: Number(tplPrice || 0),
          html_template: tplHtml,
          active: true,
        },
      })
      setTplName('')
      setTplPrice('0')
      setTplHtml('')
      templatesState.reload()
      toast.show('Template CO Page Scalev disimpan.', 'success')
    } catch (err) {
      toast.show(err instanceof Error ? err.message : 'Gagal menyimpan template CO Page.', 'danger')
    } finally {
      setTplBusy(false)
    }
  }

  const productMap = new Map((templatesState.data?.products ?? []).map((p) => [p.id, p]))
  const connMap = new Map(rows.map((r) => [r.id, r]))

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">Koneksi Toko Scalev</h2>
            <p className="text-[12px] text-ink-soft">
              Simpan Secret API Key (`sk_...`), Storefront Key (`sfpk_...`), Platform Fee Scalev, dan domain CO Page.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() =>
              setSetupDrawer({
                title: 'Panduan Setup Scalev',
                subtitle: 'Langkah singkat menghubungkan akun bisnis Scalev ke DVFlow.',
                fields: [],
                steps: SCALEV_SETUP_STEPS,
              })
            }
          >
            Panduan Setup
          </Button>
        </div>

        <form
          className="flex min-w-0 flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              await authorizedRequest<{ id: string }>(id ? `${BASE}/${id}` : BASE, {
                method: id ? 'PATCH' : 'POST',
                body: {
                  name,
                  slug: slug.trim().toUpperCase(),
                  api_key: apiKey,
                  storefront_key: storefrontKey,
                  webhook_secret: webhookSecret,
                  store_id: storeId,
                  store_unique_id: storeUniqueId,
                  store_domain: storeDomain,
                  co_base_domain: coBaseDomain,
                  allowed_origins: allowedOriginsText,
                  platform_fee_percent: Number(platformFee || 0),
                  active,
                },
              })
              resetForm()
              reload()
              toast.show('Koneksi Scalev disimpan.', 'success')
            })
          }}
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <TextInput
              id="scalev-name"
              label="Nama Toko Scalev"
              value={name}
              onChange={setName}
              disabled={busy}
              placeholder="Contoh: Scalev Utama"
            />
            <TextInput
              id="scalev-slug"
              label="Kode Toko (1-4 Karakter, bukan OTS)"
              value={slug}
              onChange={(val) => setSlug(val.toUpperCase().slice(0, 4))}
              disabled={busy || !!id}
              placeholder="Contoh: SC1"
            />
            <TextInput
              id="scalev-fee"
              label="Platform Fee Scalev (%)"
              type="number"
              value={platformFee}
              onChange={setPlatformFee}
              disabled={busy}
              placeholder="Contoh: 1"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TextInput
              id="scalev-api-key"
              label="Secret API Key Scalev (sk_...)"
              type="password"
              autoComplete="new-password"
              value={apiKey}
              onChange={setApiKey}
              disabled={busy}
              placeholder={id ? 'Kosongkan untuk mempertahankan key tersimpan' : 'sk_...'}
            />
            <TextInput
              id="scalev-storefront-key"
              label="Storefront Public Key (sfpk_..., untuk Embed Code)"
              type="password"
              autoComplete="new-password"
              value={storefrontKey}
              onChange={setStorefrontKey}
              disabled={busy}
              placeholder={id ? 'Kosongkan untuk mempertahankan key tersimpan' : 'sfpk_... (opsional)'}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <TextInput
              id="scalev-store-uid"
              label="Store Unique ID (opsional, terisi otomatis saat Tes API)"
              value={storeUniqueId}
              onChange={setStoreUniqueId}
              disabled={busy}
              placeholder="store_..."
            />
            <TextInput
              id="scalev-store-domain"
              label="Domain Toko Scalev (opsional)"
              value={storeDomain}
              onChange={setStoreDomain}
              disabled={busy}
              placeholder="toko.scalev.id"
            />
            <TextInput
              id="scalev-co-domain"
              label="Domain CO Page (opsional)"
              value={coBaseDomain}
              onChange={setCoBaseDomain}
              disabled={busy}
              placeholder="https://order.brand.com"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TextInput
              id="scalev-webhook-secret"
              label="Signing Secret Webhook Scalev (opsional)"
              type="password"
              autoComplete="new-password"
              value={webhookSecret}
              onChange={setWebhookSecret}
              disabled={busy}
              placeholder={id ? 'Kosongkan untuk mempertahankan secret tersimpan' : 'Otomatis dibuat bila kosong'}
            />
            <TextInput
              id="scalev-allowed-origins"
              label="Allowed Origins LP (pisah koma, opsional)"
              value={allowedOriginsText}
              onChange={setAllowedOriginsText}
              disabled={busy}
              placeholder="https://lp1.com, https://lp2.com"
            />
          </div>

          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={active} disabled={busy} onChange={(e) => setActive(e.target.checked)} />
            Koneksi Scalev aktif
          </label>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={!name.trim() || (!id && !slug.trim())}>
              {id ? 'Simpan Perubahan' : 'Tambah Koneksi Scalev'}
            </Button>
            {id ? (
              <Button disabled={busy} onClick={resetForm}>
                Batal
              </Button>
            ) : null}
          </div>
        </form>

        {failure ? (
          <p role="alert" className="mt-3 text-[13px] text-danger">
            {failure}
          </p>
        ) : null}
      </Card>

      <Card>
        <h3 className="mb-3 text-[14px] font-semibold text-ink">Daftar Koneksi Scalev</h3>
        {error ? <ErrorState message={error} action={<Button onClick={reload}>Coba lagi</Button>} /> : null}
        {loading && !data ? (
          <SkeletonRows rows={3} />
        ) : (
          <DataTable rowNumbers columns={COLUMNS}>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="max-w-[180px] break-words font-medium">{row.name}</TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    <Badge tone="primary">{row.slug}</Badge>
                    {row.store_unique_id ? (
                      <span className="font-mono text-[11px] text-ink-soft">{row.store_unique_id}</span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell>{row.platform_fee_percent}%</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge tone={row.has_api_key ? 'success' : 'neutral'}>
                      {row.has_api_key ? 'API Key ✓' : 'API Key —'}
                    </Badge>
                    <Badge tone={row.has_storefront_key ? 'success' : 'neutral'}>
                      {row.has_storefront_key ? 'Storefront ✓' : 'Storefront —'}
                    </Badge>
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Aktif' : 'Nonaktif'}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setId(row.id)
                        setName(row.name)
                        setSlug(row.slug)
                        setApiKey('')
                        setStorefrontKey('')
                        setWebhookSecret('')
                        setStoreId(row.store_id ?? '')
                        setStoreUniqueId(row.store_unique_id ?? '')
                        setStoreDomain(row.store_domain ?? '')
                        setCoBaseDomain(row.co_base_domain ?? '')
                        setAllowedOriginsText((row.allowed_origins ?? []).join(', '))
                        setPlatformFee(String(row.platform_fee_percent ?? 0))
                        setActive(row.active)
                        setFailure(null)
                      }}
                    >
                      Edit
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => void run(() => openWebhookDrawer(row))}>
                      Webhook & Setup
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy || !row.active || !row.has_api_key}
                      onClick={() =>
                        void run(async () => {
                          const res = await authorizedRequest<{ connected: boolean; message: string }>(
                            `${BASE}/${row.id}/test`,
                            { method: 'POST' },
                          )
                          toast.show(res.message, res.connected ? 'success' : 'danger')
                          if (res.connected) reload()
                        })
                      }
                    >
                      Tes API
                    </Button>
                    {hasPermission(profile, 'action.delete_master') ? (
                      <Button size="sm" variant="danger" disabled={busy} onClick={() => setDeleting(row)}>
                        Hapus
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </DataTable>
        )}
        {!loading && !error && rows.length === 0 ? (
          <p className="py-4 text-[13px] text-ink-soft">Belum ada koneksi Scalev. Tambahkan di formulir atas.</p>
        ) : null}
      </Card>

      <Card>
        <h3 className="text-[14px] font-semibold text-ink">Template CO Page Scalev (Output 1)</h3>
        <p className="mb-3 text-[12px] text-ink-soft">
          Dipakai saat auto-generate Link CO Page (`POST /v3/pages`) per Produk × Jenis Acara.
        </p>

        <form className="flex flex-col gap-3" onSubmit={(e) => void saveTemplate(e)}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Select
              id="tpl-product"
              label="Produk"
              value={tplProductId}
              onChange={setTplProductId}
              options={[
                { value: '', label: 'Pilih produk...' },
                ...(templatesState.data?.products ?? [])
                  .filter((p) => p.active)
                  .map((p) => ({ value: p.id, label: `${p.code} — ${p.name}` })),
              ]}
            />
            <Select
              id="tpl-event-type"
              label="Jenis Acara"
              value={tplEventType}
              onChange={setTplEventType}
              options={[
                { value: '', label: 'Pilih jenis acara...' },
                ...(templatesState.data?.event_types ?? [])
                  .filter((et) => et.active)
                  .map((et) => ({ value: et.code, label: `${et.code} — ${et.name}` })),
              ]}
            />
            <Select
              id="tpl-connection"
              label="Koneksi Scalev"
              value={tplConnId}
              onChange={setTplConnId}
              options={[
                { value: '', label: 'Pilih koneksi Scalev...' },
                ...rows.map((r) => ({ value: r.id, label: `${r.name} (${r.slug})` })),
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <TextInput
              id="tpl-name"
              label="Nama Template CO Page"
              value={tplName}
              onChange={setTplName}
              placeholder="Contoh: CO Seminar Master Tiktok"
            />
            <TextInput
              id="tpl-price"
              label="Harga Default Tiket (Rp)"
              type="number"
              value={tplPrice}
              onChange={setTplPrice}
              placeholder="150000"
            />
          </div>

          <Textarea
            id="tpl-html"
            label="HTML Template CO Page (opsional, placeholder: {{kota}}, {{tanggal}}, {{jam}}, {{sesi}}, {{harga}})"
            value={tplHtml}
            onChange={setTplHtml}
            rows={4}
            placeholder="Kosongkan dulu bila belum menyiapkan HTML custom"
          />

          <div>
            <Button
              type="submit"
              variant="primary"
              loading={tplBusy}
              disabled={!tplProductId || !tplEventType || !tplConnId || !tplName.trim()}
            >
              Simpan Template CO
            </Button>
          </div>
        </form>

        {(templatesState.data?.rows ?? []).length > 0 ? (
          <div className="mt-4 divide-y divide-line border-t border-line">
            {(templatesState.data?.rows ?? []).map((tpl) => {
              const prod = productMap.get(tpl.product_id)
              const conn = connMap.get(tpl.scalev_connection_id)
              return (
                <div key={tpl.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                  <div>
                    <span className="font-semibold text-ink">{tpl.name}</span>{' '}
                    <Badge tone="primary">{prod?.code ?? tpl.product_id.slice(0, 6)}</Badge>{' '}
                    <Badge tone="neutral">{tpl.event_type_code}</Badge>{' '}
                    <span className="text-[12px] text-ink-soft">
                      · {conn?.name ?? 'Scalev'} · Rp {tpl.default_price.toLocaleString('id-ID')}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        setTplProductId(tpl.product_id)
                        setTplEventType(tpl.event_type_code)
                        setTplConnId(tpl.scalev_connection_id)
                        setTplName(tpl.name)
                        setTplPrice(String(tpl.default_price))
                        setTplHtml(tpl.html_template)
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        void (async () => {
                          await authorizedRequest(`${BASE}/co-templates/${tpl.id}`, { method: 'DELETE' })
                          templatesState.reload()
                          toast.show('Template CO Page dihapus.', 'success')
                        })()
                      }
                    >
                      Hapus
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        ) : null}
      </Card>

      <Modal
        open={deleting !== null}
        title="Hapus Koneksi Scalev"
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Batal</Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() => deleting !== null && void confirmDelete(deleting)}
            >
              Hapus Koneksi
            </Button>
          </>
        }
      >
        <p>
          Hapus koneksi Scalev <strong>{deleting?.name ?? ''} ({deleting?.slug ?? ''})</strong>? Data order historis
          tetap aman, tetapi webhook & template CO untuk koneksi ini akan berhenti.
        </p>
      </Modal>

      <IntegrationSetupDrawer config={setupDrawer} onClose={() => setSetupDrawer(null)} />
    </div>
  )
}
