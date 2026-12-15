import { useCallback, useEffect, useState } from 'react'
import { CUSTOMER_WA_TRIGGER_META } from '@dvflow/shared'
import { ApiError } from '../../lib/api'
import {
  createCustomerWaRule,
  deleteCustomerWaRule,
  fetchCustomerWaRules,
  testSendCustomerWaRule,
  updateCustomerWaRule,
  type CustomerWaAssignedDevice,
  type CustomerWaRuleInput,
  type CustomerWaRuleRow,
} from '../../lib/customer-wa'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card, CardHeader } from '../../ui/Card'
import { EmptyState, ErrorState } from '../../ui/Feedback'
import { TextInput } from '../../ui/Field'
import { Modal } from '../../ui/Overlay'
import { useToast } from '../../ui/Toast'
import { CustomerWaRuleModal } from './CustomerWaRuleModal'

type Props = {
  productCode: string
  productName: string
  eventTypeCode: string
  eventTypeName: string
}

export function CustomerWaAutomationTab({
  productCode,
  productName,
  eventTypeCode,
  eventTypeName,
}: Props) {
  const toast = useToast()
  const [rules, setRules] = useState<CustomerWaRuleRow[]>([])
  const [assignedDevice, setAssignedDevice] = useState<CustomerWaAssignedDevice | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<CustomerWaRuleRow | null>(null)
  const [saving, setSaving] = useState(false)

  const [testRule, setTestRule] = useState<CustomerWaRuleRow | null>(null)
  const [testPhone, setTestPhone] = useState('')
  const [testing, setTesting] = useState(false)

  const loadRules = useCallback(async () => {
    if (!productCode || !eventTypeCode) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetchCustomerWaRules(productCode, eventTypeCode)
      setRules(res.rules)
      setAssignedDevice(res.assigned_device)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Gagal memuat aturan otomasi WA.')
    } finally {
      setLoading(false)
    }
  }, [productCode, eventTypeCode])

  useEffect(() => {
    void loadRules()
  }, [loadRules])

  async function handleSaveRule(payload: CustomerWaRuleInput) {
    setSaving(true)
    try {
      if (editingRule) {
        await updateCustomerWaRule(editingRule.id, payload)
        toast.show('Aturan otomasi WA diperbarui.', 'success')
      } else {
        await createCustomerWaRule(payload)
        toast.show('Aturan otomasi WA ditambahkan.', 'success')
      }
      setModalOpen(false)
      setEditingRule(null)
      await loadRules()
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : 'Gagal menyimpan aturan.', 'danger')
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleActive(rule: CustomerWaRuleRow) {
    try {
      await updateCustomerWaRule(rule.id, { is_active: !rule.is_active })
      toast.show(rule.is_active ? 'Aturan dinonaktifkan.' : 'Aturan diaktifkan.', 'success')
      await loadRules()
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : 'Gagal mengubah status aturan.', 'danger')
    }
  }

  async function handleDelete(rule: CustomerWaRuleRow) {
    if (!window.confirm(`Hapus aturan "${rule.name}"? Riwayat pengiriman lama tetap tersimpan.`)) return
    try {
      await deleteCustomerWaRule(rule.id)
      toast.show('Aturan dihapus.', 'success')
      await loadRules()
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : 'Gagal menghapus aturan.', 'danger')
    }
  }

  async function handleTestSend() {
    if (!testRule || !testPhone.trim()) return
    setTesting(true)
    try {
      const res = await testSendCustomerWaRule(testRule.id, testPhone.trim())
      if (res.sent) {
        toast.show(`Pesan tes terkirim lewat ${res.device_name}.`, 'success')
        setTestRule(null)
        setTestPhone('')
      } else {
        toast.show(`Gagal kirim tes: ${res.error ?? 'Error Fonnte'}`, 'danger')
      }
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : 'Gagal mengirim tes.', 'danger')
    } finally {
      setTesting(false)
    }
  }

  const deviceReady = Boolean(assignedDevice && assignedDevice.is_active && assignedDevice.has_token)

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-soft">
              Nomor WA CS Pengirim ({productCode || '-'})
            </p>
            {assignedDevice ? (
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <span className="text-[14px] font-semibold text-ink">{assignedDevice.name}</span>
                {assignedDevice.phone_number ? (
                  <span className="font-mono text-[12px] text-ink-soft">{assignedDevice.phone_number}</span>
                ) : null}
                <Badge tone={assignedDevice.last_status === 'connect' ? 'success' : 'warning'}>
                  {assignedDevice.last_status === 'connect' ? 'Terhubung' : assignedDevice.last_status}
                </Badge>
                {!assignedDevice.is_active ? <Badge tone="danger">Nonaktif</Badge> : null}
                {!assignedDevice.has_token ? <Badge tone="danger">Token Belum Diisi</Badge> : null}
              </div>
            ) : (
              <p className="mt-1 text-[13px] text-danger">
                Belum ada nomor WA CS yang ditugaskan untuk produk ini. Pengiriman otomatis diblokir (fail-closed)
                sampai Anda menugaskan 1 nomor CS.
              </p>
            )}
          </div>
          <a
            href="/integrasi?tab=fonnte"
            className="inline-flex h-8 items-center rounded-sm border border-line bg-card px-3 text-[12px] font-semibold text-primary hover:bg-soft"
          >
            Atur Nomor CS di Integrasi &amp; API
          </a>
        </div>
      </Card>

      {error ? <ErrorState message={error} /> : null}

      <Card>
        <CardHeader
          title={`Alur Otomasi WA · ${productName || productCode} · ${eventTypeName || eventTypeCode}`}
          action={
            <Button
              variant="primary"
              size="sm"
              disabled={!productCode || !eventTypeCode}
              onClick={() => {
                setEditingRule(null)
                setModalOpen(true)
              }}
            >
              + Tambah Aturan
            </Button>
          }
        />

        {loading ? (
          <p className="text-[13px] text-ink-soft">Memuat aturan otomasi…</p>
        ) : rules.length === 0 ? (
          <EmptyState
            title="Belum ada aturan otomasi WA"
            description="Tambahkan aturan seperti Tagihan Order Baru, Konfirmasi Bayar & Tiket, atau Pengingat H-1."
          />
        ) : (
          <div className="flex flex-col gap-3">
            {rules.map((rule) => {
              const meta = CUSTOMER_WA_TRIGGER_META[rule.trigger_type]
              return (
                <div
                  key={rule.id}
                  className="rounded-md border border-line bg-page p-3 transition-colors"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-ink">{rule.name}</span>
                        <Badge tone={rule.is_active ? 'success' : 'neutral'}>
                          {rule.is_active ? 'Aktif' : 'Nonaktif'}
                        </Badge>
                        <Badge tone="neutral">{meta.label}</Badge>
                        {rule.respect_quiet_hours ? (
                          <Badge tone="neutral">08:00–20:00 WIB</Badge>
                        ) : (
                          <Badge tone="warning">24 Jam</Badge>
                        )}
                      </div>
                      <p className="mt-1 text-[12px] text-ink-soft">
                        {formatTimingSummary(rule)} · Platform: {rule.allowed_providers.join(', ')}
                        {rule.trigger_type === 'post_event_followup' ? ` · Presensi: ${rule.attendance_filter}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!deviceReady}
                        onClick={() => {
                          setTestRule(rule)
                          setTestPhone('')
                        }}
                      >
                        Tes Kirim
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditingRule(rule)
                          setModalOpen(true)
                        }}
                      >
                        Edit
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void handleToggleActive(rule)}>
                        {rule.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void handleDelete(rule)}>
                        Hapus
                      </Button>
                    </div>
                  </div>
                  <pre className="mt-2 whitespace-pre-wrap break-words rounded border border-line bg-card p-2 font-sans text-[12px] text-ink">
                    {rule.message_template}
                  </pre>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      <CustomerWaRuleModal
        open={modalOpen}
        productCode={productCode}
        productName={productName}
        eventTypeCode={eventTypeCode}
        eventTypeName={eventTypeName}
        initialRule={editingRule}
        saving={saving}
        onClose={() => {
          setModalOpen(false)
          setEditingRule(null)
        }}
        onSubmit={handleSaveRule}
      />

      <Modal
        open={testRule !== null}
        title={testRule ? `Tes Kirim — ${testRule.name}` : 'Tes Kirim'}
        onClose={() => setTestRule(null)}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="secondary" onClick={() => setTestRule(null)} disabled={testing}>
              Batal
            </Button>
            <Button
              variant="primary"
              loading={testing}
              disabled={!testPhone.trim()}
              onClick={() => void handleTestSend()}
            >
              Kirim Pesan Tes
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-[12px] text-ink-soft">
            Pesan tes akan dikirim memakai nomor CS produk ini (<strong>{assignedDevice?.name ?? '-'}</strong>) dengan
            data contoh.
          </p>
          <TextInput
            id="cwa-test-phone"
            label="Nomor WhatsApp Tujuan Tes"
            value={testPhone}
            placeholder="081234567890"
            onChange={setTestPhone}
          />
        </div>
      </Modal>
    </div>
  )
}

function formatTimingSummary(rule: CustomerWaRuleRow): string {
  if (rule.trigger_type === 'order_created_pending' || rule.trigger_type === 'payment_confirmed' || rule.trigger_type === 'order_rescheduled') {
    return rule.offset_minutes === 0 ? 'Segera (0 menit)' : `+${rule.offset_minutes} menit`
  }
  const dayLabel = rule.offset_days >= 0 ? `H+${rule.offset_days}` : `H${rule.offset_days}`
  const timeLabel = rule.send_time_wib ? rule.send_time_wib.slice(0, 5) : '09:00'
  return `${dayLabel} pukul ${timeLabel} WIB`
}
