import { isMasterAdminRole, type AppRole } from '@dvflow/shared'

/**
 * Cadangan label role. Sumber utama adalah nama di Konfigurasi Role (`app_roles.name`):
 * Add Team memakai `/api/roles`, sidebar memakai `profile.role_name`.
 */
export const ROLE_LABELS: Record<string, string> = {
  developer: 'Developer',
  owner: 'Owner',
  manajer: 'Manajer',
  admin: 'Admin',
  pimpro: 'Pimpro',
  advertiser: 'Advertiser',
  member: 'Member',
}

export const PATH_PERMISSION_MAP: Record<string, string> = {
  '/scan-qr': 'operasional.scan_qr',
  '/': 'operasional.dashboard',
  '/order': 'operasional.order',
  '/order-refund': 'operasional.order_refund',
  '/order-unmapped': 'operasional.order_unmapped',
  '/presensi': 'operasional.presensi',
  '/kalender': 'operasional.event_calendar',
  '/generator': 'operasional.generator',
  '/produk-scalev': 'operasional.generator',
  '/report-spend': 'operasional.report_spend',
  '/performa': 'operasional.analytics',
  // A59: URL lama diarahkan ke Dashboard; aksesnya mengikuti izin Dashboard.
  '/resume-batch': 'operasional.dashboard',
  '/status-produk': 'operasional.product_status',
  '/status-advertiser': 'operasional.advertiser_status',
  '/konfigurasi-produk': 'config.produk',
  '/template-follow-up': 'operasional.order',
  '/konfigurasi-tax': 'config.tax',
  '/report-tax': 'config.report_tax',
  '/konfigurasi-zoom': 'config.zoom',
  '/konfigurasi-tiket': 'config.tiket',
  '/integrasi': 'config.integrasi',
  '/wa-bot': 'config.wa_bot',
  '/konfigurasi-role': 'config.roles',
  '/add-team': 'team.manage',
  '/profil': 'account.profile',
  '/ots': 'action.ots',
  '/cari-peserta': 'action.manual_checkin',
}

export type ProfileOrRole = AppRole | { role: AppRole; permissions?: string[]; has_all_product_access?: boolean } | null | undefined

export function hasAllProductAccess(profile: { role: AppRole; has_all_product_access?: boolean } | null | undefined): boolean {
  return !!profile && (isMasterAdminRole(profile.role) || profile.has_all_product_access === true)
}

export function canAccessPath(user: ProfileOrRole, path: string): boolean {
  if (!user) return false
  const role = typeof user === 'string' ? user : user.role
  const permissions = typeof user === 'object' && user.permissions ? user.permissions : null

  // Fitur Reset Data terkunci mutlak HANYA untuk role developer
  if (path === '/reset-data') {
    return role === 'developer'
  }

  // Master Admin tier always has full access
  if (isMasterAdminRole(role)) return true

  if (path === '/logout') return true
  if (path === '/konfigurasi-role') return false
  if (path === '/order-unmapped' && (typeof user === 'string' || !hasAllProductAccess(user))) return false
  if (path === '/konfigurasi-produk') return !!permissions?.some((p) => p === 'config.produk' || p === 'config.alias_produk')
  if (path === '/add-team') return !!permissions?.includes('team.manage') || (!!permissions?.includes('config.produk') && typeof user === 'object' && hasAllProductAccess(user))
  if (path === '/status') return !!permissions?.some((p) => p === 'operasional.product_status' || p === 'operasional.advertiser_status')
  if (path === '/akses-peserta') return !!permissions?.some((p) => p === 'config.zoom' || p === 'config.tiket')
  if (path === '/integrasi') return !!permissions?.some((p) => p === 'config.integrasi' || p === 'config.wa_bot')
  if (path === '/produk-scalev') return !!permissions?.some((p) => p === 'operasional.generator' || p === 'config.integrasi' || p === 'operasional.event_calendar')
  const required = PATH_PERMISSION_MAP[path]
  return !!required && !!permissions?.includes(required)
}

export function hasPermission(user: ProfileOrRole, permission: string): boolean {
  if (!user) return false
  const role = typeof user === 'string' ? user : user.role
  if (isMasterAdminRole(role)) return true
  if (permission === 'config.roles') return false
  return typeof user === 'object' && !!user.permissions?.includes(permission)
}
