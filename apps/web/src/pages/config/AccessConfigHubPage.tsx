import { useSearchParams } from 'react-router-dom'
import { hasPermission } from '../../lib/roles'
import { useSession } from '../../lib/useSession'
import { PageHeader } from '../../layout/PageHeader'
import { Button } from '../../ui/Button'
import { ErrorState } from '../../ui/Feedback'
import { TicketConfigPage } from './TicketConfigPage'
import { ZoomPage } from './ZoomPage'

type AccessConfigTab = 'zoom' | 'tiket'

/**
 * A103: Halaman gabungan Konfigurasi Zoom & Konfigurasi Barcode / Tiket (`/akses-peserta`).
 *
 * Izin tetap mengikuti kunci RBAC masing-masing (`config.zoom` dan `config.tiket`).
 */
export function AccessConfigHubPage() {
  const { profile } = useSession()
  const [searchParams, setSearchParams] = useSearchParams()

  const canZoom = hasPermission(profile, 'config.zoom')
  const canTicket = hasPermission(profile, 'config.tiket')

  const tabs: Array<{ key: AccessConfigTab; label: string }> = [
    ...(canZoom ? [{ key: 'zoom' as const, label: 'Konfigurasi Zoom' }] : []),
    ...(canTicket ? [{ key: 'tiket' as const, label: 'Barcode / Tiket' }] : []),
  ]

  if (tabs.length === 0) {
    return <ErrorState title="Tidak punya akses" message="Menu ini tidak tersedia untuk role Anda." />
  }

  const requested = searchParams.get('tab')
  const activeTab: AccessConfigTab =
    requested === 'tiket' && canTicket
      ? 'tiket'
      : requested === 'zoom' && canZoom
        ? 'zoom'
        : tabs[0]!.key

  function selectTab(next: AccessConfigTab): void {
    setSearchParams({ tab: next }, { replace: true })
  }

  return (
    <>
      <PageHeader
        title="Zoom & Tiket"
        description="Atur link Zoom webinar dan catatan tiket/barcode seminar yang diakses peserta."
      />

      {tabs.length > 1 ? (
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Zoom & Tiket">
          {tabs.map((tab) => (
            <Button
              key={tab.key}
              role="tab"
              aria-selected={activeTab === tab.key}
              variant={activeTab === tab.key ? 'primary' : 'secondary'}
              onClick={() => selectTab(tab.key)}
            >
              {tab.label}
            </Button>
          ))}
        </div>
      ) : null}

      {activeTab === 'zoom' ? <ZoomPage embedded /> : <TicketConfigPage embedded />}
    </>
  )
}
