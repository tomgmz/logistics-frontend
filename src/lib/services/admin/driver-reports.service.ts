import authApi, { initCsrf } from '../../api/auth.api'
import type { DriverReport, IncidentType, ReportStatus } from '@/app/types/driver-report.types'
import type { PagedResponse, PageRequest } from '@/lib/hooks/useServerTable'

/**
 * The staff side of the driver Reports module (Company Administrator,
 * Operations Manager, and the Fleet Manager — who is served vehicle-related
 * reports only, by the server). Reads are gated by the `reports` module's can_view,
 * acknowledging/resolving by can_edit, and each write takes the report's
 * record lock on the server.
 */

const BASE = '/admin/driver-reports'

export async function fetchDriverReports(status?: ReportStatus | null): Promise<DriverReport[]> {
  const { data } = await authApi.get<{ data: DriverReport[] }>(BASE, {
    params: status ? { status } : undefined,
  })
  return data?.data ?? []
}

export interface DriverReportCounts {
  all: number; open: number; reported: number; acknowledged: number; resolved: number; unclassified: number
}

/** One page of the Reports table; filters, search and tab counts are server-side. */
export async function fetchDriverReportsPage(
  params: PageRequest & { status: string; type: string; search?: string },
): Promise<PagedResponse<DriverReport, { counts: DriverReportCounts }>> {
  const { data } = await authApi.get<PagedResponse<DriverReport, { counts: DriverReportCounts }>>(BASE, { params })
  return { data: data.data, meta: data.meta }
}

export async function fetchDriverReport(reportId: string): Promise<DriverReport> {
  const { data } = await authApi.get<{ data: DriverReport }>(`${BASE}/${reportId}`)
  return data.data
}

export async function setDriverReportStatus(
  reportId: string,
  status: Exclude<ReportStatus, 'reported'>,
  resolutionNote?: string | null,
): Promise<DriverReport> {
  await initCsrf()
  const { data } = await authApi.patch<{ data: DriverReport }>(`${BASE}/${reportId}/status`, {
    status,
    resolution_note: resolutionNote?.trim() || null,
  })
  return data.data
}

/**
 * "Vendor confirmed the vehicle is fixed": a vendor's vehicle has no fleet
 * record, so the office records the vendor's word, which unlocks Resolve.
 * Company Administrator / Operations Manager only; refused (409) once recorded.
 */
/** The report, and how many other open reports on the same vendor vehicle the confirmation also cleared. */
export async function confirmVendorFix(reportId: string, note: string): Promise<DriverReport & { also_confirmed?: number }> {
  await initCsrf()
  const { data } = await authApi.patch<{ data: DriverReport & { also_confirmed?: number } }>(`${BASE}/${reportId}/vendor-fix`, { note: note.trim() })
  return data.data
}

/**
 * Name what an "Unspecified Emergency" was. Company Administrator / Operations
 * Manager only; refused (409) once a report has a type. Classifying it as a
 * breakdown or accident brings it into the fleet manager's view.
 */
export async function classifyDriverReport(reportId: string, incidentType: IncidentType): Promise<DriverReport> {
  await initCsrf()
  const { data } = await authApi.patch<{ data: DriverReport }>(`${BASE}/${reportId}/classify`, {
    incident_type: incidentType,
  })
  return data.data
}
