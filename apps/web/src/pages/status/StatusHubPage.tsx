import { useSearchParams } from 'react-router-dom'
import { hasPermission } from '../../lib/roles'
import { useSession } from '../../lib/useSession'
import { PageHeader } from '../../layout/PageHeader'
import { Button } from '../../ui/Button'
import { ErrorState } from '../../ui/Feedback'
import { AdvertiserStatusPage } from './AdvertiserStatusPage'
import { ProductStatusPage } from './ProductStatusPage'

type StatusTab = 'produk' | 'advertiser'

/**
 * A103: Halaman gabungan Status Produk & Status Pengiklan (`/status`).
 *
 * Izin tetap mengikuti kunci RBAC masing-masing (`operasional.product_status` dan
 * `operasional.advertiser_status`): user yang hanya punya 1 izin hanya melihat tabnya.
 */
export function StatusHubPage() {
  const { profile } = useSession()
  const [searchParams, setSearchParams] = useSearchParams()

  const canProduct = hasPermission(profile, 'operasional.product_status')
  const canAdvertiser = hasPermission(profile, 'operasional.advertiser_status')

  const tabs: Array<{ key: StatusTab; label: string }> = [
    ...(canProduct ? [{ key: 'produk' as const, label: 'Status Produk' }] : []),
    ...(canAdvertiser ? [{ key: 'advertiser' as const, label: 'Status Pengiklan' }] : []),
  ]

  if (tabs.length === 0) {
    return <ErrorState title="Tidak punya akses" message="Menu ini tidak tersedia untuk role Anda." />
  }

  const requested = searchParams.get('tab')
  const activeTab: StatusTab =
    requested === 'advertiser' && canAdvertiser
      ? 'advertiser'
      : requested === 'produk' && canProduct
        ? 'produk'
        : tabs[0]!.key

  const description =
    activeTab === 'produk'
      ? 'Status operasional semua produk. Pengiklan di kolom kedua sinkron dengan akses produk di Tim.'
      : 'Status operasional semua pengiklan. Resign menutup akses akun login; data report/order tetap utuh.'

  function selectTab(next: StatusTab): void {
    setSearchParams({ tab: next }, { replace: true })
  }

  return (
    <>
      <PageHeader title="Status & Penugasan" description={description} />

      {tabs.length > 1 ? (
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Status & Penugasan">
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

      {activeTab === 'produk' ? <ProductStatusPage embedded /> : <AdvertiserStatusPage embedded />}
    </>
  )
}
