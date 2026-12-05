import { Select, TextInput } from '../../ui/Field'

export type AdvertiserCreateMode = 'new' | 'existing'

export type TeamAdvertiserFieldsProps = {
  canCreateAdvertiser: boolean
  mode: AdvertiserCreateMode
  onModeChange: (mode: AdvertiserCreateMode) => void
  advertiserId: string
  onAdvertiserIdChange: (value: string) => void
  advertiserOptions: { value: string; label: string }[]
  newName: string
  onNewNameChange: (value: string) => void
  newCode: string
  onNewCodeChange: (value: string) => void
  newSalutation: string
  onNewSalutationChange: (value: string) => void
  busy: boolean
}

/**
 * A104: pilihan pengiklan saat menambah anggota tim ber-role Advertiser.
 *
 * Jika user memiliki izin `config.produk` + akses semua produk, tersedia mode
 * "Buat pengiklan baru" langsung inline (1 langkah bersama pembuatan akun login)
 * sekaligus mode "Pilih pengiklan eksisting".
 */
export function TeamAdvertiserFields({
  canCreateAdvertiser,
  mode,
  onModeChange,
  advertiserId,
  onAdvertiserIdChange,
  advertiserOptions,
  newName,
  onNewNameChange,
  newCode,
  onNewCodeChange,
  newSalutation,
  onNewSalutationChange,
  busy,
}: TeamAdvertiserFieldsProps) {
  const effectiveMode: AdvertiserCreateMode = canCreateAdvertiser ? mode : 'existing'

  return (
    <div className="rounded-lg border border-line bg-page p-3 flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <span className="text-[12px] font-semibold text-ink">Pengiklan:</span>
        {canCreateAdvertiser ? (
          <div className="flex flex-wrap gap-4 text-[13px]">
            <label className="flex items-center gap-2 cursor-pointer font-medium text-ink">
              <input
                type="radio"
                name="team-advertiser-mode"
                checked={effectiveMode === 'new'}
                disabled={busy}
                onChange={() => onModeChange('new')}
                className="text-primary focus:ring-primary"
              />
              Buat pengiklan baru
            </label>
            <label className="flex items-center gap-2 cursor-pointer font-medium text-ink">
              <input
                type="radio"
                name="team-advertiser-mode"
                checked={effectiveMode === 'existing'}
                disabled={busy}
                onChange={() => onModeChange('existing')}
                className="text-primary focus:ring-primary"
              />
              Pilih pengiklan eksisting
            </label>
          </div>
        ) : null}
      </div>

      {effectiveMode === 'new' ? (
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <TextInput
            id="team-new-advertiser-name"
            label="Nama pengiklan"
            value={newName}
            onChange={onNewNameChange}
            disabled={busy}
            maxLength={200}
            placeholder="mis. Zul"
          />
          <div>
            <TextInput
              id="team-new-advertiser-code"
              label="Kode pengiklan (2 digit)"
              value={newCode}
              onChange={(value) => onNewCodeChange(value.replace(/\D/g, '').slice(0, 2))}
              disabled={busy}
              maxLength={2}
              placeholder="mis. 12"
            />
            <p className="mt-1 text-[11px] text-ink-muted">Tepat 2 digit angka numerik (mis. 01, 12).</p>
          </div>
          <TextInput
            id="team-new-advertiser-salutation"
            label="Sapaan WA (opsional)"
            value={newSalutation}
            onChange={onNewSalutationChange}
            disabled={busy}
            maxLength={20}
            placeholder="mis. Mas / Mbak / Kak"
          />
        </div>
      ) : (
        <div className="max-w-sm">
          <Select
            id="team-advertiser"
            label="Pengiklan eksisting"
            value={advertiserId}
            onChange={onAdvertiserIdChange}
            disabled={busy}
            options={advertiserOptions}
          />
        </div>
      )}
    </div>
  )
}
