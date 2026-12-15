import { useEffect, useMemo, useState } from 'react'
import {
  CUSTOMER_WA_ATTENDANCE_FILTERS,
  CUSTOMER_WA_PLACEHOLDERS,
  CUSTOMER_WA_PROVIDERS,
  CUSTOMER_WA_TEMPLATE_MAX_LENGTH,
  CUSTOMER_WA_TRIGGER_META,
  CUSTOMER_WA_TRIGGER_TYPES,
  renderCustomerWaTemplate,
  validateCustomerWaTemplate,
  type CustomerWaAttendanceFilter,
  type CustomerWaProvider,
  type CustomerWaTriggerType,
} from '@dvflow/shared'
import type { CustomerWaRuleInput, CustomerWaRuleRow } from '../../lib/customer-wa'
import { Button } from '../../ui/Button'
import { Select, TextInput, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Overlay'

type Props = {
  open: boolean
  productCode: string
  productName: string
  eventTypeCode: string
  eventTypeName: string
  initialRule: CustomerWaRuleRow | null
  saving: boolean
  onClose: () => void
  onSubmit: (payload: CustomerWaRuleInput) => Promise<void>
}

const PROVIDER_LABELS: Record<CustomerWaProvider, string> = {
  scalev: 'Scalev',
  orderonline: 'OrderOnline',
  ots: 'OTS',
}

const ATTENDANCE_LABELS: Record<CustomerWaAttendanceFilter, string> = {
  all: 'Semua peserta Paid',
  attended: 'Hanya yang Hadir (presensi tercatat)',
  absent: 'Hanya yang Tidak Hadir',
}

export function CustomerWaRuleModal({
  open,
  productCode,
  productName,
  eventTypeCode,
  eventTypeName,
  initialRule,
  saving,
  onClose,
  onSubmit,
}: Props) {
  const [name, setName] = useState('')
  const [triggerType, setTriggerType] = useState<CustomerWaTriggerType>('order_created_pending')
  const [priority, setPriority] = useState('100')
  const [offsetMinutes, setOffsetMinutes] = useState('0')
  const [offsetDays, setOffsetDays] = useState('1')
  const [sendTimeWib, setSendTimeWib] = useState('09:00')
  const [respectQuietHours, setRespectQuietHours] = useState(false)
  const [allowedProviders, setAllowedProviders] = useState<CustomerWaProvider[]>(['scalev', 'orderonline'])
  const [attendanceFilter, setAttendanceFilter] = useState<CustomerWaAttendanceFilter>('all')
  const [messageTemplate, setMessageTemplate] = useState('')
  const [mediaUrl, setMediaUrl] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setLocalError(null)
    if (initialRule) {
      setName(initialRule.name)
      setTriggerType(initialRule.trigger_type)
      setPriority(String(initialRule.priority))
      setOffsetMinutes(String(initialRule.offset_minutes))
      setOffsetDays(String(initialRule.offset_days))
      setSendTimeWib(initialRule.send_time_wib ? initialRule.send_time_wib.slice(0, 5) : '09:00')
      setRespectQuietHours(initialRule.respect_quiet_hours)
      setAllowedProviders(initialRule.allowed_providers)
      setAttendanceFilter(initialRule.attendance_filter)
      setMessageTemplate(initialRule.message_template)
      setMediaUrl(initialRule.media_url ?? '')
      setIsActive(initialRule.is_active)
    } else {
      const def = CUSTOMER_WA_TRIGGER_META.order_created_pending
      setName('')
      setTriggerType('order_created_pending')
      setPriority('100')
      setOffsetMinutes(String(def.defaultOffsetMinutes))
      setOffsetDays(String(def.defaultOffsetDays))
      setSendTimeWib(def.defaultSendTimeWib ?? '09:00')
      setRespectQuietHours(def.defaultRespectQuietHours)
      setAllowedProviders(['scalev', 'orderonline'])
      setAttendanceFilter('all')
      setMessageTemplate('')
      setMediaUrl('')
      setIsActive(true)
    }
  }, [open, initialRule])

  const meta = CUSTOMER_WA_TRIGGER_META[triggerType]

  function handleTriggerChange(next: string) {
    const typed = next as CustomerWaTriggerType
    setTriggerType(typed)
    if (!initialRule) {
      const nextMeta = CUSTOMER_WA_TRIGGER_META[typed]
      setRespectQuietHours(nextMeta.defaultRespectQuietHours)
      setOffsetMinutes(String(nextMeta.defaultOffsetMinutes))
      setOffsetDays(String(nextMeta.defaultOffsetDays))
      if (nextMeta.defaultSendTimeWib) setSendTimeWib(nextMeta.defaultSendTimeWib)
    }
  }

  function toggleProvider(provider: CustomerWaProvider) {
    setAllowedProviders((current) =>
      current.includes(provider) ? current.filter((p) => p !== provider) : [...current, provider],
    )
  }

  const previewText = useMemo(
    () =>
      renderCustomerWaTemplate(messageTemplate, {
        nama: 'Budi Santoso',
        order_id: 'SCV-283818331',
        produk: productName || productCode,
        jenis: eventTypeName || eventTypeCode,
        batch: '60',
        sesi: 'S1',
        kota: 'Jakarta',
        tanggal_acara: '20 Des 2026',
        jam_acara: '09:00 WIB',
        lokasi: 'Hotel Santika Jakarta',
        link_bayar: 'https://pay.scalev.id/inv/contoh',
        link_tiket: `${typeof window !== 'undefined' ? window.location.origin : 'https://app.dvflow.id'}/access/SCV/283818331`,
      }),
    [messageTemplate, productCode, productName, eventTypeCode, eventTypeName],
  )

  async function handleSave() {
    setLocalError(null)
    if (name.trim() === '') {
      setLocalError('Nama aturan wajib diisi.')
      return
    }
    if (allowedProviders.length === 0) {
      setLocalError('Pilih minimal 1 platform order.')
      return
    }
    const validation = validateCustomerWaTemplate(messageTemplate)
    if (!validation.ok) {
      setLocalError(validation.message)
      return
    }
    const trimmedMedia = mediaUrl.trim()
    if (trimmedMedia !== '' && !trimmedMedia.startsWith('https://')) {
      setLocalError('URL media harus diawali https://')
      return
    }

    await onSubmit({
      product_code: productCode,
      event_type_code: eventTypeCode,
      name: name.trim(),
      is_active: isActive,
      priority: Number.isFinite(Number(priority)) ? Math.round(Number(priority)) : 100,
      trigger_type: triggerType,
      offset_minutes: meta.usesOffsetMinutes ? Math.max(0, Math.round(Number(offsetMinutes) || 0)) : 0,
      offset_days: meta.usesOffsetDays ? Math.round(Number(offsetDays) || 0) : 0,
      send_time_wib: meta.usesSendTime && sendTimeWib.trim() !== '' ? sendTimeWib.trim() : null,
      respect_quiet_hours: respectQuietHours,
      allowed_providers: allowedProviders,
      attendance_filter: meta.usesAttendanceFilter ? attendanceFilter : 'all',
      message_template: messageTemplate.trim(),
      media_url: trimmedMedia === '' ? null : trimmedMedia,
    })
  }

  return (
    <Modal
      open={open}
      size="lg"
      title={initialRule ? `Edit Aturan — ${initialRule.name}` : `Tambah Aturan Otomasi WA (${productCode} · ${eventTypeCode})`}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Batal
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void handleSave()}>
            Simpan Aturan
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {localError ? (
          <p className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
            {localError}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextInput
            id="cwa-rule-name"
            label="Nama Aturan"
            value={name}
            placeholder="Contoh: Tagihan Instan Scalev"
            onChange={setName}
          />
          <Select
            id="cwa-rule-trigger"
            label="Pemicu (Trigger)"
            value={triggerType}
            options={CUSTOMER_WA_TRIGGER_TYPES.map((key) => ({
              value: key,
              label: CUSTOMER_WA_TRIGGER_META[key].label,
            }))}
            onChange={handleTriggerChange}
          />
        </div>

        <p className="text-[12px] text-ink-soft">{meta.description}</p>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {meta.usesOffsetMinutes ? (
            <TextInput
              id="cwa-offset-minutes"
              label="Jeda Kirim (Menit)"
              type="number"
              value={offsetMinutes}
              onChange={setOffsetMinutes}
            />
          ) : null}
          {meta.usesOffsetDays ? (
            <TextInput
              id="cwa-offset-days"
              label={triggerType === 'event_reminder' ? 'Hari (H-x, misal -1)' : 'Hari (H+x, misal 1)'}
              type="number"
              value={offsetDays}
              onChange={setOffsetDays}
            />
          ) : null}
          {meta.usesSendTime ? (
            <TextInput
              id="cwa-send-time"
              label="Jam Kirim (WIB)"
              type="time"
              value={sendTimeWib}
              onChange={setSendTimeWib}
            />
          ) : null}
          <TextInput
            id="cwa-priority"
            label="Prioritas Urutan"
            type="number"
            value={priority}
            onChange={setPriority}
          />
        </div>

        {meta.usesAttendanceFilter ? (
          <Select
            id="cwa-attendance-filter"
            label="Filter Kehadiran Peserta"
            value={attendanceFilter}
            options={CUSTOMER_WA_ATTENDANCE_FILTERS.map((key) => ({
              value: key,
              label: ATTENDANCE_LABELS[key],
            }))}
            onChange={(value) => setAttendanceFilter(value as CustomerWaAttendanceFilter)}
          />
        ) : null}

        <div className="flex flex-wrap items-center gap-4 rounded-md border border-line bg-page px-3 py-2 text-[12px]">
          <span className="font-semibold text-ink">Platform Order:</span>
          {CUSTOMER_WA_PROVIDERS.map((provider) => (
            <label key={provider} className="inline-flex cursor-pointer items-center gap-1.5 text-ink">
              <input
                type="checkbox"
                checked={allowedProviders.includes(provider)}
                onChange={() => toggleProvider(provider)}
              />
              {PROVIDER_LABELS[provider]}
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[12px]">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink">
            <input
              type="checkbox"
              checked={respectQuietHours}
              onChange={(e) => setRespectQuietHours(e.target.checked)}
            />
            Hormati jam tenang (hanya kirim 08:00–20:00 WIB)
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Aturan Aktif
          </label>
        </div>

        <div>
          <Textarea
            id="cwa-template"
            label="Isi Pesan WhatsApp"
            value={messageTemplate}
            rows={5}
            maxLength={CUSTOMER_WA_TEMPLATE_MAX_LENGTH}
            placeholder="Halo {nama}, terima kasih telah mendaftar {produk}…"
            onChange={setMessageTemplate}
          />
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {CUSTOMER_WA_PLACEHOLDERS.map((ph) => (
              <button
                key={ph}
                type="button"
                onClick={() => setMessageTemplate((curr) => `${curr}{${ph}}`)}
                className="rounded-sm border border-line bg-soft px-1.5 py-0.5 font-mono text-[11px] text-ink-soft hover:border-primary hover:text-primary"
              >
                {`{${ph}}`}
              </button>
            ))}
          </div>
        </div>

        <TextInput
          id="cwa-media-url"
          label="URL Media Lampiran (Opsional, HTTPS langsung ke gambar/PDF)"
          value={mediaUrl}
          placeholder="https://cdn.domain.com/poster-event.jpg"
          onChange={setMediaUrl}
        />

        <div className="rounded-md border border-line bg-page p-3">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-soft">Pratinjau Pesan</p>
          <pre className="whitespace-pre-wrap break-words font-sans text-[12px] text-ink">
            {previewText || 'Isi pesan masih kosong.'}
          </pre>
        </div>
      </div>
    </Modal>
  )
}
