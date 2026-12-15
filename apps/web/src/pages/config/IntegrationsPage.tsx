import { useCallback, useState } from 'react'
import { hasPermission } from '../../lib/roles'
import { useSession } from '../../lib/useSession'
import { PageHeader } from '../../layout/PageHeader'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { ErrorState } from '../../ui/Feedback'
import { FonnteDevicesTab } from './FonnteDevicesTab'
import { OrderOnlineConnectionsTab } from './OrderOnlineConnectionsTab'
import { ScalevConnectionsTab } from './ScalevConnectionsTab'

type IntegrationTab = 'orderonline' | 'scalev' | 'fonnte'

function readInitialTab(): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get('tab')
}

/**
 * Pusat `Integrasi & API` (`/integrasi`):
 *   - Tab OrderOnline (`config.integrasi`)
 *   - Tab Scalev (`config.integrasi`)
 *   - Tab WhatsApp / Fonnte (`config.integrasi` ATAU `config.wa_bot`)
 *
 * Seluruh urusan teknis (API key, Device Token, Webhook URL, Signing Secret, &
 * Panduan Setup dalam Drawer) dipusatkan di sini agar sidebar dan halaman
 * operasional tetap bersih.
 */
export function IntegrationsPage() {
  const { profile } = useSession()
  const canIntegrasi = hasPermission(profile, 'config.integrasi')
  const canFonnte = canIntegrasi || hasPermission(profile, 'config.wa_bot')

  const tabs: Array<{ key: IntegrationTab; label: string }> = [
    ...(canIntegrasi ? [{ key: 'orderonline' as const, label: 'OrderOnline' }] : []),
    ...(canIntegrasi ? [{ key: 'scalev' as const, label: 'Scalev' }] : []),
    ...(canFonnte ? [{ key: 'fonnte' as const, label: 'WhatsApp (Fonnte)' }] : []),
  ]

  const [selectedTab, setSelectedTab] = useState<IntegrationTab | null>(() => {
    const requested = readInitialTab()
    if (requested === 'orderonline' || requested === 'scalev' || requested === 'fonnte') return requested
    return null
  })

  const [ooSummary, setOoSummary] = useState<{ active: number; total: number } | null>(null)
  const [scalevSummary, setScalevSummary] = useState<{ active: number; total: number } | null>(null)
  const [fonnteSummary, setFonnteSummary] = useState<{
    botCount: number
    csCount: number
    disconnectedCount: number
  } | null>(null)

  const handleOoSummary = useCallback((active: number, total: number) => setOoSummary({ active, total }), [])
  const handleScalevSummary = useCallback((active: number, total: number) => setScalevSummary({ active, total }), [])
  const handleFonnteSummary = useCallback(
    (summary: { botCount: number; csCount: number; disconnectedCount: number }) => setFonnteSummary(summary),
    [],
  )

  if (tabs.length === 0) {
    return <ErrorState title="Tidak punya akses" message="Menu ini tidak tersedia untuk role Anda." />
  }

  const activeTab: IntegrationTab =
    selectedTab !== null && tabs.some((t) => t.key === selectedTab) ? selectedTab : tabs[0]!.key

  function selectTab(next: IntegrationTab) {
    setSelectedTab(next)
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', next)
      window.history.replaceState(null, '', url.toString())
    }
  }

  return (
    <>
      <PageHeader
        title="Integrasi & API"
        description="Pusat koneksi teknis OrderOnline, Scalev, dan WhatsApp Gateway (Fonnte)."
      />

      {tabs.length > 1 ? (
        <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Pusat Integrasi & API">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.key
            return (
              <Button
                key={tab.key}
                role="tab"
                aria-selected={isActive}
                variant={isActive ? 'primary' : 'secondary'}
                onClick={() => selectTab(tab.key)}
              >
                <span>{tab.label}</span>
                {tab.key === 'orderonline' && ooSummary ? (
                  <Badge tone={ooSummary.active > 0 ? 'success' : 'neutral'} className="ml-1.5">
                    {ooSummary.active} Aktif
                  </Badge>
                ) : null}
                {tab.key === 'scalev' && scalevSummary ? (
                  <Badge tone={scalevSummary.active > 0 ? 'success' : 'neutral'} className="ml-1.5">
                    {scalevSummary.active > 0 ? `${scalevSummary.active} Aktif` : 'Belum Terhubung'}
                  </Badge>
                ) : null}
                {tab.key === 'fonnte' && fonnteSummary ? (
                  <Badge tone={fonnteSummary.disconnectedCount > 0 ? 'danger' : 'success'} className="ml-1.5">
                    {fonnteSummary.disconnectedCount > 0
                      ? `${fonnteSummary.disconnectedCount} Putus`
                      : `${fonnteSummary.botCount} Bot · ${fonnteSummary.csCount} CS`}
                  </Badge>
                ) : null}
              </Button>
            )
          })}
        </div>
      ) : null}

      {activeTab === 'orderonline' ? (
        <OrderOnlineConnectionsTab onSummaryChange={handleOoSummary} />
      ) : activeTab === 'scalev' ? (
        <ScalevConnectionsTab onSummaryChange={handleScalevSummary} />
      ) : (
        <FonnteDevicesTab onSummaryChange={handleFonnteSummary} />
      )}
    </>
  )
}
