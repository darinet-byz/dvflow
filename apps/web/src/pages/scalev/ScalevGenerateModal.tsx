import { useState } from 'react'
import type { ScalevTopology } from '@dvflow/shared'
import { authorizedRequest } from '../../lib/session'
import { Button } from '../../ui/Button'
import { Select, TextInput } from '../../ui/Field'
import { Modal } from '../../ui/Overlay'
import { useToast } from '../../ui/Toast'
import type { ScalevCatalogResponse } from './types'

type Props = {
  open: boolean
  onClose: () => void
  onGenerated: () => void
  options: ScalevCatalogResponse['options']
  isAdvertiserScoped: boolean
  scopedAdvertiserCode: string | null
  defaultProductCode: string
}

export function ScalevGenerateModal({
  open,
  onClose,
  onGenerated,
  options,
  isAdvertiserScoped,
  scopedAdvertiserCode,
  defaultProductCode,
}: Props) {
  const toast = useToast()
  const activeConnections = options.connections.filter((c) => c.active)

  const [mode, setMode] = useState<'calendar' | 'manual'>('calendar')
  const [connectionId, setConnectionId] = useState(activeConnections[0]?.id ?? '')
  const [topology, setTopology] = useState<ScalevTopology>('multi_variant')
  const [selectedEventIds, setSelectedEventIds] = useState<string[]>([])
  const [selectedAdvs, setSelectedAdvs] = useState<string[]>(
    scopedAdvertiserCode ? [scopedAdvertiserCode] : [],
  )
  const [productCode, setProductCode] = useState(defaultProductCode || options.products[0]?.code || '')
  const [eventTypeCode, setEventTypeCode] = useState(options.event_types[0]?.code ?? 'SO')
  const [batch, setBatch] = useState('')
  const [sessionCode, setSessionCode] = useState(options.sessions[0]?.code ?? 'S1')
  const [city, setCity] = useState('')
  const [price, setPrice] = useState('')
  const [createCoPage, setCreateCoPage] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const effectiveConnectionId = connectionId || activeConnections[0]?.id || ''
  const selectedConn = activeConnections.find((c) => c.id === effectiveConnectionId)

  function toggleEvent(id: string) {
    setSelectedEventIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  function toggleAdv(code: string) {
    if (isAdvertiserScoped) return
    setSelectedAdvs((prev) => (prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code]))
  }

  async function handleSubmit() {
    setError(null)
    if (!effectiveConnectionId) {
      setError('Belum ada koneksi Scalev aktif. Tambahkan dulu di Integrasi & API.')
      return
    }
    const advs = isAdvertiserScoped && scopedAdvertiserCode ? [scopedAdvertiserCode] : selectedAdvs
    if (advs.length === 0) {
      setError('Pilih minimal 1 pengiklan (advertiser).')
      return
    }
    if (mode === 'calendar' && selectedEventIds.length === 0) {
      setError('Pilih minimal 1 jadwal dari Kalender Event.')
      return
    }

    setBusy(true)
    try {
      const payload: Record<string, unknown> = {
        scalev_connection_id: effectiveConnectionId,
        topology,
        advertiser_codes: advs,
        create_co_page: createCoPage,
        price: price.trim() === '' ? 0 : Number(price),
      }
      if (mode === 'calendar') {
        payload['event_calendar_ids'] = selectedEventIds
        if (batch.trim() !== '') payload['batch'] = batch.trim()
        if (sessionCode !== '') payload['session_code'] = sessionCode
        if (city.trim() !== '') payload['city'] = city.trim()
      } else {
        payload['product_code'] = productCode
        payload['event_type_code'] = eventTypeCode
        payload['batch'] = batch.trim()
        payload['session_code'] = sessionCode
        payload['city'] = city.trim()
      }

      const res = await authorizedRequest<{
        queued_jobs: number
        skipped_existing: number
        processed_now: { variants_saved: number; done: number; failed: number } | null
        message?: string
      }>('/api/scalev/catalog/generate', {
        method: 'POST',
        body: payload,
      })

      if (res.queued_jobs === 0) {
        toast.show(res.message ?? 'Semua kombinasi sudah pernah dibuat.', 'info')
      } else if (res.processed_now) {
        toast.show(
          `Selesai: ${res.processed_now.variants_saved} varian Scalev tersimpan (${res.processed_now.done} sukses, ${res.processed_now.failed} gagal).`,
          res.processed_now.failed > 0 ? 'info' : 'success',
        )
      } else {
        toast.show(`${res.queued_jobs} produk Scalev masuk antrean otomatis.`, 'success')
      }
      onGenerated()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat produk Scalev.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Generate Produk & Varian Scalev"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Batal</Button>
          <Button disabled={busy} onClick={() => void handleSubmit()}>
            {busy ? 'Memproses...' : 'Buat di Scalev'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-ink-muted">
          Penamaan Format 1 DVFlow otomatis diterapkan di level varian &amp; diverifikasi parser.
        </p>

        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            id="scalev-gen-conn"
            label="Koneksi Toko Scalev"
            value={effectiveConnectionId}
            onChange={setConnectionId}
            placeholder={activeConnections.length === 0 ? 'Belum ada toko aktif' : undefined}
            options={activeConnections.map((conn) => ({
              value: conn.id,
              label: `${conn.name} (${conn.slug})${!conn.has_api_key ? ' — API Key kosong' : ''}`,
            }))}
          />

          <Select
            id="scalev-gen-topology"
            label="Topologi Produk Scalev"
            value={topology}
            onChange={(value) => setTopology(value as ScalevTopology)}
            options={[
              { value: 'multi_variant', label: 'Multi-Varian (1 Produk × N Varian — Default)' },
              { value: 'single_variant', label: 'Produk Mandiri (1 Produk × 1 Varian per Adv)' },
            ]}
          />
        </div>

        {selectedConn && (!selectedConn.has_api_key || !selectedConn.store_id) && (
          <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-ink">
            Toko <strong>{selectedConn.name}</strong> belum memiliki API Key (<code>sk_...</code>) atau Store ID.
            Isi terlebih dahulu di menu <strong>Integrasi &amp; API → Scalev</strong>.
          </p>
        )}

        <div className="flex gap-2">
          <Button
            size="sm"
            variant={mode === 'calendar' ? 'primary' : 'secondary'}
            onClick={() => setMode('calendar')}
          >
            Dari Kalender Event ({options.calendar_events.length})
          </Button>
          <Button
            size="sm"
            variant={mode === 'manual' ? 'primary' : 'secondary'}
            onClick={() => setMode('manual')}
          >
            Input Manual 6 Variabel
          </Button>
        </div>

        {mode === 'calendar' ? (
          <div className="space-y-3">
            <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-line p-2">
              {options.calendar_events.length === 0 ? (
                <p className="py-4 text-center text-xs text-ink-muted">Belum ada jadwal pada Kalender Event.</p>
              ) : (
                options.calendar_events.map((ev) => (
                  <label
                    key={ev.id}
                    className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-soft"
                  >
                    <input
                      type="checkbox"
                      checked={selectedEventIds.includes(ev.id)}
                      onChange={() => toggleEvent(ev.id)}
                      className="mt-0.5"
                    />
                    <span className="flex-1">
                      <strong>{ev.product_code}</strong> • {ev.category} • {ev.event_date} {ev.start_time.slice(0, 5)}
                      {' • '}{ev.city || ev.location}
                      {ev.batch ? ` • Batch ${ev.batch}` : ''}
                      {ev.session_code ? ` • ${ev.session_code}` : ''}
                    </span>
                  </label>
                ))
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <TextInput
                id="scalev-gen-cal-batch"
                label="Fallback Batch (bila kosong)"
                value={batch}
                onChange={setBatch}
                placeholder="mis. 60"
              />
              <Select
                id="scalev-gen-cal-session"
                label="Fallback Sesi"
                value={sessionCode}
                onChange={setSessionCode}
                options={options.sessions.map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` }))}
              />
              <TextInput
                id="scalev-gen-cal-city"
                label="Fallback Kota/Zoom"
                value={city}
                onChange={setCity}
                placeholder="mis. Tegal / Zoom"
              />
            </div>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              id="scalev-gen-product"
              label="Produk"
              value={productCode}
              onChange={setProductCode}
              options={options.products.map((p) => ({ value: p.code, label: `${p.code} — ${p.name}` }))}
            />
            <Select
              id="scalev-gen-event-type"
              label="Jenis Acara"
              value={eventTypeCode}
              onChange={setEventTypeCode}
              options={options.event_types.map((et) => ({ value: et.code, label: `${et.code} — ${et.name}` }))}
            />
            <TextInput id="scalev-gen-batch" label="Batch" value={batch} onChange={setBatch} placeholder="mis. 60" />
            <Select
              id="scalev-gen-session"
              label="Sesi"
              value={sessionCode}
              onChange={setSessionCode}
              options={options.sessions.map((s) => ({ value: s.code, label: `${s.code} — ${s.name}` }))}
            />
            <TextInput id="scalev-gen-city" label="Kota / Zoom" value={city} onChange={setCity} placeholder="mis. Tegal" />
            <TextInput id="scalev-gen-price" label="Harga Tiket (Rp)" type="number" value={price} onChange={setPrice} placeholder="150000" />
          </div>
        )}

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-ink">
            Pengiklan (Advertiser){isAdvertiserScoped ? ' — terkunci ke akun Anda' : ''}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {options.advertisers.map((adv) => {
              const checked = (isAdvertiserScoped && scopedAdvertiserCode ? [scopedAdvertiserCode] : selectedAdvs).includes(adv.code)
              return (
                <button
                  key={adv.code}
                  type="button"
                  disabled={isAdvertiserScoped}
                  onClick={() => toggleAdv(adv.code)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    checked
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-line bg-card text-ink-muted hover:text-ink'
                  }`}
                >
                  {adv.code} — {adv.name}
                </button>
              )
            })}
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-ink">
          <input type="checkbox" checked={createCoPage} onChange={(e) => setCreateCoPage(e.target.checked)} />
          Sekaligus buat CO Page (Output 1) bila domain CO / template tersedia
        </label>

        {error && <p className="text-xs font-medium text-danger">{error}</p>}
      </div>
    </Modal>
  )
}
