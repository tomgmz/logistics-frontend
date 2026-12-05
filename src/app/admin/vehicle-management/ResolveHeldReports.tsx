'use client'

import { useState } from 'react'

import { RemarksModal } from '@/components/layout/ReusableModal'
import { setDriverReportStatus } from '@/lib/services/admin/driver-reports.service'
import { incidentLabel, type IncidentType } from '@/app/types/driver-report.types'
import { moduleFlags } from '@/lib/permissions'
import { useAuthStore } from '@/lib/store/auth.store'
import { appToast } from '@/lib/toast'
import { getApiErrorMessage } from '@/lib/api-error'
import type { HeldReport } from '@/app/types/truck.types'

/**
 * Fix 3B (user 2026-12-06): a vehicle that goes back in service (a passing
 * inspection, or its status changed) still has the breakdown/accident reports
 * that held it open. Offer to resolve them in the same step, with one note,
 * rather than sending the Fleet Manager to Reports afterwards. Not automatic: a
 * report can still involve the client, insurance or the driver, so "Not now"
 * leaves it open (and Resolve in Reports is no longer blocked).
 *
 * Someone without edit rights in Reports is only told the reports are still open.
 */
export function useResolveHeldReports() {
  const user = useAuthStore((s) => s.user)
  const [pending, setPending] = useState<{ plate: string; reports: HeldReport[] } | null>(null)
  const [busy, setBusy] = useState(false)

  function offer(plate: string, reports: HeldReport[] | null | undefined) {
    if (!reports?.length) return
    if (!moduleFlags(user, 'reports').can_edit) {
      appToast.info(`${plate} has ${reports.length === 1 ? 'an open report' : `${reports.length} open reports`} in Reports to resolve.`)
      return
    }
    setPending({ plate, reports })
  }

  async function resolveAll(note: string) {
    if (!pending) return
    setBusy(true)
    let done = 0
    let lastError: unknown = null
    for (const r of pending.reports) {
      try {
        await setDriverReportStatus(r.report_id, 'resolved', note)
        done++
      } catch (e) {
        lastError = e
      }
    }
    setBusy(false)
    if (lastError) {
      appToast.error(
        done > 0
          ? `${done} of ${pending.reports.length} reports resolved. ${getApiErrorMessage(lastError, 'Resolve the rest in Reports.')}`
          : getApiErrorMessage(lastError, 'Could not resolve the report. Resolve it in Reports.'),
      )
    } else {
      appToast.success(done === 1 ? 'Report resolved.' : `${done} reports resolved.`)
    }
    setPending(null)
  }

  const modal = pending ? (
    // Mounted on open, so the note starts pre-filled each time.
    <RemarksModal
      open
      tone="approve"
      title={pending.reports.length === 1 ? 'Resolve the report too?' : `Resolve the ${pending.reports.length} reports too?`}
      description={`${pending.plate} is back in service. It was held for the ${pending.reports.length === 1 ? 'report' : 'reports'} below.`}
      remarksLabel="Resolution"
      initialRemarks="Vehicle inspected and returned to service."
      minRemarks={3}
      confirmLabel={busy ? 'Saving…' : 'Resolve'}
      cancelLabel="Not now"
      busy={busy}
      disableBackdropClose={busy}
      onConfirm={(note) => { void resolveAll(note) }}
      onCancel={() => { if (!busy) setPending(null) }}
    >
      <ul className="flex flex-col gap-1.5">
        {pending.reports.map((r) => (
          <li key={r.report_id} className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/85">
            {incidentLabel(r.incident_type as IncidentType | null)}
            {r.booking_ref ? <span className="text-white/50"> on {r.booking_ref}</span> : null}
          </li>
        ))}
      </ul>
    </RemarksModal>
  ) : null

  return { offer, modal }
}
