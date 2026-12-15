import { useState } from 'react'
import { Button } from '../../ui/Button'
import { Drawer } from '../../ui/Overlay'
import { useToast } from '../../ui/Toast'

export type SetupCopyField = {
  id: string
  label: string
  value: string
  hint?: string
  secret?: boolean
}

export type SetupDrawerConfig = {
  title: string
  subtitle?: string
  fields: SetupCopyField[]
  steps: string[]
}

/**
 * Slide-over Drawer seragam untuk URL Webhook, Signing Secret, & Checklist Setup
 * di Pusat `Integrasi & API` — menjaga layar utama tetap bersih dari teks panjang.
 */
export function IntegrationSetupDrawer({
  config,
  onClose,
}: {
  config: SetupDrawerConfig | null
  onClose: () => void
}) {
  const toast = useToast()
  const [revealed, setRevealed] = useState<Record<string, boolean>>({})

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.show(`${label} disalin.`, 'success')
    } catch {
      toast.show('Gagal menyalin ke clipboard.', 'danger')
    }
  }

  return (
    <Drawer open={config !== null} title={config?.title ?? 'Webhook & Panduan Setup'} onClose={onClose}>
      {config === null ? null : (
        <div className="flex flex-col gap-4 text-[13px] text-ink">
          {config.subtitle ? <p className="text-ink-soft">{config.subtitle}</p> : null}

          {config.fields.map((field) => {
            const isHidden = field.secret === true && !revealed[field.id]
            return (
              <div key={field.id} className="flex flex-col gap-1">
                <label htmlFor={`setup-field-${field.id}`} className="text-[12px] font-semibold text-ink">
                  {field.label}
                </label>
                <div className="flex gap-2">
                  <input
                    id={`setup-field-${field.id}`}
                    readOnly
                    type={isHidden ? 'password' : 'text'}
                    value={field.value}
                    className="w-full min-w-0 rounded-sm border border-line bg-soft/60 px-2.5 py-2 font-mono text-[12px] text-ink"
                  />
                  {field.secret ? (
                    <Button
                      size="sm"
                      onClick={() => setRevealed((prev) => ({ ...prev, [field.id]: !prev[field.id] }))}
                    >
                      {isHidden ? 'Lihat' : 'Tutup'}
                    </Button>
                  ) : null}
                  <Button size="sm" onClick={() => void copy(field.value, field.label)}>
                    Salin
                  </Button>
                </div>
                {field.hint ? <p className="text-[11px] text-ink-soft">{field.hint}</p> : null}
              </div>
            )
          })}

          {config.steps.length > 0 ? (
            <div className="rounded-md border border-line bg-soft/40 p-3">
              <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-ink-soft">
                Checklist Setup
              </h3>
              <ol className="list-decimal space-y-1.5 pl-4 text-[12px] text-ink">
                {config.steps.map((step, idx) => (
                  <li key={idx}>{step}</li>
                ))}
              </ol>
            </div>
          ) : null}

          <div className="flex justify-end pt-2">
            <Button onClick={onClose}>Tutup</Button>
          </div>
        </div>
      )}
    </Drawer>
  )
}
