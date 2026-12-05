import type { Route } from './router'
import { listConnections, saveConnection, connectionWebhookUrl, testConnection, deleteConnection } from './integrations/handlers'
import { changePassword, login, logout, refresh } from './auth/handlers'
import { createConfig, deactivateConfig, getPlatformFee, savePlatformFee, updateConfig } from './config/handlers'
import {
  deleteSeminarTicket,
  deleteWebinar,
  listSeminarTickets,
  listWebinars,
  saveSeminarTicket,
  saveWebinar,
} from './webinar/handlers'
import { createUser, deleteUser, listUsers, updateUser } from './internal-users/handlers'
import { createRole, deleteRole, getRole, listPermissions, listRoles, updateRolePermissions } from './roles/handlers'
import { accessOrder, checkinByQr, checkinInfoPage } from './participant/handlers'
import { getProfile, updateProfile } from './profile/handlers'
import { scannerManualCheckin, scannerSearch } from './scanner/handlers'
import { deleteOts, listOts, listOtsEvents, otsDuplicates, otsFinanceReport, saveOts } from './ots/handlers'
import { cancelRefund, refundOrder, rescheduleOrder } from './orders/handlers'
import { getFollowUpContext, getFollowUpSummaries, getFollowUpTemplates, markFollowUp, saveFollowUpTemplates } from './follow-up/handlers'
import {
  activateAdSpendCard,
  createAdSpend,
  createAdSpendCard,
  createAdSpendEntry,
  deleteAdSpend,
  deleteAdSpendCard,
  deleteAdSpendEntry,
  finishAdSpendCard,
  updateAdSpend,
  updateAdSpendCard,
  updateAdSpendEntry,
} from './ad-spend/handlers'
import { listChatMessages, listChatRecipients, listChatThreads, sendChatMessage } from './chat/handlers'
import { createEventCalendar, deleteEventCalendar, listEventCalendar, updateEventCalendar } from './event-calendar/handlers'
import { createAdCalendar, deleteAdCalendar, listAdCalendar, updateAdCalendar } from './ad-calendar/handlers'
import { cancelAiDraft, confirmAiDraft, fonnteWebhook, getAiSettings, listAiDrafts, listAiRuns, saveAiSettings, testAiSettings } from './ai/handlers'
import { getPerformanceKpi, savePerformanceKpi } from './performance/handlers'
import { orderOnlineWebhook } from './webhooks/handlers'
import { batchRemapOrders, deleteAlias, deleteUnmappedOrders, listAliases, listUnmappedOrders, saveAlias, syncUnmappedOrders } from './aliases/handlers'
import { getDataSummary, purgeExpiredUnmapped, resetData } from './developer/handlers'
import { markPresensiPresent, resetPresensi } from './presensi/handlers'
import {
  deleteWaBotProductGroup,
  deleteWaBotSchedule,
  deleteWaBotTemplate,
  runWaReminders,
  saveWaBotProductGroup,
  saveWaBotSchedule,
  saveWaBotSettings,
  saveWaBotTemplate,
  verifyWaBotSettings,
  waBotLogs,
  waBotOverview,
  waBotResend,
  waBotTestPreview,
  waBotTestSend,
} from './wa-bot/handlers'

/**
 * Tabel rute backend (03 §4–§7, §13, §14).
 *
 * Sengaja satu daftar datar supaya mudah dibandingkan baris per baris dengan
 * `docs/03-WORKER-API-CONTRACT.md`.
 *
 * Rute baca data besar (Order, Presensi, Dashboard, Report Tax) TIDAK ada di
 * sini: browser membacanya langsung dari Supabase lewat RLS memakai access JWT
 * (02 §14, K11). Yang lewat backend hanyalah yang perlu service key atau
 * keputusan server.
 *
 * `sameOrigin` hanya dipasang pada endpoint yang memakai cookie untuk mengubah
 * state (04 §8). Login tidak: ia belum terautentikasi cookie, dan mewajibkan
 * header Origin akan mematikan login dari klien non-browser tanpa menambah
 * pertahanan yang nyata.
 *
 * Webhook dan halaman peserta juga tidak: keduanya tidak memakai cookie sama
 * sekali — webhook berotorisasi secret pada path (01 §20), dan rute peserta
 * berotorisasi Order ID (04 §12).
 */
export const ROUTES: Route[] = [
  { method: 'GET', path: '/api/integrations/orderonline', handler: listConnections, auth: 'access' },
  { method: 'POST', path: '/api/integrations/orderonline', handler: saveConnection, auth: 'access' },
  { method: 'PATCH', path: '/api/integrations/orderonline/:id', handler: saveConnection, auth: 'access' },
  { method: 'DELETE', path: '/api/integrations/orderonline/:id', handler: deleteConnection, auth: 'access' },
  { method: 'GET', path: '/api/integrations/orderonline/:id/webhook', handler: connectionWebhookUrl, auth: 'access' },
  { method: 'POST', path: '/api/integrations/orderonline/:id/test', handler: testConnection, auth: 'access' },
  { method: 'POST', path: '/api/webhooks/orderonline/:connectionId/:webhookSecret', handler: orderOnlineWebhook, auth: 'none' },
  // Ingestion.
  {
    method: 'POST',
    path: '/api/webhooks/orderonline/:webhookSecret',
    handler: orderOnlineWebhook,
    auth: 'none',
  },

  // Auth.
  { method: 'POST', path: '/api/auth/login', handler: login, auth: 'none' },
  { method: 'POST', path: '/api/auth/refresh', handler: refresh, auth: 'none', sameOrigin: true },
  { method: 'POST', path: '/api/auth/logout', handler: logout, auth: 'none', sameOrigin: true },
  { method: 'POST', path: '/api/auth/change-password', handler: changePassword, auth: 'access' },

  // Profil & provisioning.
  { method: 'GET', path: '/api/profile', handler: getProfile, auth: 'access' },
  { method: 'PATCH', path: '/api/profile', handler: updateProfile, auth: 'access' },
  { method: 'POST', path: '/api/internal/users', handler: createUser, auth: 'access' },
  { method: 'GET', path: '/api/internal/users', handler: listUsers, auth: 'access' },
  { method: 'PATCH', path: '/api/internal/users/:id', handler: updateUser, auth: 'access' },
  { method: 'DELETE', path: '/api/internal/users/:id', handler: deleteUser, auth: 'access' },

  // Role & Permission Management (Fitur 2.0).
  { method: 'GET', path: '/api/roles', handler: listRoles, auth: 'access' },
  { method: 'POST', path: '/api/roles', handler: createRole, auth: 'access' },
  { method: 'GET', path: '/api/roles/:id', handler: getRole, auth: 'access' },
  { method: 'PUT', path: '/api/roles/:id/permissions', handler: updateRolePermissions, auth: 'access' },
  { method: 'DELETE', path: '/api/roles/:id', handler: deleteRole, auth: 'access' },
  { method: 'GET', path: '/api/permissions', handler: listPermissions, auth: 'access' },

  // Webinar Zoom & Seminar Ticket / Barcode.
  { method: 'GET', path: '/api/webinar-destinations', handler: listWebinars, auth: 'access' },
  { method: 'POST', path: '/api/webinar-destinations', handler: saveWebinar, auth: 'access' },
  { method: 'DELETE', path: '/api/webinar-destinations', handler: deleteWebinar, auth: 'access' },
  { method: 'GET', path: '/api/seminar-tickets', handler: listSeminarTickets, auth: 'access' },
  { method: 'POST', path: '/api/seminar-tickets', handler: saveSeminarTicket, auth: 'access' },
  { method: 'DELETE', path: '/api/seminar-tickets', handler: deleteSeminarTicket, auth: 'access' },

  // Peserta (publik: Order ID adalah identitas akses — 04 §12).
  { method: 'GET', path: '/access/:kodeToko/:orderId', handler: accessOrder, auth: 'none' },
  { method: 'GET', path: '/access/:orderId', handler: accessOrder, auth: 'none' },
  // GET check-in sengaja tidak mengubah apa pun; mutasi hanya lewat POST (03 §9).
  { method: 'GET', path: '/checkin/:orderId', handler: checkinInfoPage, auth: 'none' },

  // Alias Produk & Order Unmapped (Masa Transisi).
  { method: 'GET', path: '/api/product-aliases', handler: listAliases, auth: 'access' },
  { method: 'POST', path: '/api/product-aliases', handler: saveAlias, auth: 'access' },
  { method: 'DELETE', path: '/api/product-aliases/:id', handler: deleteAlias, auth: 'access' },
  { method: 'GET', path: '/api/orders/unmapped', handler: listUnmappedOrders, auth: 'access' },
  { method: 'POST', path: '/api/orders/batch-remap', handler: batchRemapOrders, auth: 'access' },
  { method: 'POST', path: '/api/orders/unmapped/sync', handler: syncUnmappedOrders, auth: 'access' },
  { method: 'POST', path: '/api/orders/unmapped/delete', handler: deleteUnmappedOrders, auth: 'access' },

  // Scanner (operator terautentikasi).
  { method: 'POST', path: '/checkin/:orderId', handler: checkinByQr, auth: 'access' },
  { method: 'GET', path: '/api/scanner/search', handler: scannerSearch, auth: 'access' },
  { method: 'POST', path: '/api/scanner/manual-checkin', handler: scannerManualCheckin, auth: 'access' },
  // A62: koreksi presensi dari halaman Presensi (tanpa scan / kembalikan ke Belum Hadir).
  { method: 'POST', path: '/api/presensi/:orderId/mark-present', handler: markPresensiPresent, auth: 'access' },
  { method: 'POST', path: '/api/presensi/:orderId/reset', handler: resetPresensi, auth: 'access' },
  // A58: siklus hidup order (reschedule/refund) — keputusan server, bukan UI.
  { method: 'POST', path: '/api/orders/:orderId/reschedule', handler: rescheduleOrder, auth: 'access' },
  { method: 'POST', path: '/api/orders/:orderId/refund/cancel', handler: cancelRefund, auth: 'access' },
  { method: 'POST', path: '/api/orders/:orderId/refund', handler: refundOrder, auth: 'access' },
  // A76: Follow Up Manual via WhatsApp.
  { method: 'GET', path: '/api/orders/:orderId/follow-up', handler: getFollowUpContext, auth: 'access' },
  { method: 'GET', path: '/api/orders/follow-up-summary', handler: getFollowUpSummaries, auth: 'access' },
  { method: 'POST', path: '/api/orders/:orderId/follow-up', handler: markFollowUp, auth: 'access' },
  { method: 'GET', path: '/api/follow-up-templates', handler: getFollowUpTemplates, auth: 'access' },
  { method: 'PUT', path: '/api/follow-up-templates', handler: saveFollowUpTemplates, auth: 'access' },
  // A29: pendaftaran peserta OTS (bayar di lokasi).
  { method: 'GET', path: '/api/ots/duplicates', handler: otsDuplicates, auth: 'access' },
  { method: 'GET', path: '/api/ots/events', handler: listOtsEvents, auth: 'access' },
  { method: 'GET', path: '/api/ots/report', handler: otsFinanceReport, auth: 'access' },
  { method: 'GET', path: '/api/ots', handler: listOts, auth: 'access' },
  { method: 'POST', path: '/api/ots', handler: saveOts, auth: 'access' },
  { method: 'DELETE', path: '/api/ots/:orderId', handler: deleteOts, auth: 'access' },
  // A79: Chat internal menggantikan Advertiser Notes (baca/tulis lewat RPC service_role).
  { method: 'GET', path: '/api/chat/recipients', handler: listChatRecipients, auth: 'access' },
  { method: 'GET', path: '/api/chat/threads', handler: listChatThreads, auth: 'access' },
  { method: 'GET', path: '/api/chat/threads/:id/messages', handler: listChatMessages, auth: 'access' },
  { method: 'POST', path: '/api/chat/messages', handler: sendChatMessage, auth: 'access' },
  // A79: Kalender Event (Seminar / Webinar / Workshop).
  { method: 'GET', path: '/api/event-calendar', handler: listEventCalendar, auth: 'access' },
  { method: 'POST', path: '/api/event-calendar', handler: createEventCalendar, auth: 'access' },
  { method: 'PATCH', path: '/api/event-calendar/:id', handler: updateEventCalendar, auth: 'access' },
  { method: 'DELETE', path: '/api/event-calendar/:id', handler: deleteEventCalendar, auth: 'access' },
  // A80: Kalender Iklan — deadline tayang per batch pengiklan.
  { method: 'GET', path: '/api/ad-calendar', handler: listAdCalendar, auth: 'access' },
  { method: 'POST', path: '/api/ad-calendar', handler: createAdCalendar, auth: 'access' },
  { method: 'PATCH', path: '/api/ad-calendar/:id', handler: updateAdCalendar, auth: 'access' },
  { method: 'DELETE', path: '/api/ad-calendar/:id', handler: deleteAdCalendar, auth: 'access' },
  // A37: Report Spend Iklan (tulis; laporan dibaca lewat RPC ad_spend_report).
  { method: 'POST', path: '/api/ad-spend-reports', handler: createAdSpend, auth: 'access' },
  { method: 'PATCH', path: '/api/ad-spend-reports/:id', handler: updateAdSpend, auth: 'access' },
  { method: 'DELETE', path: '/api/ad-spend-reports/:id', handler: deleteAdSpend, auth: 'access' },
  // A87: Card Report Iklan — satu card berisi banyak baris budget dengan PPN masing-masing.
  { method: 'POST', path: '/api/ad-spend-cards', handler: createAdSpendCard, auth: 'access' },
  { method: 'PATCH', path: '/api/ad-spend-cards/:id', handler: updateAdSpendCard, auth: 'access' },
  { method: 'DELETE', path: '/api/ad-spend-cards/:id', handler: deleteAdSpendCard, auth: 'access' },
  { method: 'POST', path: '/api/ad-spend-cards/:id/reports', handler: createAdSpendEntry, auth: 'access' },
  { method: 'PATCH', path: '/api/ad-spend-cards/:id/reports/:entryId', handler: updateAdSpendEntry, auth: 'access' },
  { method: 'DELETE', path: '/api/ad-spend-cards/:id/reports/:entryId', handler: deleteAdSpendEntry, auth: 'access' },
  { method: 'POST', path: '/api/ad-spend-cards/:id/finish', handler: finishAdSpendCard, auth: 'access' },
  { method: 'POST', path: '/api/ad-spend-cards/:id/activate', handler: activateAdSpendCard, auth: 'access' },

  // Fitur 3.0: WA Admin Bot (seluruh data lewat backend; token tidak pernah dikirim).
  { method: 'GET', path: '/api/wa-bot', handler: waBotOverview, auth: 'access' },
  { method: 'PUT', path: '/api/wa-bot/settings', handler: saveWaBotSettings, auth: 'access' },
  { method: 'POST', path: '/api/wa-bot/settings/verify', handler: verifyWaBotSettings, auth: 'access' },
  { method: 'POST', path: '/api/wa-bot/product-groups', handler: saveWaBotProductGroup, auth: 'access' },
  { method: 'PATCH', path: '/api/wa-bot/product-groups/:id', handler: saveWaBotProductGroup, auth: 'access' },
  { method: 'DELETE', path: '/api/wa-bot/product-groups/:id', handler: deleteWaBotProductGroup, auth: 'access' },
  { method: 'POST', path: '/api/wa-bot/templates', handler: saveWaBotTemplate, auth: 'access' },
  { method: 'PATCH', path: '/api/wa-bot/templates/:id', handler: saveWaBotTemplate, auth: 'access' },
  { method: 'DELETE', path: '/api/wa-bot/templates/:id', handler: deleteWaBotTemplate, auth: 'access' },
  { method: 'POST', path: '/api/wa-bot/schedules', handler: saveWaBotSchedule, auth: 'access' },
  { method: 'PATCH', path: '/api/wa-bot/schedules/:id', handler: saveWaBotSchedule, auth: 'access' },
  { method: 'DELETE', path: '/api/wa-bot/schedules/:id', handler: deleteWaBotSchedule, auth: 'access' },
  { method: 'GET', path: '/api/wa-bot/logs', handler: waBotLogs, auth: 'access' },
  { method: 'POST', path: '/api/wa-bot/logs/:id/resend', handler: waBotResend, auth: 'access' },
  { method: 'POST', path: '/api/wa-bot/test-preview', handler: waBotTestPreview, auth: 'access' },
  { method: 'POST', path: '/api/wa-bot/test-send', handler: waBotTestSend, auth: 'access' },
  // Dipanggil cron Worker; autentikasi memakai X-WA-Cron-Secret, bukan JWT.
  { method: 'POST', path: '/api/internal/wa-reminders/run', handler: runWaReminders, auth: 'none' },

  // A82: Citta - DVFLOW AI (pengaturan + audit). Webhook Fonnte tanpa JWT.
  { method: 'GET', path: '/api/ai/settings', handler: getAiSettings, auth: 'access' },
  { method: 'PUT', path: '/api/ai/settings', handler: saveAiSettings, auth: 'access' },
  { method: 'POST', path: '/api/ai/settings/test', handler: testAiSettings, auth: 'access' },
  { method: 'GET', path: '/api/ai/drafts', handler: listAiDrafts, auth: 'access' },
  { method: 'POST', path: '/api/ai/drafts/:id/cancel', handler: cancelAiDraft, auth: 'access' },
  { method: 'POST', path: '/api/ai/drafts/:id/confirm', handler: confirmAiDraft, auth: 'access' },
  { method: 'GET', path: '/api/ai/runs', handler: listAiRuns, auth: 'access' },
  { method: 'POST', path: '/api/webhooks/fonnte/:webhookSecret', handler: fonnteWebhook, auth: 'none' },

  // A83: KPI tiket global per bulan untuk halaman Performa.
  { method: 'GET', path: '/api/performance/kpi', handler: getPerformanceKpi, auth: 'access' },
  { method: 'PUT', path: '/api/performance/kpi', handler: savePerformanceKpi, auth: 'access' },

  // Konfigurasi (tulis saja; baca langsung lewat RLS).
  // Rute statis sebelum :resource (A15).
  { method: 'GET', path: '/api/config/platform-fee', handler: getPlatformFee, auth: 'access' },
  { method: 'PUT', path: '/api/config/platform-fee', handler: savePlatformFee, auth: 'access' },
  { method: 'POST', path: '/api/config/:resource', handler: createConfig, auth: 'access' },
  { method: 'PATCH', path: '/api/config/:resource/:id', handler: updateConfig, auth: 'access' },
  { method: 'DELETE', path: '/api/config/:resource/:id', handler: deactivateConfig, auth: 'access' },

  // Developer Tools (Khusus Developer).
  { method: 'GET', path: '/api/developer/data-summary', handler: getDataSummary, auth: 'access' },
  { method: 'POST', path: '/api/developer/reset-data', handler: resetData, auth: 'access' },
  { method: 'POST', path: '/api/developer/purge-unmapped', handler: purgeExpiredUnmapped, auth: 'access' },
]
