'use client'

import TableEmptyState from '@/components/ui/TableEmptyState'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { unmaskId, useTidyIdParam } from '@/lib/masked-id'
import { Siren, ChevronRight } from 'lucide-react'

import {
  fetchDriverReportsPage,
  fetchDriverReport,
  setDriverReportStatus,
  classifyDriverReport,
  confirmVendorFix,
} from '@/lib/services/admin/driver-reports.service'
import { canViewModule } from '@/lib/permissions'
import { PALETTE } from '@/lib/palette'
import {
  incidentLabel,
  isUrgentReport,
  reportDriverName,
  INCIDENT_LABELS,
  REPORT_STATUS_LABELS,
  VEHICLE_INCIDENTS,
  isVehicleIncident,
  type DriverReport,
  type IncidentType,
  type ReportStatus,
} from '@/app/types/driver-report.types'
import { DriverReportDetailPanel, ReportStatusBadge, UrgentBadge } from '@/components/reports/DriverReportDetailModal'
import ClassifyReportModal from '@/components/reports/ClassifyReportModal'
import ReusableModal, { RemarksModal } from '@/components/layout/ReusableModal'
import { useModuleAccess, writeAccess } from '@/components/layout/ModuleAccess'
import { useRecordLock, useRecordLocks } from '@/lib/hooks/useRecordLock'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import RecordLockBanner, { RecordLockBadge } from '@/components/ui/RecordLockBanner'
import { appToast } from '@/lib/toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { useAuthStore } from '@/lib/store/auth.store'

import Pagination from '@/components/ui/Pagination'
import { useServerTable } from '@/lib/hooks/useServerTable'
import { useDebouncedValue } from '@/lib/hooks/useDebouncedValue'
import FilterBar from '@/components/ui/FilterBar'
import { TableCard } from '@/components/ui/untitled/table-card'
import { TabsMinimal } from '@/components/ui/untitled/tabs'
import { formatDate, formatTime } from '@/app/utils/timeFormat'
import { ORDER_LABELS, isReversed, orderField, orderRules, reverseParam, withoutOrder } from '@/lib/table-order'

/**
 * The Reports module — the staff side of the driver app's Reports tab.
 *
 * Company Administrator and Operations Manager work this queue: a driver's
 * report comes in as New, someone Acknowledges it (the driver is being looked
 * after), and it is Resolved with a note of what was done. Every write takes the
 * report's record lock, so two people cannot answer the same incident at once.
 *
 * The Fleet Manager uses the same page but the server only returns vehicle
 * reports (breakdowns, accidents). An "Unspecified Emergency" quick alert stays
 * off their list until the desk Classifies it — which only the desk can do.
 */

// Live updates come from useLiveTable; this slow poll is only a safety net for
// a dropped realtime connection.
const POLL_MS = 60_000

type StatusFilter = 'open' | 'all' | ReportStatus

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'open',         label: 'Open' },
  { key: 'reported',     label: REPORT_STATUS_LABELS.reported },
  { key: 'acknowledged', label: REPORT_STATUS_LABELS.acknowledged },
  { key: 'resolved',     label: REPORT_STATUS_LABELS.resolved },
  { key: 'all',          label: 'All' },
]

// Opens ?report=<id> (a notification tap) once. Isolated so useSearchParams
// sits under its own Suspense boundary.
function ReportDeepLink({ onFocus }: { onFocus: (id: string) => void }) {
  const searchParams = useSearchParams()
  // A masked code (or an older link's raw id, rewritten to the code).
  const raw     = searchParams.get('report')
  const focusId = unmaskId('report', raw)
  useTidyIdParam('report', 'report', raw)
  const openedRef = useRef<string | null>(null)
  useEffect(() => {
    if (focusId && openedRef.current !== focusId) {
      openedRef.current = focusId
      onFocus(focusId)
    }
  }, [focusId, onFocus])
  return null
}

export default function ReportsView() {
  const [search,       setSearch]       = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [typeFilter,   setTypeFilter]   = useState<'all' | IncidentType | 'unspecified'>('all')
  const debouncedSearch = useDebouncedValue(search.trim())
  // A report opened from a notification may sit on another page.
  const [focused, setFocused] = useState<DriverReport | null>(null)

  const [viewId,      setViewId]      = useState<string | null>(null)
  const [confirmAck,  setConfirmAck]  = useState<DriverReport | null>(null)
  const [resolveOf,   setResolveOf]   = useState<DriverReport | null>(null)
  const [classifyOf,  setClassifyOf]  = useState<DriverReport | null>(null)
  const [classifyAs,  setClassifyAs]  = useState<IncidentType | ''>('')
  const [vendorFixOf, setVendorFixOf] = useState<DriverReport | null>(null)
  const [busy,        setBusy]        = useState(false)

  // Reports tier: Read Only viewers see the buttons, disabled.
  const { canEdit } = useModuleAccess()
  // The fleet manager sees vehicle reports only and never classifies.
  const isFleet     = useAuthStore((s) => s.user?.role) === 'fleet_manager'
  const canClassify = !isFleet
  // "Open in Vehicle Management" from a report whose vehicle isn't cleared yet.
  const user        = useAuthStore((s) => s.user)
  const portal      = usePathname()?.split('/')[1] ?? 'admin'
  const canOpenFleet = canViewModule(user, 'vehicle-management')
  const typeOptions = isFleet ? VEHICLE_INCIDENTS : (Object.keys(INCIDENT_LABELS) as IncidentType[])

  // Server-side pages: the server filters, searches and counts the tabs, and
  // sends only the rows on screen (10 on phones, 20 from tablet up).
  const [reverse, setReverse] = useState(false)
  const table = useServerTable(
    (q) => fetchDriverReportsPage({
      ...q,
      status: statusFilter,
      type:   typeFilter,
      ...(debouncedSearch && { search: debouncedSearch }),
      ...reverseParam(reverse),
    }),
    `${statusFilter}|${typeFilter}|${debouncedSearch}|${reverse}`,
    { errorMessage: 'Could not load reports. Please try again.', cacheKey: 'driver-reports' },
  )
  const { rows: reports, loading, error, page, setPage, pageSize: PAGE_SIZE, total, totalPages } = table
  const load = table.reload

  // A driver in trouble should not wait for someone to press Refresh.
  useLiveTable(['live:driver_reports'], () => {
    void load(true)
    // A report opened from a link may not be on this page; re-read it too.
    if (viewId) void fetchDriverReport(viewId).then((r) => setFocused((cur) => (cur && cur.report_id !== viewId ? cur : r))).catch(() => {})
  })

  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true)
    }, POLL_MS)
    return () => window.clearInterval(t)
  }, [load])

  // A deep-linked report may be older than the loaded list, or the list may
  // still be loading — fetch it on its own and merge it in.
  const focusReport = useCallback((id: string) => {
    setViewId(id)
    void fetchDriverReport(id)
      .then((r) => setFocused(r))
      .catch(() => {
        appToast.error('That report could not be found.', { action: 'report-open', entityId: id })
        setViewId(null)
      })
  }, [])

  const viewReport = useMemo(
    () => reports.find((r) => r.report_id === viewId) ?? (focused?.report_id === viewId ? focused : null),
    [reports, focused, viewId],
  )

  // One responder per incident. Only taken while the report can still change.
  const reportLock = useRecordLock({
    type:    'driver_report',
    id:      canEdit && viewReport && (viewReport.status !== 'resolved' || (canClassify && !viewReport.incident_type))
      ? viewReport.report_id
      : null,
    onStale: () => {
      appToast.info('Someone else just updated this report. Showing the latest.', {
        action: 'report-stale', entityId: viewId ?? undefined,
      })
      if (viewId) focusReport(viewId)
    },
  })
  const reportLocks = useRecordLocks('driver_report', canEdit)

  // Counted by the server over every report, whatever page is showing.
  const counts = table.meta?.counts ?? { all: 0, open: 0, reported: 0, acknowledged: 0, resolved: 0, unclassified: 0 }

  // The count on each status tab.
  const statusCount = (key: StatusFilter) => counts[key]

  // The page, plus the open report when it came from another page.
  async function refreshAll() {
    await load(true)
    if (focused && viewId === focused.report_id) {
      await fetchDriverReport(focused.report_id).then(setFocused).catch(() => {})
    }
  }

  async function applyStatus(r: DriverReport, next: 'acknowledged' | 'resolved', note?: string) {
    setBusy(true)
    try {
      await setDriverReportStatus(r.report_id, next, note)
      appToast.success(
        next === 'acknowledged' ? 'Report acknowledged.' : 'Report resolved.',
        { action: `report-${next}`, entityId: r.report_id },
      )
      setConfirmAck(null)
      setResolveOf(null)
      setClassifyOf(null)
      // Re-read the list rather than patching the row: the PATCH response does
      // not carry the responder names the table shows.
      await refreshAll()
    } catch (e) {
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action: `report-${next}`, entityId: r.report_id })
    } finally {
      setBusy(false)
    }
  }

  async function applyClassification() {
    if (!classifyOf || !classifyAs) return
    const r = classifyOf
    setBusy(true)
    try {
      await classifyDriverReport(r.report_id, classifyAs)
      appToast.success(
        isVehicleIncident(classifyAs)
          ? `Classified as ${INCIDENT_LABELS[classifyAs]}. The Fleet Manager has been notified.`
          : `Classified as ${INCIDENT_LABELS[classifyAs]}.`,
        { action: 'report-classify', entityId: r.report_id },
      )
      setClassifyOf(null)
      await refreshAll()
    } catch (e) {
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action: 'report-classify', entityId: r.report_id })
    } finally {
      setBusy(false)
    }
  }

  async function applyVendorFix(note: string) {
    if (!vendorFixOf) return
    const r = vendorFixOf
    setBusy(true)
    try {
      const saved = await confirmVendorFix(r.report_id, note)
      const also  = saved.also_confirmed ?? 0
      appToast.success(also > 0
        ? `Vendor confirmation recorded on this report and ${also} other open report${also === 1 ? '' : 's'} about ${r.vendor_vehicle_plate ?? 'the same vehicle'}. They can now be resolved.`
        : 'Vendor confirmation recorded. The report can now be resolved.', { action: 'report-vendor-fix', entityId: r.report_id })
      setVendorFixOf(null)
      await refreshAll()
    } catch (e) {
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action: 'report-vendor-fix', entityId: r.report_id })
    } finally {
      setBusy(false)
    }
  }

  function openClassify(r: DriverReport) {
    setClassifyAs('')
    setClassifyOf(r)
  }

  // A breakdown/accident that stopped the trip: Resolve waits for the vehicle (fixes 3A, 3F).
  const clearance = viewReport && viewReport.status !== 'resolved' ? viewReport.vehicle_clearance ?? null : null
  const resolveBlocked = !!clearance?.blocked
  const clearanceNotice = clearance?.blocked ? (
    <div className="rounded-xl border px-3.5 py-3 flex flex-col gap-2" style={{ borderColor: `${PALETTE.orange}88`, background: `${PALETTE.orange}14` }}>
      <p className="text-sm font-bold" style={{ color: PALETTE.orange }}>Vehicle not cleared yet</p>
      <p className="text-[13px] text-white/80">{clearance.message}</p>
      <p className="text-[11px] text-white/45">The report can be resolved once this is done.</p>
      {clearance.kind === 'fleet' && canOpenFleet && (
        <Link
          href={`/${portal}/vehicle-management?tab=maintenance`}
          className="self-start text-xs font-bold text-[var(--color-cyan)] underline underline-offset-2"
        >
          Open Vehicle Management
        </Link>
      )}
    </div>
  ) : null

  const detailActions = viewReport && (viewReport.status !== 'resolved' || (canClassify && !viewReport.incident_type)) ? (
    <>
      {canClassify && !viewReport.incident_type && (
        <button
          type="button"
          disabled={reportLock.readOnly}
          onClick={() => openClassify(viewReport)}
          {...writeAccess(canEdit)}
          className="h-11 rounded-[10px] border text-base font-bold font-[family-name:var(--font-alegreya-sc)] disabled:opacity-40 disabled:cursor-not-allowed border-[#ff7a30] text-[#ff7a30] [@media(hover:hover)]:hover:bg-[#ff7a30]/10"
        >
          Classify
        </button>
      )}
      {viewReport.status !== 'resolved' && (<>
      {viewReport.status === 'reported' && (
        <button
          type="button"
          disabled={reportLock.readOnly}
          onClick={() => setConfirmAck(viewReport)}
          {...writeAccess(canEdit)}
          className="h-11 rounded-[10px] border text-base font-bold font-[family-name:var(--font-alegreya-sc)] disabled:opacity-40 disabled:cursor-not-allowed border-[#ffea00] text-[#ffea00] [@media(hover:hover)]:hover:bg-[#ffea00]/10"
        >
          Acknowledge
        </button>
      )}
      {canClassify && clearance?.kind === 'vendor' && clearance.blocked && (
        <button
          type="button"
          disabled={reportLock.readOnly}
          onClick={() => setVendorFixOf(viewReport)}
          {...writeAccess(canEdit)}
          className="h-11 rounded-[10px] border text-base font-bold font-[family-name:var(--font-alegreya-sc)] disabled:opacity-40 disabled:cursor-not-allowed border-[#ff7a30] text-[#ff7a30] [@media(hover:hover)]:hover:bg-[#ff7a30]/10"
        >
          Vendor Confirmed Fixed
        </button>
      )}
      <button
        type="button"
        disabled={reportLock.readOnly || resolveBlocked}
        onClick={() => setResolveOf(viewReport)}
        {...writeAccess(canEdit)}
        className="h-11 rounded-[10px] border text-base font-bold font-[family-name:var(--font-alegreya-sc)] disabled:opacity-40 disabled:cursor-not-allowed border-[var(--color-cyan)] bg-[rgba(77,249,237,0.19)] text-[var(--color-cyan)] [@media(hover:hover)]:hover:bg-[rgba(77,249,237,0.28)]"
      >
        Resolve
      </button>
      </>)}
    </>
  ) : null

  return (
    <div className="flex flex-1 min-h-0 flex-col h-[calc(100dvh-70px)] lg:h-[calc(100dvh-60px)] overflow-y-auto overflow-x-hidden lg:overflow-hidden bg-[#0a0a0a] text-white">
      <Suspense fallback={null}>
        <ReportDeepLink onFocus={focusReport} />
      </Suspense>

      {/* The table, and the open report's panel beside it (over the page below lg). */}
      <div className="flex flex-[1_0_auto] lg:flex-1 lg:min-h-0 lg:overflow-hidden">
      <div className="flex flex-col flex-1 min-w-0 lg:min-h-0 px-3 py-3 lg:px-4 gap-6 lg:overflow-hidden">
        {/* Untitled UI's table card, as on Audit Logs and User Management: the
            header (title + count), then the filter row with the status tabs on
            the left (a dropdown on phones), search, Filters and Refresh. */}
        <TableCard.Root className="flex flex-col flex-[1_0_auto] lg:flex-1 lg:min-h-0">
          <FilterBar
            layout="split"
            search={{ value: search, onChange: setSearch, placeholder: 'Search driver, plate or booking' }}
            leading={
              <TabsMinimal
                label="Report status"
                items={STATUS_FILTERS.map(({ key, label }) => ({ id: key, label: `${label} (${statusCount(key)})` }))}
                selectedKey={statusFilter}
                onSelectionChange={setStatusFilter}
              />
            }
            fields={[{
              key: 'type', label: 'Incident type', single: true,
              options: [
                ...typeOptions.map((k) => ({ value: k, label: INCIDENT_LABELS[k] })),
                ...(isFleet ? [] : [{ value: 'unspecified', label: 'Unspecified Emergency' }]),
              ],
            }, orderField(ORDER_LABELS.newest)]}
            values={[...(typeFilter === 'all' ? [] : [{ field: 'type', op: 'is' as const, value: typeFilter }]), ...orderRules(reverse)]}
            onChange={(v) => { setTypeFilter((v.find((r) => r.field === 'type')?.value ?? 'all') as typeof typeFilter); setReverse(isReversed(v)) }}
          />

          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 py-16">
              <div className="w-9 h-9 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: 'var(--color-cyan)' }} />
              <p className="text-sm text-white/45">Loading reports…</p>
            </div>
          ) : error ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6">
              <p className="text-red-400 text-sm text-center">{error}</p>
              <button type="button" onClick={() => void load()} className="text-[var(--color-cyan)] text-sm font-semibold">
                Try again
              </button>
            </div>
          ) : (
            <>
            <div className="flex flex-col flex-[1_0_auto] lg:flex-1 overflow-x-auto lg:overflow-auto lg:min-h-0">
              <table className="data-table min-w-[900px]">
                <thead className="sticky top-0 z-10">
                  <tr className="h-11 border-b border-[#424242]">
                    {['Received', 'Incident', 'Driver', 'Vehicle', 'Booking', 'Status'].map((h) => (
                      <th key={h} className="px-4 md:px-6 py-2 text-left text-xs font-semibold whitespace-nowrap text-[#818181]">{h}</th>
                    ))}
                    {/* No header text, as on Vehicle Management; the arrow says the row opens the report. */}
                    <th className="px-4 md:px-6 py-2 w-12"><span className="sr-only">open</span></th>
                  </tr>
                </thead>
                {/* Headers keep the small caps face; the data rows are regular Alegreya Sans. */}
                <tbody className="ff-regular">
                  {reports.map((r) => (
                    <tr
                      key={r.report_id}
                      className={`border-b border-[#424242] last:border-b-0 transition-colors cursor-pointer ${
                        viewId === r.report_id ? 'bg-[#4df9ed]/[0.06]' : '[@media(hover:hover)]:hover:bg-[#222222]'
                      }`}
                      onClick={() => setViewId(r.report_id)}
                    >
                      <td className="px-4 md:px-6 py-4 whitespace-nowrap">
                        <div className="text-sm text-white">{formatDate(r.created_at)}</div>
                        <div className="text-sm text-[#818181]">{formatTime(r.created_at)}</div>
                      </td>
                      <td className="px-4 md:px-6 py-4">
                        <div className="flex flex-col gap-1 items-start">
                          <span className="font-medium text-white">{incidentLabel(r.incident_type)}</span>
                          {r.sub_type && <span className="text-[#818181]">{r.sub_type}</span>}
                          {/* Status-type badges keep the small-caps face. */}
                          <div className="flex flex-wrap gap-1 font-[family-name:var(--font-alegreya-sc)]">
                            {!r.incident_type && !isFleet && (
                              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md border text-[#ffea00] border-[#ffea00]/35 bg-[#ffea00]/10">
                                Needs classification
                              </span>
                            )}
                            {isUrgentReport(r) && r.status !== 'resolved' && <UrgentBadge />}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 md:px-6 py-4">{reportDriverName(r)}</td>
                      <td className="px-4 md:px-6 py-4 whitespace-nowrap font-mono">{r.trucks?.plate_number ?? r.vendor_vehicle_plate ?? <span className="text-[#818181] font-sans">—</span>}</td>
                      <td className="px-4 md:px-6 py-4 whitespace-nowrap">{r.bookings?.reference_number ?? '—'}</td>
                      <td className="px-4 md:px-6 py-4 font-[family-name:var(--font-alegreya-sc)]"><ReportStatusBadge status={r.status} /></td>
                      <td className="px-4 md:px-6 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <RecordLockBadge holder={reportLocks.get(r.report_id)} />
                          <ChevronRight size={18} className="text-[#818181]" aria-hidden />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {reports.length === 0 && (
                <TableEmptyState
                  icon={Siren}
                  // Clearing shows every report, resolved ones too.
                  filtered={counts.all > 0}
                  title={counts.all === 0 ? 'No reports yet' : undefined}
                  message={counts.all === 0
                    ? (isFleet ? 'Vehicle-related reports from drivers appear here.' : 'Reports and SOS alerts raised by drivers appear here.')
                    : 'No reports match your search or filters.'}
                  onClear={() => { setSearch(''); setStatusFilter('all'); setTypeFilter('all'); setReverse(false); setPage(1) }}
                />
              )}
            </div>
            <Pagination page={page} totalPages={totalPages} total={total} pageSize={PAGE_SIZE} onPageChange={setPage} disabled={table.fetching} />
            </>
          )}
        </TableCard.Root>
      </div>

      <DriverReportDetailPanel
        report={viewReport}
        onClose={() => setViewId(null)}
        banner={<><RecordLockBanner lock={reportLock} noun="report" />{clearanceNotice}</>}
        actions={detailActions}
      />
      </div>

      <ReusableModal
        open={!!confirmAck}
        title="Acknowledge report?"
        description={confirmAck
          ? `Mark ${reportDriverName(confirmAck)}'s ${incidentLabel(confirmAck.incident_type).toLowerCase()} report as seen. Everyone watching the queue will see it is being handled.`
          : undefined}
        confirmLabel={busy ? 'Saving…' : 'Acknowledge'}
        cancelLabel="Cancel"
        disableBackdropClose={busy}
        onCancel={() => { if (!busy) setConfirmAck(null) }}
        onConfirm={() => { if (confirmAck) void applyStatus(confirmAck, 'acknowledged') }}
      />

      <ClassifyReportModal
        report={classifyOf}
        value={classifyAs}
        busy={busy}
        onChange={setClassifyAs}
        onCancel={() => { if (!busy) setClassifyOf(null) }}
        onConfirm={() => { void applyClassification() }}
      />

      <RemarksModal
        open={!!resolveOf}
        title="Resolve report?"
        description="Record what was done. The note stays on the report."
        remarksLabel="Resolution"
        remarksPlaceholder="e.g. Replacement vehicle sent; driver safe and delivery completed."
        confirmLabel={busy ? 'Saving…' : 'Resolve'}
        cancelLabel="Cancel"
        busy={busy}
        disableBackdropClose={busy}
        onCancel={() => { if (!busy) setResolveOf(null) }}
        onConfirm={(note) => { if (resolveOf) void applyStatus(resolveOf, 'resolved', note) }}
      />

      <RemarksModal
        open={!!vendorFixOf}
        title="Vendor confirmed the vehicle is fixed?"
        description={vendorFixOf
          ? `${vendorFixOf.vendor_vehicle_plate ?? 'The vendor vehicle'} has no record in Vehicle Management, so the vendor's word clears it, on this report and any other open report about the same vehicle. This is recorded under your name and unlocks Resolve.`
          : undefined}
        remarksLabel="What the vendor confirmed"
        minRemarks={3}
        tone="approve"
        remarksPlaceholder="e.g. Vendor sent a photo of the repaired radiator and the mechanic's receipt."
        confirmLabel={busy ? 'Saving…' : 'Record confirmation'}
        cancelLabel="Cancel"
        busy={busy}
        disableBackdropClose={busy}
        onCancel={() => { if (!busy) setVendorFixOf(null) }}
        onConfirm={(note) => { void applyVendorFix(note) }}
      />
    </div>
  )
}
