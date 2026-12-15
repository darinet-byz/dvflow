import type {
  CustomerWaAttendanceFilter,
  CustomerWaJobStatus,
  CustomerWaProvider,
  CustomerWaTriggerType,
} from '@dvflow/shared'
import { authorizedRequest } from './session'

export type CustomerWaAssignedDevice = {
  id: string
  name: string
  phone_number: string | null
  is_active: boolean
  last_status: string
  has_token: boolean
}

export type CustomerWaRuleRow = {
  id: string
  product_id: string
  event_type_code: string
  name: string
  is_active: boolean
  priority: number
  trigger_type: CustomerWaTriggerType
  offset_minutes: number
  offset_days: number
  send_time_wib: string | null
  respect_quiet_hours: boolean
  allowed_providers: CustomerWaProvider[]
  attendance_filter: CustomerWaAttendanceFilter
  message_template: string
  media_url: string | null
  created_at: string
  updated_at: string
}

export type CustomerWaRulesResponse = {
  product: { id: string; code: string; name: string }
  event_types: Array<{ id: string; code: string; name: string; kind: string; active: boolean }>
  assigned_device: CustomerWaAssignedDevice | null
  rules: CustomerWaRuleRow[]
}

export type CustomerWaJobRow = {
  id: string
  order_id: string
  rule_id: string | null
  rule_name: string | null
  product_id: string
  product_code?: string | null
  product_name?: string | null
  trigger_type: string
  target_phone: string
  fonnte_device_id: string | null
  device_name: string | null
  device_phone: string | null
  scheduled_at: string
  status: CustomerWaJobStatus
  cancel_reason: string | null
  fonnte_message_id: string | null
  attempts: number
  max_attempts: number
  last_error: string | null
  rendered_preview: string | null
  sent_at: string | null
  delivered_at: string | null
  read_at: string | null
  created_at: string
}

export type CustomerWaRuleInput = {
  product_code?: string
  event_type_code: string
  name: string
  is_active: boolean
  priority: number
  trigger_type: CustomerWaTriggerType
  offset_minutes: number
  offset_days: number
  send_time_wib: string | null
  respect_quiet_hours: boolean
  allowed_providers: CustomerWaProvider[]
  attendance_filter: CustomerWaAttendanceFilter
  message_template: string
  media_url: string | null
}

export function fetchCustomerWaRules(
  productCode: string,
  eventTypeCode?: string,
): Promise<CustomerWaRulesResponse> {
  const params = new URLSearchParams({ product: productCode })
  if (eventTypeCode) params.set('event_type', eventTypeCode)
  return authorizedRequest<CustomerWaRulesResponse>(`/api/customer-wa/rules?${params.toString()}`)
}

export function createCustomerWaRule(input: CustomerWaRuleInput): Promise<{ rule: CustomerWaRuleRow }> {
  return authorizedRequest<{ rule: CustomerWaRuleRow }>('/api/customer-wa/rules', {
    method: 'POST',
    body: input,
  })
}

export function updateCustomerWaRule(
  id: string,
  patch: Partial<CustomerWaRuleInput>,
): Promise<{ rule: CustomerWaRuleRow }> {
  return authorizedRequest<{ rule: CustomerWaRuleRow }>(`/api/customer-wa/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  })
}

export function deleteCustomerWaRule(id: string): Promise<{ deleted: string }> {
  return authorizedRequest<{ deleted: string }>(`/api/customer-wa/rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function testSendCustomerWaRule(
  id: string,
  targetPhone: string,
): Promise<{
  sent: boolean
  message_id: string | null
  error: string | null
  preview: string
  device_name: string
  device_phone: string | null
}> {
  return authorizedRequest(`/api/customer-wa/rules/${encodeURIComponent(id)}/test-send`, {
    method: 'POST',
    body: { target_phone: targetPhone },
  })
}

export function fetchCustomerWaJobs(params: {
  product?: string
  status?: string
  orderId?: string
  page?: number
  pageSize?: 50 | 100
}): Promise<{ items: CustomerWaJobRow[]; total: number; page: number; page_size: number }> {
  const qs = new URLSearchParams()
  if (params.product) qs.set('product', params.product)
  if (params.status) qs.set('status', params.status)
  if (params.orderId) qs.set('order_id', params.orderId)
  if (params.page) qs.set('page', String(params.page))
  if (params.pageSize) qs.set('page_size', String(params.pageSize))
  return authorizedRequest(`/api/customer-wa/jobs?${qs.toString()}`)
}

export function cancelCustomerWaJob(id: string): Promise<{ id: string; status: string }> {
  return authorizedRequest(`/api/customer-wa/jobs/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: {},
  })
}

export function retryCustomerWaJob(id: string): Promise<{ id: string; status: string }> {
  return authorizedRequest(`/api/customer-wa/jobs/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
    body: {},
  })
}

export function fetchOrderCustomerWaHistory(
  orderId: string,
): Promise<{ items: CustomerWaJobRow[] }> {
  return authorizedRequest(`/api/customer-wa/orders/${encodeURIComponent(orderId)}/history`)
}
