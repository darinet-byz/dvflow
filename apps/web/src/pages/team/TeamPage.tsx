import { useState } from 'react'
import { isMasterAdminRole, type AppRole } from '@dvflow/shared'
import { ApiError } from '../../lib/api'
import { authorizedRequest } from '../../lib/session'
import { ROLE_LABELS, hasAllProductAccess, hasPermission } from '../../lib/roles'
import { fetchAdvertiserChoices, fetchConfigLists, invalidateConfigCaches } from '../../lib/queries'
import { useAsyncData } from '../../lib/useAsyncData'
import { useSession } from '../../lib/useSession'
import { PageHeader } from '../../layout/PageHeader'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Select, SearchInput, TextInput } from '../../ui/Field'
import { ErrorState, SkeletonRows } from '../../ui/Feedback'
import { Modal } from '../../ui/Overlay'
import { DataTable, TableCell, TableRow } from '../../ui/Table'
import { useToast } from '../../ui/Toast'
import { ConfigSection } from '../config/ConfigSection'
import { ADVERTISER_SPEC } from '../config/specs'
import { TeamAdvertiserFields, type AdvertiserCreateMode } from './TeamAdvertiserFields'

type Member = {
  id: string
  username: string
  display_name: string
  role: AppRole
  active: boolean
  has_all_product_access?: boolean
  allowed_product_codes?: string[]
  /** A20: hanya role advertiser. */
  advertiser_id?: string | null
}

/** Role yang wajib memegang satu pengiklan (A20). */
const ADVERTISER_ROLE = 'advertiser'

/** A49: batasi badge produk agar baris tidak memanjang saat produk banyak. */
const MAX_PRODUCT_BADGES = 4

function ProductAccessBadges({ member }: { member: Member }) {
  if (member.has_all_product_access !== false) {
    return <Badge tone="neutral">Semua Produk</Badge>
  }
  const codes = member.allowed_product_codes ?? []
  if (codes.length === 0) return <span className="text-[12px] text-ink-muted">-</span>
  const visible = codes.slice(0, MAX_PRODUCT_BADGES)
  const hidden = codes.length - visible.length
  return (
    <div className="flex max-w-[240px] flex-wrap items-center gap-1">
      {visible.map((code) => (
        <Badge key={code} tone="primary">{code}</Badge>
      ))}
      {hidden > 0 ? (
        <span title={codes.join(', ')}>
          <Badge tone="neutral">+{hidden} produk</Badge>
        </span>
      ) : null}
    </div>
  )
}

const columns = [
  { key: 'username', header: 'Username' },
  { key: 'display_name', header: 'Nama' },
  { key: 'role', header: 'Role' },
  { key: 'product_access', header: 'Akses Produk' },
  { key: 'active', header: 'Status' },
  { key: 'actions', header: 'Aksi' },
]

export function TeamPage() {
  const session = useSession()
  const profile = session.profile
  const master = isMasterAdminRole(profile?.role ?? '')
  const canAssignAllProducts = hasAllProductAccess(profile)
  const canManageTeam = hasPermission(profile, 'team.manage')
  const canManageAdvertisers = hasPermission(profile, 'config.produk') && hasAllProductAccess(profile)
  const [activeTab, setActiveTab] = useState<'anggota' | 'pengiklan'>(() => {
    const requested = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null
    if (requested === 'pengiklan' && canManageAdvertisers) return 'pengiklan'
    if (canManageTeam) return 'anggota'
    return 'pengiklan'
  })
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<AppRole>('member')
  const [hasAllProducts, setHasAllProducts] = useState(canAssignAllProducts)
  const [selectedProductCodes, setSelectedProductCodes] = useState<string[]>([])
  const [advertiserMode, setAdvertiserMode] = useState<AdvertiserCreateMode>(() => (canManageAdvertisers ? 'new' : 'existing'))
  const [advertiserId, setAdvertiserId] = useState('')
  const [newAdvertiserName, setNewAdvertiserName] = useState('')
  const [newAdvertiserCode, setNewAdvertiserCode] = useState('')
  const [newAdvertiserSalutation, setNewAdvertiserSalutation] = useState('')

  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [usernameError, setUsernameError] = useState<string | null>(null)
  const [blockedUser, setBlockedUser] = useState<Member | null>(null)

  const [editing, setEditing] = useState<Member | null>(null)
  const [editDisplayName, setEditDisplayName] = useState('')
  const [editRole, setEditRole] = useState<AppRole>('member')
  const [editActive, setEditActive] = useState(true)
  const [editPassword, setEditPassword] = useState('')
  const [editHasAllProducts, setEditHasAllProducts] = useState(true)
  const [editSelectedProductCodes, setEditSelectedProductCodes] = useState<string[]>([])
  const [editAdvertiserId, setEditAdvertiserId] = useState('')

  const [deleting, setDeleting] = useState<Member | null>(null)

  const toast = useToast()
  const { data, loading, error, reload } = useAsyncData(
    () => (canManageTeam ? authorizedRequest<{ users: Member[] }>('/api/internal/users') : Promise.resolve({ users: [] as Member[] })),
    [canManageTeam],
  )

  const { data: configLists } = useAsyncData(() => fetchConfigLists(), [])
  // Role kustom dari Konfigurasi Role juga harus dapat dipilih (bukan hanya daftar tetap).
  const { data: roleList } = useAsyncData(
    () => (canManageTeam ? authorizedRequest<{ roles: { id: string; name: string }[] }>('/api/roles') : Promise.resolve({ roles: [] })),
    [canManageTeam],
  )
  const productOptions = configLists?.products ?? []
  const { data: advertiserChoices, reload: reloadAdvertisers } = useAsyncData(fetchAdvertiserChoices, [])
  const advertiserOptions = (current: string) => [
    { value: '', label: 'Pilih pengiklan' },
    ...(advertiserChoices ?? [])
      .filter((item) => item.active || item.id === current)
      .map((item) => ({ value: item.id, label: `${item.code} — ${item.name}${item.active ? '' : ' (nonaktif)'}` })),
  ]

  // Nama role sama persis dengan Konfigurasi Role; ROLE_LABELS hanya cadangan saat daftar belum dimuat.
  const roleNames = new Map((roleList?.roles ?? []).map((item) => [item.id, item.name]))
  const roleLabel = (id: string) => roleNames.get(id) ?? ROLE_LABELS[id] ?? id

  const term = search.trim().toLowerCase()
  const rows = (data?.users ?? []).filter((row) =>
    [row.username, row.display_name, roleLabel(row.role)].some((value) =>
      value.toLowerCase().includes(term),
    ),
  )
  // Manajer tim hanya boleh menambah anggota; edit/hapus tetap Developer/Owner.
  const visibleColumns = master ? columns : columns.filter((column) => column.key !== 'actions')

  const currentUserId = session.profile && 'user_id' in session.profile ? session.profile.user_id : null
  const currentUsername = session.profile && 'username' in session.profile ? session.profile.username : null

  function isSelf(row: Member): boolean {
    if (currentUserId && row.id === currentUserId) return true
    if (currentUsername && row.username.toLowerCase() === currentUsername.toLowerCase()) return true
    return false
  }

  async function submit() {
    if (busy) return
    setUsernameError(null)
    if (!username.trim() || /\s/.test(username.trim()) || password.length < 8) {
      setFailure('Username wajib diisi tanpa spasi. Password minimal 8 karakter.')
      return
    }
    const normalizedUsername = username.trim().toLowerCase()
    if ((data?.users ?? []).some((row) => row.username.trim().toLowerCase() === normalizedUsername)) {
      setUsernameError('Username sudah dipakai.')
      setFailure(null)
      return
    }
    const effectiveAllProducts = role === ADVERTISER_ROLE ? false : hasAllProducts
    if (!effectiveAllProducts && selectedProductCodes.length === 0 && role !== ADVERTISER_ROLE) {
      setFailure('Pilih minimal satu produk jika akses produk dibatasi.')
      return
    }
    const creatingNewAdvertiser = role === ADVERTISER_ROLE && canManageAdvertisers && advertiserMode === 'new'
    if (role === ADVERTISER_ROLE && creatingNewAdvertiser) {
      if (!newAdvertiserName.trim()) {
        setFailure('Nama pengiklan wajib diisi.')
        return
      }
      if (!/^\d{2}$/.test(newAdvertiserCode.trim())) {
        setFailure('Kode pengiklan wajib tepat 2 digit angka (mis. 01, 12).')
        return
      }
    } else if (role === ADVERTISER_ROLE && !advertiserId) {
      setFailure('Pilih pengiklan untuk role Advertiser.')
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      const body: Record<string, unknown> = {
        username: username.trim(),
        display_name: creatingNewAdvertiser ? newAdvertiserName.trim() : username.trim(),
        initial_password: password,
        role,
      }
      if (role === ADVERTISER_ROLE) {
        if (creatingNewAdvertiser) {
          body.new_advertiser = {
            name: newAdvertiserName.trim(),
            code: newAdvertiserCode.trim(),
            ...(newAdvertiserSalutation.trim() ? { salutation: newAdvertiserSalutation.trim() } : {}),
          }
        } else {
          body.advertiser_id = advertiserId
        }
      }
      if (!effectiveAllProducts) {
        body.has_all_product_access = false
        body.product_codes = selectedProductCodes
      }
      await authorizedRequest('/api/internal/users', {
        method: 'POST',
        body,
      })
      setUsername('')
      setPassword('')
      setRole('member')
      setHasAllProducts(canAssignAllProducts)
      setSelectedProductCodes([])
      setAdvertiserId('')
      setNewAdvertiserName('')
      setNewAdvertiserCode('')
      setNewAdvertiserSalutation('')
      if (creatingNewAdvertiser) {
        invalidateConfigCaches()
        reloadAdvertisers()
      }
      reload()
      toast.show(creatingNewAdvertiser ? 'Member & pengiklan baru berhasil ditambahkan.' : 'Member berhasil ditambahkan.', 'success')
    } catch (e) {
      if (e instanceof ApiError && e.code === 'USERNAME_TAKEN') {
        setUsernameError('Username sudah dipakai.')
        setFailure(null)
        return
      }
      setFailure(e instanceof Error ? e.message : 'Member gagal ditambahkan.')
    } finally {
      setBusy(false)
    }
  }

  function startEdit(row: Member) {
    setEditing(row)
    setEditDisplayName(row.display_name)
    setEditRole(row.role)
    setEditActive(row.active)
    setEditPassword('')
    setEditHasAllProducts(row.has_all_product_access !== false)
    setEditSelectedProductCodes(row.allowed_product_codes ?? [])
    setEditAdvertiserId(row.advertiser_id ?? '')
  }

  async function saveEdit() {
    if (!editing || busy) return
    if (!editDisplayName.trim()) {
      toast.show('Nama tampilan wajib diisi.', 'danger')
      return
    }
    if (editPassword !== '' && editPassword.length < 8) {
      toast.show('Password baru minimal 8 karakter.', 'danger')
      return
    }
    const effectiveEditAllProducts = editRole === ADVERTISER_ROLE ? false : editHasAllProducts
    if (!effectiveEditAllProducts && editSelectedProductCodes.length === 0 && editRole !== ADVERTISER_ROLE) {
      toast.show('Pilih minimal satu produk jika akses produk dibatasi.', 'danger')
      return
    }
    if (editRole === ADVERTISER_ROLE && !editAdvertiserId) {
      toast.show('Pilih pengiklan untuk role Advertiser.', 'danger')
      return
    }
    setBusy(true)
    try {
      const body: Record<string, unknown> = {
        display_name: editDisplayName.trim(),
        role: editRole,
        active: editActive,
        has_all_product_access: effectiveEditAllProducts,
        product_codes: effectiveEditAllProducts ? [] : editSelectedProductCodes,
      }
      if (editRole === ADVERTISER_ROLE) body['advertiser_id'] = editAdvertiserId
      if (editPassword !== '') body['new_password'] = editPassword
      await authorizedRequest(`/api/internal/users/${editing.id}`, {
        method: 'PATCH',
        body,
      })
      setEditing(null)
      reload()
      toast.show('Member berhasil diperbarui.', 'success')
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Member gagal diperbarui.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete(row: Member) {
    if (busy) return
    setBusy(true)
    try {
      await authorizedRequest(`/api/internal/users/${row.id}`, { method: 'DELETE' })
      setDeleting(null)
      reload()
      toast.show('Member berhasil dihapus.', 'success')
    } catch (e) {
      if (e instanceof ApiError && e.code === 'USER_HAS_DATA') {
        setDeleting(null)
        setBlockedUser(row)
        return
      }
      toast.show(e instanceof Error ? e.message : 'Member gagal dihapus.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  async function deactivateUser(row: Member) {
    if (busy) return
    setBusy(true)
    try {
      await authorizedRequest(`/api/internal/users/${row.id}`, {
        method: 'PATCH',
        body: { active: false },
      })
      setBlockedUser(null)
      reload()
      toast.show('User berhasil dinonaktifkan.', 'success')
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'User gagal dinonaktifkan.', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const roleOptions = roleList?.roles?.length
    ? roleList.roles.map((item) => ({ value: item.id, label: item.name }))
    : Object.entries(ROLE_LABELS)
        .filter(([value]) => master || !['developer', 'owner', 'manajer', 'admin'].includes(value))
        .map(([value, label]) => ({ value, label }))

  const resolvedTab: 'anggota' | 'pengiklan' =
    activeTab === 'pengiklan' && canManageAdvertisers
      ? 'pengiklan'
      : canManageTeam
        ? 'anggota'
        : 'pengiklan'

  return (
    <>
      <PageHeader
        title="Tim"
        description={
          resolvedTab === 'pengiklan'
            ? 'Kelola kode 2 digit dan sapaan WhatsApp pengiklan (termasuk pengiklan tanpa akun login).'
            : 'Kelola akun login tim dan akses produk. Untuk pengiklan baru, kode pengiklan dapat dibuat langsung saat menambah anggota.'
        }
      />
      {canManageTeam && canManageAdvertisers ? (
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Menu Tim">
          <Button
            role="tab"
            aria-selected={resolvedTab === 'anggota'}
            variant={resolvedTab === 'anggota' ? 'primary' : 'secondary'}
            onClick={() => setActiveTab('anggota')}
          >
            Anggota Tim
          </Button>
          <Button
            role="tab"
            aria-selected={resolvedTab === 'pengiklan'}
            variant={resolvedTab === 'pengiklan' ? 'primary' : 'secondary'}
            onClick={() => setActiveTab('pengiklan')}
          >
            Daftar Pengiklan
          </Button>
        </div>
      ) : null}

      {resolvedTab === 'pengiklan' ? (
        <ConfigSection
          spec={ADVERTISER_SPEC}
          onChanged={() => {
            invalidateConfigCaches()
            reloadAdvertisers()
          }}
        />
      ) : (
        <>
          <Card>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <TextInput
              id="team-username"
              label="Username"
              value={username}
              onChange={(value) => {
                setUsername(value)
                setUsernameError(null)
                setFailure(null)
              }}
              disabled={busy}
              autoComplete="off"
              error={usernameError}
            />
            <TextInput
              id="team-password"
              label="Password awal"
              type="password"
              value={password}
              onChange={setPassword}
              disabled={busy}
              autoComplete="new-password"
              placeholder="Minimal 8 karakter"
            />
            <Select
              id="team-role"
              label="Role"
              value={role}
              onChange={(value) => {
                setRole(value as AppRole)
                if (value === ADVERTISER_ROLE) setHasAllProducts(false)
              }}
              disabled={busy}
              options={roleOptions}
            />
            <div className="flex items-end">
              <Button type="submit" variant="primary" loading={busy}>
                Tambah member
              </Button>
            </div>
          </div>

          {role === ADVERTISER_ROLE ? (
            <TeamAdvertiserFields
              canCreateAdvertiser={canManageAdvertisers}
              mode={advertiserMode}
              onModeChange={setAdvertiserMode}
              advertiserId={advertiserId}
              onAdvertiserIdChange={setAdvertiserId}
              advertiserOptions={advertiserOptions(advertiserId)}
              newName={newAdvertiserName}
              onNewNameChange={setNewAdvertiserName}
              newCode={newAdvertiserCode}
              onNewCodeChange={setNewAdvertiserCode}
              newSalutation={newAdvertiserSalutation}
              onNewSalutationChange={setNewAdvertiserSalutation}
              busy={busy}
            />
          ) : null}

          <div className="rounded-lg border border-line bg-page p-3 flex flex-col gap-2">
            <span className="text-[12px] font-semibold text-ink">Akses Produk:</span>
            <div className="flex flex-wrap gap-4 text-[13px]">
              {role !== ADVERTISER_ROLE ? (
                <label className={`flex items-center gap-2 font-medium ${canAssignAllProducts ? 'cursor-pointer text-ink' : 'cursor-not-allowed text-ink-muted'}`}>
                  <input
                    type="radio"
                    name="team-create-scope"
                    checked={hasAllProducts}
                    disabled={!canAssignAllProducts || busy}
                    onChange={() => setHasAllProducts(true)}
                    className="text-primary focus:ring-primary"
                  />
                  Semua Produk (All Products)
                </label>
              ) : null}
              <label className="flex items-center gap-2 cursor-pointer font-medium text-ink">
                <input
                  type="radio"
                  name="team-create-scope"
                  checked={role === ADVERTISER_ROLE || !hasAllProducts}
                  disabled={busy}
                  onChange={() => setHasAllProducts(false)}
                  className="text-primary focus:ring-primary"
                />
                Produk Tertentu (Specific Products)
              </label>
            </div>
            {canAssignAllProducts ? null : (
              <p className="text-[11px] text-ink-muted">
                Anda hanya dapat memberikan produk yang Anda pegang.
              </p>
            )}

            {(role === ADVERTISER_ROLE || !hasAllProducts) && (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 max-h-48 overflow-y-auto p-1">
                {productOptions.length === 0 ? (
                  <p className="text-[12px] text-ink-muted">Memuat daftar produk...</p>
                ) : (
                  productOptions.map((p) => {
                    const checked = selectedProductCodes.includes(p.value)
                    return (
                      <label key={p.value} className="flex items-center gap-2 rounded p-1 hover:bg-soft cursor-pointer text-[12px]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedProductCodes([...selectedProductCodes, p.value])
                            else setSelectedProductCodes(selectedProductCodes.filter((c) => c !== p.value))
                          }}
                          className="h-3.5 w-3.5 rounded border-line text-primary focus:ring-primary"
                        />
                        <span className="truncate text-ink">{p.label}</span>
                      </label>
                    )
                  })
                )}
              </div>
            )}
          </div>
        </form>
        {failure ? (
          <p role="alert" className="mt-3 text-danger">
            {failure}
          </p>
        ) : null}
      </Card>

      <div className="mt-4">
        <Card>
          <SearchInput
            id="team-search"
            value={search}
            onChange={setSearch}
            placeholder="Cari username, nama, atau role"
          />
          {error ? <ErrorState message={error} action={<Button onClick={reload}>Coba lagi</Button>} /> : null}
          {loading && !data ? (
            <SkeletonRows rows={3} />
          ) : (
            <DataTable
              rowNumbers
              columns={visibleColumns}
              exportConfig={{
                filename: 'team',
                disabled: loading || error !== null,
                columns: visibleColumns.filter((c) => c.key !== 'actions'),
                loadRows: () =>
                  rows.map((row) => ({
                    username: row.username,
                    display_name: row.display_name,
                    role: roleLabel(row.role),
                    product_access: row.has_all_product_access !== false
                      ? 'Semua Produk'
                      : (row.allowed_product_codes ?? []).join(', '),
                    active: row.active ? 'Aktif' : 'Nonaktif',
                  })),
              }}
            >
              {rows.map((row) => {
                const self = isSelf(row)
                return (
                  <TableRow key={row.id}>
                    <TableCell>{row.username}</TableCell>
                    <TableCell>{row.display_name}</TableCell>
                    <TableCell>{roleLabel(row.role)}</TableCell>
                    <TableCell>
                      <ProductAccessBadges member={row} />
                    </TableCell>
                    <TableCell>
                      <Badge tone={row.active ? 'success' : 'danger'}>
                        {row.active ? 'Aktif' : 'Nonaktif'}
                      </Badge>
                    </TableCell>
                    {master ? (
                      <TableCell>
                        <div className="flex flex-wrap gap-1.5">
                          <Button size="sm" disabled={busy} onClick={() => startEdit(row)}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busy || self}
                            title={self ? 'Tidak dapat menghapus akun sendiri' : undefined}
                            onClick={() => setDeleting(row)}
                          >
                            Hapus
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                )
              })}
            </DataTable>
          )}
          {!loading && !error && rows.length === 0 ? (
            <p className="py-4 text-ink-soft">Tidak ada member yang cocok.</p>
          ) : null}
        </Card>
      </div>

      {/* Modal Edit Member */}
      <Modal
        open={editing !== null}
        title={editing ? `Edit Member: ${editing.username}` : 'Edit Member'}
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>Batal</Button>
            <Button variant="primary" loading={busy} onClick={() => void saveEdit()}>
              Simpan
            </Button>
          </>
        }
      >
        {editing === null ? null : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void saveEdit()
            }}
          >
            <TextInput
              id="team-edit-display-name"
              label="Nama tampilan"
              value={editDisplayName}
              onChange={setEditDisplayName}
              disabled={busy}
            />
            <Select
              id="team-edit-role"
              label="Role"
              value={editRole}
              options={roleOptions}
              disabled={busy || isSelf(editing)}
              onChange={(val) => {
                setEditRole(val as AppRole)
                if (val === ADVERTISER_ROLE) setEditHasAllProducts(false)
              }}
            />
            {editRole === ADVERTISER_ROLE ? (
              <Select
                id="team-edit-advertiser"
                label="Pengiklan (hanya order kode ini yang terlihat)"
                value={editAdvertiserId}
                options={advertiserOptions(editAdvertiserId)}
                disabled={busy}
                onChange={setEditAdvertiserId}
              />
            ) : null}
            <TextInput
              id="team-edit-password"
              label="Reset password baru (opsional)"
              type="password"
              value={editPassword}
              onChange={setEditPassword}
              disabled={busy}
              autoComplete="new-password"
              placeholder="Kosongkan jika tidak ingin mengubah password"
            />
            <label className="flex items-center gap-2 text-[13px] font-medium text-ink">
              <input
                type="checkbox"
                checked={editActive}
                disabled={busy || isSelf(editing)}
                onChange={(e) => setEditActive(e.target.checked)}
              />
              Akun aktif (dapat login)
            </label>

            <div className="rounded-lg border border-line bg-page p-3 flex flex-col gap-2">
              <span className="text-[12px] font-semibold text-ink">Akses Produk:</span>
              <div className="flex flex-wrap gap-4 text-[13px]">
                {editRole !== ADVERTISER_ROLE ? (
                  <label className="flex items-center gap-2 cursor-pointer font-medium text-ink">
                    <input
                      type="radio"
                      name="team-edit-scope"
                      checked={editHasAllProducts}
                      onChange={() => setEditHasAllProducts(true)}
                      className="text-primary focus:ring-primary"
                    />
                    Semua Produk
                  </label>
                ) : null}
                <label className="flex items-center gap-2 cursor-pointer font-medium text-ink">
                  <input
                    type="radio"
                    name="team-edit-scope"
                    checked={editRole === ADVERTISER_ROLE || !editHasAllProducts}
                    onChange={() => setEditHasAllProducts(false)}
                    className="text-primary focus:ring-primary"
                  />
                  Produk Tertentu
                </label>
              </div>

              {(editRole === ADVERTISER_ROLE || !editHasAllProducts) && (
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 max-h-40 overflow-y-auto p-1">
                  {productOptions.map((p) => {
                    const checked = editSelectedProductCodes.includes(p.value)
                    return (
                      <label key={p.value} className="flex items-center gap-2 rounded p-1 hover:bg-soft cursor-pointer text-[12px]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setEditSelectedProductCodes([...editSelectedProductCodes, p.value])
                            else setEditSelectedProductCodes(editSelectedProductCodes.filter((c) => c !== p.value))
                          }}
                          className="h-3.5 w-3.5 rounded border-line text-primary focus:ring-primary"
                        />
                        <span className="truncate text-ink">{p.label}</span>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={deleting !== null}
        title="Hapus Member"
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Batal</Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={() => deleting !== null && void confirmDelete(deleting)}
            >
              Hapus Member
            </Button>
          </>
        }
      >
        <p>
          Apakah Anda yakin ingin menghapus member{' '}
          <strong>{deleting ? `${deleting.display_name} (${deleting.username})` : ''}</strong> secara permanen? Seluruh
          sesi aktif pengguna ini juga akan dihentikan.
        </p>
      </Modal>

      <Modal
        open={blockedUser !== null}
        title="Tidak Bisa Menghapus"
        onClose={() => setBlockedUser(null)}
        footer={
          <>
            <Button onClick={() => setBlockedUser(null)} disabled={busy}>Batal</Button>
            <Button variant="primary" loading={busy} onClick={() => blockedUser !== null && void deactivateUser(blockedUser)}>
              Non-Aktifkan
            </Button>
          </>
        }
      >
        <p>
          User <strong>{blockedUser ? `${blockedUser.display_name} (${blockedUser.username})` : ''}</strong> memiliki
          data historis (report/order/presensi) dan tidak dapat dihapus. Nonaktifkan saja agar data tetap utuh.
        </p>
      </Modal>
        </>
      )}
    </>
  )
}
