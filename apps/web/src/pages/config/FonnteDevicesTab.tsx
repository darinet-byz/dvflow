import { useEffect, useState } from 'react'
import { hasPermission } from '../../lib/roles'
import { authorizedRequest } from '../../lib/session'
import { useAsyncData } from '../../lib/useAsyncData'
import { useSession } from '../../lib/useSession'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Select, TextInput } from '../../ui/Field'
import { ErrorState, SkeletonRows } from '../../ui/Feedback'
import { Modal } from '../../ui/Overlay'
import { DataTable, TableCell, TableRow } from '../../ui/Table'
import { useToast } from '../../ui/Toast'
import { IntegrationSetupDrawer, type SetupDrawerConfig } from './IntegrationSetupDrawer'

type FonnteDevice = {
  id: string
  name: string
  purpose: 'admin_bot' | 'cs'
  phone_number: string | null
  has_token: boolean
  is_active: boolean
  last_status: 'connect' | 'disconnect' | 'unknown'
  last_device_name: string | null
  last_checked_at: string | null
  assigned_product_ids: string[]
}

type FonntePayload = {
  devices: FonnteDevice[]
  product_assignments: { product_id: string; fonnte_device_id: string }[]
  products: { id: string; code: string; name: string; active: boolean }[]
}

const BASE = '/api/integrations/fonnte'
const COLUMNS = [
  { key: 'name', header: 'Label & Nomor WA' },
  { key: 'purpose', header: 'Peran' },
  { key: 'products', header: 'Dipakai Produk' },
  { key: 'status', header: 'Status Koneksi' },
  { key: 'actions', header: 'Aksi' },
]

const FONNTE_SETUP_STEPS = [
  'Buka dashboard Fonnte dan lakukan scan QR WhatsApp langsung di Fonnte hingga status device Connected.',
  'Salin Device Token dari dashboard Fonnte lalu tempel pada form Tambah Nomor WA di bawah.',
  'Pilih peran: "Bot Internal (Citta & Reminder)" untuk grup internal, atau "CS Customer" untuk follow-up peserta.',
  'Untuk pemantauan status terkirim/dibaca & alert putus, tempel Webhook Status & Webhook Connect dari tombol Webhook & Setup ke pengaturan device Fonnte.',
]

export function FonnteDevicesTab({
  onSummaryChange,
}: {
  onSummaryChange?: (summary: { botCount: number; csCount: number; disconnectedCount: number }) => void
}) {
  const { profile } = useSession()
  const toast = useToast()

  const [id, setId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [purpose, setPurpose] = useState<'admin_bot' | 'cs'>('cs')
  const [phoneNumber, setPhoneNumber] = useState('')
  const [token, setToken] = useState('')
  const [isActive, setIsActive] = useState(true)
  const [busy, setBusy] = useState(false)
  const [assignBusy, setAssignBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [setupDrawer, setSetupDrawer] = useState<SetupDrawerConfig | null>(null)
  const [deleting, setDeleting] = useState<FonnteDevice | null>(null)

  const { data, loading, error, reload } = useAsyncData(
    () => authorizedRequest<FonntePayload>(BASE),
    [],
  )

  const devices = data?.devices ?? []
  const products = data?.products ?? []
  const assignments = data?.product_assignments ?? []

  useEffect(() => {
    if (!data) return
    onSummaryChange?.({
      botCount: devices.filter((d) => d.purpose === 'admin_bot' && d.is_active).length,
      csCount: devices.filter((d) => d.purpose === 'cs' && d.is_active).length,
      disconnectedCount: devices.filter((d) => d.is_active && d.last_status === 'disconnect').length,
    })
  }, [data, devices, onSummaryChange])

  const productById = new Map(products.map((p) => [p.id, p]))
  const assignmentByProduct = new Map(assignments.map((a) => [a.product_id, a.fonnte_device_id]))
  const csDevices = devices.filter((d) => d.purpose === 'cs')

  function resetForm() {
    setId(null)
    setName('')
    setPurpose('cs')
    setPhoneNumber('')
    setToken('')
    setIsActive(true)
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

  async function openWebhookDrawer(device: FonnteDevice) {
    const res = await authorizedRequest<{ statusUrl: string; connectUrl: string; purpose: string }>(
      `${BASE}/${device.id}/webhook`,
    )
    setSetupDrawer({
      title: `Webhook & Setup Fonnte (${device.name})`,
      subtitle:
        res.purpose === 'admin_bot'
          ? 'Peran: Bot Internal (Citta AI & Reminder Grup).'
          : 'Peran: CS Customer (Follow-Up Peserta).',
      fields: [
        {
          id: 'fonnte-status-url',
          label: '1. URL Webhook Status Pesan (webhookstatus)',
          value: res.statusUrl,
          hint: 'Mencatat status sent / delivered / read otomatis di DVFlow.',
        },
        {
          id: 'fonnte-connect-url',
          label: '2. URL Webhook Status Koneksi (webhookconnect)',
          value: res.connectUrl,
          hint: 'Memperbarui status terhubung/terputus dan mengirim alert bila WhatsApp disconnect.',
        },
      ],
      steps: FONNTE_SETUP_STEPS,
    })
  }

  async function handleAssign(productId: string, nextDeviceId: string) {
    setAssignBusy(productId)
    try {
      await authorizedRequest(`${BASE}/product-assignments/${productId}`, {
        method: 'PUT',
        body: { fonnte_device_id: nextDeviceId === '' ? null : nextDeviceId },
      })
      reload()
      toast.show(nextDeviceId === '' ? 'Penugasan nomor CS dilepas.' : 'Nomor WA CS produk disimpan.', 'success')
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Gagal menyimpan pemetaan nomor CS.', 'danger')
    } finally {
      setAssignBusy(null)
    }
  }

  async function confirmDelete(device: FonnteDevice) {
    if (busy) return
    setBusy(true)
    try {
      await authorizedRequest(`${BASE}/${device.id}`, { method: 'DELETE' })
      if (id === device.id) resetForm()
      setDeleting(null)
      reload()
      toast.show('Device Fonnte dihapus.', 'success')
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Gagal menghapus device.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-md border border-line bg-soft/60 px-3.5 py-2.5 text-[12px] text-ink-soft">
        <strong className="text-ink">Info Fonnte Gateway:</strong> Scan QR WhatsApp dilakukan langsung di{' '}
        <strong className="text-ink">dashboard Fonnte</strong>. Salin <em>Device Token</em> dari Fonnte lalu tempel di
        sini — DVFlow bertugas sebagai pen-trigger pesan dan pemantau status koneksi.
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">Daftar Nomor WhatsApp (Fonnte Registry)</h2>
            <p className="text-[12px] text-ink-soft">
              Pisahkan nomor Bot Internal (Citta & Reminder grup) dari nomor CS Customer agar aman dari risiko ban.
            </p>
          </div>
          <Button
            size="sm"
            onClick={() =>
              setSetupDrawer({
                title: 'Panduan Setup Fonnte',
                subtitle: 'Scan QR tetap dilakukan langsung di dashboard Fonnte.',
                fields: [],
                steps: FONNTE_SETUP_STEPS,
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
                  purpose,
                  phone_number: phoneNumber,
                  token,
                  is_active: isActive,
                },
              })
              resetForm()
              reload()
              toast.show('Device Fonnte disimpan.', 'success')
            })
          }}
        >
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <TextInput
              id="fonnte-name"
              label="Label Nomor WA"
              value={name}
              onChange={setName}
              disabled={busy}
              placeholder="Contoh: CS Master Tiktok"
            />
            <Select
              id="fonnte-purpose"
              label="Peran Device"
              value={purpose}
              disabled={busy}
              onChange={(val) => setPurpose(val === 'admin_bot' ? 'admin_bot' : 'cs')}
              options={[
                { value: 'cs', label: 'CS Customer (Follow-Up Peserta)' },
                { value: 'admin_bot', label: 'Bot Internal (Citta AI & Reminder Grup)' },
              ]}
            />
            <TextInput
              id="fonnte-phone"
              label="Nomor WA Referensi (opsional)"
              value={phoneNumber}
              onChange={setPhoneNumber}
              disabled={busy}
              placeholder="Contoh: 628123456789"
            />
          </div>

          <TextInput
            id="fonnte-token"
            label="Device Token Fonnte"
            type="password"
            autoComplete="new-password"
            value={token}
            onChange={setToken}
            disabled={busy}
            placeholder={id ? 'Kosongkan untuk mempertahankan token tersimpan' : 'Salin Device Token dari dashboard Fonnte'}
          />

          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={isActive} disabled={busy} onChange={(e) => setIsActive(e.target.checked)} />
            Device aktif
          </label>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>
              {id ? 'Simpan Perubahan' : 'Tambah Nomor WA'}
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

        <div className="mt-4">
          {error ? <ErrorState message={error} action={<Button onClick={reload}>Coba lagi</Button>} /> : null}
          {loading && !data ? (
            <SkeletonRows rows={3} />
          ) : (
            <DataTable rowNumbers columns={COLUMNS}>
              {devices.map((device) => (
                <TableRow key={device.id}>
                  <TableCell>
                    <div className="font-medium text-ink">{device.name}</div>
                    <div className="text-[11px] text-ink-soft">
                      {device.phone_number ?? 'Nomor belum diisi'}
                      {!device.has_token ? ' · Token belum diisi' : ''}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge tone={device.purpose === 'admin_bot' ? 'primary' : 'webinar'}>
                      {device.purpose === 'admin_bot' ? 'Bot Internal' : 'CS Customer'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {device.purpose === 'admin_bot' ? (
                      <span className="text-[12px] text-ink-soft">Grup Internal & Citta AI</span>
                    ) : device.assigned_product_ids.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {device.assigned_product_ids.map((pid) => (
                          <Badge key={pid} tone="neutral">
                            {productById.get(pid)?.code ?? pid.slice(0, 6)}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[12px] text-ink-soft">Belum ditugaskan</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      tone={
                        !device.is_active
                          ? 'neutral'
                          : device.last_status === 'connect'
                            ? 'success'
                            : device.last_status === 'disconnect'
                              ? 'danger'
                              : 'warning'
                      }
                    >
                      {!device.is_active
                        ? 'Nonaktif'
                        : device.last_status === 'connect'
                          ? 'Terhubung'
                          : device.last_status === 'disconnect'
                            ? 'Terputus'
                            : 'Belum Dicek'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setId(device.id)
                          setName(device.name)
                          setPurpose(device.purpose)
                          setPhoneNumber(device.phone_number ?? '')
                          setToken('')
                          setIsActive(device.is_active)
                          setFailure(null)
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy || !device.has_token}
                        onClick={() =>
                          void run(async () => {
                            const res = await authorizedRequest<{
                              reachable: boolean
                              status: string
                              error: string | null
                            }>(`${BASE}/${device.id}/check`, { method: 'POST' })
                            reload()
                            if (!res.reachable) {
                              toast.show('Fonnte belum dapat dihubungi.', 'danger')
                            } else if (res.status === 'connect') {
                              toast.show('WhatsApp terhubung di Fonnte.', 'success')
                            } else {
                              toast.show(
                                res.error
                                  ? `Token ditolak Fonnte (${res.error}).`
                                  : 'WhatsApp terputus. Scan ulang QR di dashboard Fonnte.',
                                'danger',
                              )
                            }
                          })
                        }
                      >
                        Cek Status
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void run(() => openWebhookDrawer(device))}>
                        Webhook & Setup
                      </Button>
                      {hasPermission(profile, 'action.delete_master') ? (
                        <Button size="sm" variant="danger" disabled={busy} onClick={() => setDeleting(device)}>
                          Hapus
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </DataTable>
          )}
          {!loading && !error && devices.length === 0 ? (
            <p className="py-4 text-[13px] text-ink-soft">Belum ada device Fonnte terdaftar.</p>
          ) : null}
        </div>
      </Card>

      <Card>
        <h3 className="text-[14px] font-semibold text-ink">Pemetaan Nomor CS per Produk (1 Produk = 1 Nomor CS)</h3>
        <p className="mb-3 text-[12px] text-ink-soft">
          Isolasi ketat lintas produk: nomor CS Produk A tidak akan pernah dipakai untuk Produk B (tanpa fallback ke
          nomor Bot Internal).
        </p>

        {products.filter((p) => p.active).length === 0 ? (
          <p className="text-[13px] text-ink-soft">Belum ada produk aktif.</p>
        ) : (
          <div className="divide-y divide-line">
            {products
              .filter((p) => p.active)
              .map((prod) => {
                const currentDeviceId = assignmentByProduct.get(prod.id) ?? ''
                return (
                  <div
                    key={prod.id}
                    className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-ink">{prod.code}</span>{' '}
                      <span className="text-[13px] text-ink-soft">— {prod.name}</span>
                      {currentDeviceId === '' ? (
                        <span className="ml-2">
                          <Badge tone="warning">Belum diatur</Badge>
                        </span>
                      ) : null}
                    </div>
                    <div className="w-full sm:w-72">
                      <Select
                        id={`assign-cs-${prod.id}`}
                        ariaLabel={`Nomor CS untuk ${prod.code}`}
                        value={currentDeviceId}
                        disabled={assignBusy === prod.id}
                        onChange={(val) => void handleAssign(prod.id, val)}
                        options={[
                          { value: '', label: '— Belum diatur (nonaktif) —' },
                          ...csDevices.map((d) => ({
                            value: d.id,
                            label: `${d.name}${d.phone_number ? ` (${d.phone_number})` : ''}${!d.is_active ? ' [Nonaktif]' : ''}`,
                          })),
                        ]}
                      />
                    </div>
                  </div>
                )
              })}
          </div>
        )}
      </Card>

      <Modal
        open={deleting !== null}
        title="Hapus Device Fonnte"
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Batal</Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() => deleting !== null && void confirmDelete(deleting)}
            >
              Hapus Device
            </Button>
          </>
        }
      >
        <p>
          Hapus device <strong>{deleting?.name ?? ''}</strong> dari DVFlow? Pemetaan produk yang memakai device ini juga
          akan dilepas. Sesi WhatsApp di dashboard Fonnte tidak terhapus.
        </p>
      </Modal>

      <IntegrationSetupDrawer config={setupDrawer} onClose={() => setSetupDrawer(null)} />
    </div>
  )
}
