import type { ScalevSourceOrigin, ScalevTopology } from '@dvflow/shared'

export type ScalevCatalogRow = {
  id: string
  scalev_connection_id: string
  event_calendar_id: string | null
  product_code: string
  product_name: string
  advertiser_code: string
  advertiser_name: string
  event_type_code: string
  batch: string
  session_code: string
  city: string
  variant_code: string
  scalev_product_id: string | null
  scalev_product_name: string
  scalev_variant_id: string | null
  variant_unique_id: string
  price: number
  scalev_page_id: string | null
  co_page_url: string | null
  source_origin: ScalevSourceOrigin
  active: boolean
  last_synced_at: string | null
  connection_name: string
  connection_slug: string
  store_id: string | null
  storefront_key: string | null
  event_date: string | null
  start_time: string | null
  location: string | null
  publish_status: string | null
  limited_label: string | null
}

export type ScalevConnectionOption = {
  id: string
  name: string
  slug: string
  active: boolean
  store_id: string | null
  has_api_key: boolean
  has_storefront_key: boolean
  co_base_domain: string | null
  last_synced_at: string | null
}

export type ScalevCalendarOption = {
  id: string
  product_code: string
  category: 'Seminar' | 'Webinar' | 'Workshop'
  event_date: string
  start_time: string
  location: string
  city: string | null
  batch: string | null
  session_code: string | null
  event_type_code: string | null
  price: number | null
  publish_status: string
}

export type ScalevPendingJob = {
  id: string
  batch_id: string
  topology: ScalevTopology
  status: string
  attempts: number
  max_attempts: number
  last_error: string | null
  product_code: string
  scalev_product_name: string
  variant_count: number
  created_at: string
}

export type ScalevCatalogResponse = {
  rows: ScalevCatalogRow[]
  total: number
  page: number
  page_size: number
  is_advertiser_scoped: boolean
  scoped_advertiser_code: string | null
  pending_jobs: ScalevPendingJob[]
  options: {
    connections: ScalevConnectionOption[]
    products: Array<{ code: string; name: string }>
    advertisers: Array<{ code: string; name: string }>
    sessions: Array<{ code: string; name: string }>
    event_types: Array<{ code: string; name: string }>
    batches: string[]
    cities: string[]
    calendar_events: ScalevCalendarOption[]
  }
}

export type ScalevSyncResult = {
  connection_id: string
  connection_name: string
  synced_at: string
  scanned_products: number
  scanned_variants: number
  synced: number
  created: number
  updated: number
  skipped_scope: number
  linked_calendar: number
  unmatched: number
  unmatched_samples: Array<{ product: string; variant: string; reason: string }>
}

export const SOURCE_ORIGIN_LABELS: Record<ScalevSourceOrigin, string> = {
  dvflow_multi_variant: 'Multi-Varian (DVFlow)',
  dvflow_single_variant: 'Mandiri 1 Varian',
  scalev_manual_sync: 'Sinkron Scalev',
}
