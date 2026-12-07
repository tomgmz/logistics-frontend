'use client'

import TableEmptyState from '@/components/ui/TableEmptyState'
import { Package as EmptyBookingsIcon, PencilLine, Truck } from 'lucide-react'

import { PanelReadyGate, PanelSectionFlag, PanelSpinner } from '@/components/ui/PanelReady'
import Pagination from '@/components/ui/Pagination'
import FilterBar from '@/components/ui/FilterBar'
import { TableCard } from '@/components/ui/untitled/table-card'
import { TabsMinimal } from '@/components/ui/untitled/tabs'
import type { DateRange } from '@/components/ui/untitled/date-range-picker'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isAxiosError } from 'axios'
import { useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import {
  X,
  Package,
  Weight,
  Layers,
  Ruler,
  Check,
  ClipboardCheck,
  AlertTriangle,
  Boxes,
  History,
  CalendarRange,
} from 'lucide-react'

import { subscribeBroadcast } from '@/lib/realtime/sharedBroadcast'
import { pickDriver, pickTruck, type CrewSelection, type PairFilled } from '@/lib/crew-pairing'
import { codingFlagFor, type CodingFlag } from '@/lib/number-coding'
import { formatPhDateTime, parseDbTimestamp, submittedAfterCloseToday } from '@/lib/office-hours'
import { licenseFlagForDelivery } from '@/lib/license-expiry'
import { useModuleAccess, writeAccess } from '@/components/layout/ModuleAccess'
import type { BookingDetail } from '@/app/types/maps/routemap.types'
import {
  bookingService,
  type AdminBookingLifecycleStatus,
  type DestinationDeliveryStatus,
  type BlowbagetsCheck,
} from '@/lib/services/client/booking.service'
import {
  assignmentService,
  isOutOfServiceStatus,
  outOfServiceVehicle,
  type AssignmentRecord,
} from '@/lib/services/admin/assignment.service'
import { driverService } from '@/lib/services/admin/user-management.service'
import { adminFetchTrucks } from '@/lib/services/admin/trucks.service'
import { cachedData, storeData } from '@/lib/query/useApiQuery'
import type { DriverUser } from '@/app/types/admin/user-management.types'
import { isAssignable, type Truck as TruckType } from '@/app/types/truck.types'
import { BLOWBAGETS_ITEMS } from '@/lib/blowbagets'
import { useAuthStore } from '@/lib/store/auth.store'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import { useSignedLinkRefresh, withFreshLinks } from '@/lib/hooks/useSignedLinkRefresh'
import { nowDate } from '@/app/utils/serverTime'
import { appToast } from '@/lib/toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { bookingRef, bookingRefFromRecord } from '@/lib/booking'
import {
  externalDriverService,
  type VendorDriverUser,
} from '@/lib/services/admin/external-driver.service'
import type { RouteDistance, SecondDriverRecord } from '@/lib/services/admin/assignment.service'
import ReusableModal, { RemarksModal } from '@/components/layout/ReusableModal'
import { useFormGuard } from '@/lib/hooks/useFormGuard'
import TripPlanner from './TripPlanner'
import BookingProgress, { type ProgressBooking } from './BookingProgress'
import type { StepKey } from '@/lib/booking-progress'
import DriverCallTime from './DriverCallTime'
import VehiclePicker, { cargoSummaryFromBooking, fitProblems } from './VehiclePicker'
import DriverPicker, { type DriverPickerOption } from './DriverPicker'
import CompletionPanel from '@/components/transactions/CompletionPanel'
import { BookingHistorySection } from '@/components/transactions/HistoryActivities'
import DeliveryStopsCard from './DeliveryStopsCard'
import UploadDocumentModal from '@/components/documents/UploadDocumentModal'
import { formatPlateNumber, plateError } from '@/lib/validation/plate'
import { resubmissionsOf } from '@/components/transactions/ResubmittedBadge'
import { MAX_RESUBMISSIONS } from '@/lib/booking-resubmit'
import ResubmissionChanges from '@/components/transactions/ResubmissionChanges'
import BookingStatusTag, { mainStatusLabel } from '@/components/transactions/BookingStatusTag'
import ReplaceCrewPanel from '@/components/transactions/ReplaceCrewPanel'
import StopTimesPanel from '@/components/transactions/StopTimesPanel'
import PausePanel from '@/components/transactions/PausePanel'
import BreakdownPanel from '@/components/transactions/BreakdownPanel'
import NotMovingPanel from '@/components/transactions/NotMovingPanel'
import OfficeProgressPanel from '@/components/transactions/OfficeProgressPanel'
import LateConfirmationsPanel from '@/components/transactions/LateConfirmationsPanel'
import Link from 'next/link'
import type { BookingWithRelations } from '@/lib/types/booking-relations'
import { useRecordLock, useRecordLocks } from '@/lib/hooks/useRecordLock'
import RecordLockBanner, { RecordLockBadge } from '@/components/ui/RecordLockBanner'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { useVehicleTypeOptions } from '@/lib/hooks/useVehicleTypes'
import { PALETTE } from '@/lib/palette'
import {
  CARD_CLASS,
  PANEL_BG,
  SectionHeading,
  AssetIcon,
  BookingInfoCard,
  CargoItemCard,
  CargoSummaryTiles,
  DocumentRow,
  CollapsibleSection,
  NextCardJumper,
  DashedDivider,
  TEAL_BUTTON_CLASS,
  TEAL_BUTTON_STYLE,
  CrewCard,
  CardBarButton,
  LockToggle,
  type CrewSummary,
} from './BookingDetailParts'

import { useTablePageSize } from '@/lib/hooks/useTablePageSize'
import Dropdown from '@/components/ui/Dropdown'
import { FieldError, errorBorder } from '@/components/ui/FieldError'
import { bookingQuery, useResolvedBookingKey } from '@/lib/booking-url'
import { TruncatedText } from '@/components/ui/TruncatedText'
import { ORDER_LABELS, isReversed, orderField, orderRules, reverseParam, withoutOrder } from '@/lib/table-order'
import { Tip } from '@/components/ui/tooltip'
import { formatSize } from '@/lib/cargo/units'
import RejectionFieldPicker from '@/components/transactions/RejectionFieldPicker'
import { rejectionFieldList, rejectionFieldsOf, type RejectionField } from '@/lib/booking-rejection-fields'
import { resubmittedAs, resubmittedFrom } from '@/lib/booking-resubmit'

const BOOKING_STATUSES: AdminBookingLifecycleStatus[] = [
  'pending',
  'approved',
  'assigned',
  'in_transit',
  'delivered',
  'completed',
  'failed',
  'cancelled',
]

// Roles that share this view. Each non-admin role sees a filtered slice of
// bookings and acts only on its own stage of the workflow:
//
//   client books -> general_manager approves (or rejects with remarks)
//                -> operations_manager picks a vehicle + driver
//                -> the driver is notified, and the fleet manager is told which
//                   of their vehicles was taken.
//
export type BookingRoleView =
  | 'admin'
  | 'general_manager'
  | 'operations_manager'

// The Fleet Manager has no Booking Management (user 2026-11-11): vehicles are
// readied in Vehicle Management, not per booking.
const ROLE_FORCED_STATUS: Partial<Record<BookingRoleView, AdminBookingLifecycleStatus>> = {
  general_manager:    'pending',
}

// Operations sees every status EXCEPT pending (a booking only reaches ops once
// approved). It keeps the status dropdown but with 'pending' removed.
const ROLE_HIDE_PENDING: Partial<Record<BookingRoleView, boolean>> = {
  operations_manager: true,
}

type DetailWithExtra = BookingDetail & {
  transaction_documents?: string[] | null
  required_weight_kg?: number | null
  required_volume_cbm?: number | null
  required_length_cm?: number | null
  stackable_required?: boolean | null
  non_stackable_cargo?: boolean | null
  cargo_density_kg_cbm?: number | null
  required_net_weight_kg?: number | null
  gm_status?:         'pending' | 'approved' | 'rejected' | null
  ops_status?:        'pending' | 'assigned' | null
  // The GM's remarks when a booking was not approved.
  rejection_reason?:  string | null
  cancelled_by?:      string | null
  blowbagets_check?:  BlowbagetsCheck | null
  // Milestone times for the progress steps (older backends leave them out).
  gm_reviewed_at?:    string | null
  ops_assigned_at?:   string | null
  delivered_at?:      string | null
  cancelled_at?:      string | null
  completion_confirmed_at?: string | null
  completion_auto?:   boolean | null
  late_start_for?:    string | null
  stopped_since?:          string | null
  stopped_checked_at?:     string | null
  no_location_since?:      string | null
  no_location_checked_at?: string | null
  client_issue_reported_at?: string | null
  client_issue_resolved_at?: string | null
  // Goes up when the client changes the booking or it is decided; Approve and
  // Reject send the one this screen shows (409 when it moved).
  review_version?: number | null
}

type CargoItem = NonNullable<BookingDetail['booking_cargo_items']>[number]

function fileNameFromUrl(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/')
    const raw = decodeURIComponent(parts[parts.length - 1] || url)
    return raw.replace(/(\.[a-zA-Z0-9]+)\1+$/i, '$1')
  } catch {
    return url.split('/').pop() ?? url
  }
}

function fmtStatus(s: string) {
  return (s ?? '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
}

function normalizeBookingStatus(raw: string): AdminBookingLifecycleStatus {
  const s = (raw ?? '').toLowerCase().replace(/\s+/g, '_') as AdminBookingLifecycleStatus
  return BOOKING_STATUSES.includes(s) ? s : 'pending'
}

function getAssignedTruckId(detail: BookingDetail, trucks: TruckType[]): string {
  const assignedPlate = detail.driver?.truck?.plate_number
  if (!assignedPlate) return ''
  const truck = trucks.find((t) => t.plate_number === assignedPlate)
  return truck?.truck_id ?? ''
}

function getPrefillFromBookingDetail(detail: BookingDetail, trucks: TruckType[]) {
  return {
    driverId: detail.driver?.driver_id ?? '',
    truckId:  getAssignedTruckId(detail, trucks),
  }
}

/**
 * Marks a pending booking the client sent after 5 PM today. Clients may book at
 * any time; this tells staff still on shift that it came in after closing. It
 * clears itself at midnight, when the booking becomes the next day's ordinary
 * work.
 */
function AfterHoursBadge() {
  return (
    <Tip label="Submitted after 5:00 PM today — due for review when the office opens"><span
      className="inline-flex text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded border mt-0.5"
      style={{ color: '#ffea00', borderColor: '#facc1555', background: '#facc1514' }}
    >
      After hours
    </span></Tip>
  )
}

const OUT_OF_SERVICE_WORDS: Record<string, string> = {
  under_maintenance: 'Under Maintenance',
  inactive:          'Inactive',
  archived:          'Archived',
  // A vendor vehicle held by the driver's open "can't continue" report (fix 2F).
  vendor_hold:       "not cleared after the driver's report",
}

/** The vendor vehicle an open driver report still holds, from a staff booking read; null otherwise. */
function vendorHoldOf(b: Record<string, unknown> | null | undefined): { plate: string; status: string } | null {
  const hold = b?.vendor_vehicle_hold as { plate?: string } | null | undefined
  return hold?.plate ? { plate: hold.plate, status: 'vendor_hold' } : null
}

/** List badge: the vehicle on this booking was taken out of service. */
function VehiclePulledBadge({ plate, status }: { plate: string; status: string }) {
  return (
    <Tip label={`${plate} is ${OUT_OF_SERVICE_WORDS[status] ?? status}. Choose another vehicle.`}><span
      className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded border mt-0.5"
      style={{ color: '#f62626', borderColor: '#f8717155', background: '#f8717114' }}
    >
      <AlertTriangle size={9} />
      Vehicle out of service
    </span></Tip>
  )
}

/**
 * Detail banner for the same. Before departure the fix is another vehicle; on
 * the road the cargo is already on it, so it is Operations' call.
 */
function VehiclePulledBanner({
  plate, status, onTheRoad,
}: { plate: string; status: string; onTheRoad: boolean }) {
  return (
    <div
      className="flex gap-2 rounded-lg border px-3 py-2 text-xs leading-snug"
      style={{ color: '#f62626', borderColor: 'rgba(246,38,38,0.35)', background: 'rgba(246,38,38,0.08)' }}
    >
      <AlertTriangle size={14} className="shrink-0 mt-0.5" />
      <span>
        {status === 'vendor_hold'
          ? <>The driver reported vendor vehicle <b>{plate}</b> unable to continue. Replace the vehicle, or record the vendor&apos;s confirmation that it is fixed in Reports.</>
          : <>
            <b>{plate}</b> was marked <b>{OUT_OF_SERVICE_WORDS[status] ?? status}</b> by the Fleet Manager.{' '}
            {onTheRoad
              ? 'It is already on the road — decide whether to send a replacement vehicle.'
              : 'Choose another vehicle. The driver cannot load it until you do.'}
          </>}
      </span>
    </div>
  )
}

/** Server-corrected "now", re-read each minute so the badge drops at midnight. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => nowDate())
  useEffect(() => {
    const id = setInterval(() => setNow(nowDate()), 60_000)
    return () => clearInterval(id)
  }, [])
  return now
}

interface ListRow {
  booking_id: string
  display_id: string
  origin?: string
  status: string
  schedule_date?: string
  truck_type_needed?: string
  company?: string | null
  stops: number
  created_at: string | null
  /** Late confirmations from a previous main driver waiting for Accept / Dismiss (staff only). */
  late_pending: number
  raw: Record<string, unknown>
}

function toRows(raw: Record<string, unknown>[]): ListRow[] {
  return raw.map((b) => {
    const clients = b.clients as { company_name?: string | null } | undefined
    const dests   = b.booking_destinations as unknown[] | undefined

    return {
      booking_id:        String(b.booking_id ?? ''),
      display_id:        bookingRefFromRecord(b),
      origin:            typeof b.origin === 'string' ? b.origin : undefined,
      status:            typeof b.status === 'string' ? b.status : 'pending',
      schedule_date:     typeof b.schedule_date === 'string' ? b.schedule_date : undefined,
      truck_type_needed: typeof b.truck_type_needed === 'string' ? b.truck_type_needed : undefined,
      company:           clients?.company_name ?? null,
      stops:             Array.isArray(dests) ? dests.length : 0,
      created_at:        typeof b.created_at === 'string' ? b.created_at : null,
      late_pending:      typeof b.late_pending === 'number' ? b.late_pending : 0,
      raw:               b,
    }
  })
}

function resolveLabel(
  id: string | null | undefined,
  text: string | null | undefined,
  joined: { name: string } | null | undefined,
): string | null {
  if (joined?.name) return joined.name
  if (text)         return text
  if (id)           return id
  return null
}

function fmtNum(n: number | null | undefined, unit: string, decimals = 2): string | null {
  if (n == null || n === 0) return null
  return `${n.toFixed(decimals)} ${unit}`
}

// Vendor-supplied crew. The driver is picked from the vendor drivers registered
// in Driver Management, and the server copies their details and their vendor
// onto the delivery. Only the vehicle is typed here, because vendor vehicles are
// never registered.
interface VendorAssignForm {
  vendor_driver_user_id: string
  /** Optional second vendor driver (user_id); '' for none. */
  second_vendor_driver_user_id: string
  vendor_vehicle_plate:  string
  vendor_vehicle_type:   string
  // Display only, off the delivery already on the booking: the name for a vendor
  // driver who was typed in before vendor drivers were registered.
  vendor_driver_name:    string
  vendor_name:           string
}

const emptyVendorForm: VendorAssignForm = {
  vendor_driver_user_id: '',
  second_vendor_driver_user_id: '',
  vendor_vehicle_plate:  '',
  vendor_vehicle_type:   '',
  vendor_driver_name:    '',
  vendor_name:           '',
}

// Same words under both second-driver pickers.
const SECOND_DRIVER_HINT =
  'They see this booking and its stops in the app. The main driver confirms pickup, stops and proof photos.'

const HELPER_HINT = 'For information only. The helper has no app access and is not notified.'

/**
 * Which crew fields the route calls for. Over the threshold: a required second
 * driver and no helper. At or under it: an optional helper and no second
 * driver. Still measuring, or unmeasurable: both optional, nothing enforced.
 */
function crewRule(route: RouteDistance | null): { second: 'required' | 'hidden' | 'optional'; helper: boolean } {
  if (route?.requires_second_driver === true)  return { second: 'required', helper: false }
  if (route?.requires_second_driver === false) return { second: 'hidden',   helper: true }
  return { second: 'optional', helper: true }
}

function RouteDistanceNote({ route, loading }: { route: RouteDistance | null; loading: boolean }) {
  const text = loading
    ? 'Measuring the route…'
    : route?.distance_km == null
      ? 'Route distance unavailable, so neither a second driver nor a helper is required.'
      : route.requires_second_driver
        ? `Route: ${route.distance_km} km by road. Over ${route.threshold_km} km, so a second driver is required.`
        : `Route: ${route.distance_km} km by road. ${route.threshold_km} km or less, so no second driver. A helper can be added.`
  return (
    <div className="flex items-center gap-1.5 text-[11px] text-white/55">
      <Ruler size={12} className="text-white/35 shrink-0" />
      <span>{text}</span>
    </div>
  )
}

function vendorDriverName(u: VendorDriverUser): string {
  return [u.first_name, u.middle_name, u.last_name, u.suffix].filter(Boolean).join(' ') || u.email
}

/**
 * Why a vendor driver can't be picked for this booking, or null when they can.
 * A driver takes one booking at a time, as main or second driver, until the
 * vehicle is confirmed back at the parking. The server refuses it either way.
 */
function vendorDriverBusyNote(u: VendorDriverUser, bookingId: string): string | null {
  const b = u.current_booking
  if (!b || b.booking_id === bookingId) return null
  const ref = b.reference_number ?? 'another booking'
  return b.awaiting_return ? ` — not back at the parking from ${ref}` : ` — on ${ref}`
}

/** License warnings for the main and second driver on this delivery (licenseFlagForDelivery). */
function crewLicenseFlags(a: AssignmentRecord | undefined, scheduleDate: string | null | undefined) {
  if (!a || a.is_vendor_supplied) return []
  const main = (a as { drivers?: { license_expiry?: string | null; users?: { first_name?: string | null; last_name?: string | null } | null } | null }).drivers
  const crew = [
    { who: main, role: 'main driver' },
    { who: a.second_driver ?? null, role: 'second driver' },
  ]
  return crew.flatMap(({ who, role }) => {
    if (!who) return []
    const name = [who.users?.first_name, who.users?.last_name].filter(Boolean).join(' ') || `The ${role}`
    const flag = licenseFlagForDelivery(name, who.license_expiry, scheduleDate)
    return flag ? [flag] : []
  })
}

/** A company driver as a DriverPicker row. */
function companyOption(dr: DriverUser, warning: string | null): DriverPickerOption {
  return {
    value:         dr.drivers?.driver_id ?? dr.user_id,
    name:          `${dr.first_name ?? ''} ${dr.last_name ?? ''}`.trim() || 'Unnamed driver',
    detail:        dr.drivers?.license_number ?? null,
    licenseExpiry: dr.drivers?.license_expiry ?? null,
    warning,
  }
}

/** A vendor driver as a DriverPicker row (on another booking = can't be picked). */
function vendorOption(v: VendorDriverUser, bookingId: string): DriverPickerOption {
  const busy = vendorDriverBusyNote(v, bookingId)
  return {
    value:         v.user_id,
    name:          vendorDriverName(v),
    detail:        v.drivers?.vendor_name ?? null,
    licenseExpiry: v.drivers?.license_expiry ?? null,
    disabledNote:  busy ? busy.replace(/^[\s—·-]+/, '') : null,
  }
}

function AssignmentPanel({
  detail,
  drivers,
  trucks,
  assignDriverId,
  assignSecondDriverId,
  assignTruckId,
  assignBusy,
  pickerOpen,
  vendorMode,
  vendorForm,
  vendorDrivers,
  vendorDriversLoading,
  selectClass,
  onDriverChange,
  onSecondDriverChange,
  secondDriver,
  helperName,
  savedHelperName,
  onHelperNameChange,
  route,
  routeLoading,
  onTruckChange,
  onVendorModeChange,
  onVendorFieldChange,
  onAssign,
  onOpenPicker,
  onClosePicker,
  canEdit,
  unchanged,
  hideEmptyCard = false,
}: {
  detail:          BookingDetail
  drivers:         DriverUser[]
  trucks:          TruckType[]
  assignDriverId:  string
  /** Optional second company driver ('' for none). */
  assignSecondDriverId: string
  /** The second driver already on the booking, for the summary. */
  secondDriver:    SecondDriverRecord | null
  /** The helper's name in the picker ('' for none). */
  helperName:      string
  /** The helper already on the booking, for the summary. */
  savedHelperName: string | null
  onHelperNameChange: (name: string) => void
  /** Road distance of the route; decides second driver vs helper. */
  route:           RouteDistance | null
  routeLoading:    boolean
  assignTruckId:   string
  assignBusy:      boolean
  /** The "Choose vehicle and driver" pop-up is up. */
  pickerOpen:      boolean
  vendorMode:      boolean
  vendorForm:      VendorAssignForm
  /** Vendor drivers registered in Driver Management, with their access state. */
  vendorDrivers:   VendorDriverUser[]
  vendorDriversLoading: boolean
  selectClass:     string
  onDriverChange:  (id: string) => void
  onSecondDriverChange: (id: string) => void
  onTruckChange:   (id: string) => void
  onVendorModeChange:  (on: boolean) => void
  onVendorFieldChange: (key: keyof VendorAssignForm, value: string) => void
  onAssign:        () => void
  onOpenPicker:    () => void
  /** Closes without saving and puts back what is on the booking. */
  onClosePicker:   () => void
  /** Booking Management tier allows edits; Read Only sees the buttons disabled. */
  canEdit:         boolean
  /** The picks are still what the pop-up opened with: Update has nothing to save. */
  unchanged:       boolean
  /** Not yet assigned: no card, only the pop-up (the progress step has the button). */
  hideEmptyCard?:  boolean
}) {
  // On an assigned booking "Edit" unlocks "Change vehicle and driver" first, so
  // a crew is never changed by accident. Keyed to the booking and the pop-up, so
  // it locks again on another booking and whenever the pop-up opens or closes.
  const editKey = `${detail.booking_id}:${pickerOpen ? 'open' : 'closed'}`
  const [editState, setEditState] = useState({ key: editKey, on: false })
  const editing = editState.key === editKey && editState.on
  const toggleEditing = () => setEditState({ key: editKey, on: !editing })

  // Vendor vehicles are never registered, so their type is picked from System
  // Maintenance → Vehicle Types. One typed in before that list existed is kept.
  const vehicleTypes = useVehicleTypeOptions(vendorForm.vendor_vehicle_type, vendorMode)
  const isAssigned = normalizeBookingStatus(detail.status) === 'assigned'

  const driverLabel = (() => {
    if (vendorMode) {
      const picked = vendorDrivers.find((v) => v.user_id === vendorForm.vendor_driver_user_id)
      return picked ? vendorDriverName(picked) : vendorForm.vendor_driver_name || '—'
    }
    const dr = drivers.find((d) => (d.drivers?.driver_id ?? d.user_id) === assignDriverId)
    if (!dr) return assignDriverId || '—'
    return `${dr.first_name} ${dr.last_name}${dr.drivers?.license_number ? ` · ${dr.drivers.license_number}` : ''}`
  })()

  // The second driver, from the picker's current choice, falling back to the one
  // already on the booking.
  const secondDriverLabel = (() => {
    if (vendorMode) {
      const id = vendorForm.second_vendor_driver_user_id
      if (!id) return null
      const picked = vendorDrivers.find((v) => v.user_id === id)
      if (picked) return vendorDriverName(picked)
    } else {
      if (!assignSecondDriverId) return null
      const dr = drivers.find((d) => (d.drivers?.driver_id ?? d.user_id) === assignSecondDriverId)
      if (dr) return `${dr.first_name} ${dr.last_name}`
    }
    const u = secondDriver?.users
    return u ? [u.first_name, u.last_name].filter(Boolean).join(' ') || null : null
  })()

  const truckLabel = (() => {
    if (vendorMode) {
      return [vendorForm.vendor_vehicle_plate, vendorForm.vendor_vehicle_type]
        .filter(Boolean).join(' · ') || '—'
    }
    const t = trucks.find((t) => t.truck_id === assignTruckId)
    if (!t) return assignTruckId || '—'
    return `${t.plate_number}${t.vehicle_type ? ` · ${t.vehicle_type}` : ''}`
  })()

  const vendorLabel = vendorDrivers.find((v) => v.user_id === vendorForm.vendor_driver_user_id)?.drivers?.vendor_name
    || vendorForm.vendor_name

  // Only accounts that can sign in are offered; a revoked one would be refused.
  const pickableVendorDrivers = vendorDrivers.filter(
    (v) => v.access?.account_active || v.user_id === vendorForm.vendor_driver_user_id,
  )

  const rule = crewRule(route)
  const hasSecond = vendorMode ? !!vendorForm.second_vendor_driver_user_id : !!assignSecondDriverId
  // Same plate rule as Vehicle Management. Shown once something is typed.
  const vendorPlateError = vendorMode && vendorForm.vendor_vehicle_plate.trim()
    ? plateError(vendorForm.vendor_vehicle_plate)
    : null
  const canSubmit = !routeLoading && (rule.second !== 'required' || hasSecond) && (vendorMode
    ? !!vendorForm.vendor_driver_user_id && !plateError(vendorForm.vendor_vehicle_plate) && !!vendorForm.vendor_vehicle_type.trim()
    : !!assignDriverId && !!assignTruckId)

  const secondDriverLabelText = rule.second === 'required'
    ? <>Second driver<span className="text-red-400"> *</span></>
    : 'Second driver (optional)'

  const helperField = rule.helper && (
    <div>
      <label className="text-[11px] text-white/40 block mb-1">Helper (optional)</label>
      <input
        value={helperName}
        disabled={assignBusy}
        onChange={(e) => onHelperNameChange(e.target.value)}
        className={selectClass}
        placeholder="Helper's full name"
        maxLength={120}
      />
      <p className="text-[10px] text-white/35 mt-1 leading-snug">{HELPER_HINT}</p>
    </div>
  )

  // Number coding is a flag, never a block — see lib/number-coding.
  const codingOf  = (plate: string | null | undefined) => codingFlagFor(plate, detail)
  const pairedPlateOf = (driverId: string) =>
    trucks.find((t) => t.assigned_driver_id === driverId)?.plate_number ?? null
  const selectedPlate = vendorMode
    ? vendorForm.vendor_vehicle_plate
    : trucks.find((t) => t.truck_id === assignTruckId)?.plate_number
      ?? detail.vehicle?.plate_number
      ?? detail.driver?.truck?.plate_number
      ?? null
  const selectedCoding = selectedPlate ? codingOf(selectedPlate) : null

  // The load the client recorded — what the vehicle is chosen against, now that
  // the client no longer picks one when booking.
  const cargo = useMemo(() => cargoSummaryFromBooking(detail), [detail])

  const title = isAssigned ? 'Change vehicle and driver' : 'Choose vehicle and driver'

  // Figma "Driver and Vehicle Assignment [ASSIGNED]" (2026-11-14): the crew
  // with a slim Edit bar; Edit turns it into "Change vehicle and driver", with
  // the driver's licence shown, so the crew is never changed by accident.
  const mainDriver = (() => {
    if (vendorMode) return { name: driverLabel, detail: null as string | null }
    const dr = drivers.find((x) => (x.drivers?.driver_id ?? x.user_id) === assignDriverId)
    return dr
      ? { name: `${dr.first_name} ${dr.last_name}`, detail: dr.drivers?.license_number ?? null }
      : { name: driverLabel, detail: null }
  })()
  const crew = {
    vendor:       vendorMode,
    driver:       mainDriver.name,
    driverDetail: mainDriver.detail,
    secondDriver: secondDriverLabel,
    helper:       savedHelperName,
    vehicle:      truckLabel.replace(' · ', ', '),
    vendorName:   vendorLabel,
    // No BLOWBAGETS Self line on the Assigned card (user 2026-12-01): the
    // driver's answer is in History → Transaction Activities.
  }
  const bigButton = (
    <button
      type="button"
      disabled={assignBusy}
      onClick={onOpenPicker}
      aria-haspopup="dialog"
      {...writeAccess(canEdit)}
      className={`${TEAL_BUTTON_CLASS} min-h-[56px] text-lg`}
      style={TEAL_BUTTON_STYLE}
    >
      {title}
    </button>
  )

  return (
    <>
      {isAssigned ? (
        // Figma node 3489-4839 (2026-12-01): Unlock at the top right; the
        // "Change vehicle and driver" bar stays grey until the card is unlocked.
        <CrewCard crew={crew} showDetail={editing}
          headerAction={<LockToggle unlocked={editing} disabled={assignBusy} allowed={canEdit} onToggle={toggleEditing} />}
          extra={selectedCoding && !pickerOpen ? <CodingNotice flag={selectedCoding} plate={selectedPlate!} /> : null}>
          <CardBarButton active={editing} disabled={assignBusy} allowed={canEdit} onClick={onOpenPicker}>
            {title}
          </CardBarButton>
        </CrewCard>
      ) : hideEmptyCard ? null : (
        <div className={`${CARD_CLASS} px-3.5 sm:px-4 pt-3 pb-4 space-y-3`}>
          <div className="flex items-center gap-2 min-w-0">
            <AssetIcon name="steering-wheel" />
            <h3 className="text-base font-bold text-white leading-tight">Driver and Vehicle Assignment</h3>
          </div>
          <p className="text-xs font-bold uppercase text-[#818181]">No vehicle or driver assigned yet.</p>
          {bigButton}
        </div>
      )}

      <CrewPickerDialog
        open={pickerOpen && canEdit}
        busy={assignBusy}
        title={title}
        subtitle={[detail.reference_number, detail.clients?.company_name, detail.schedule_date].filter(Boolean).join(' · ')}
        onClose={onClosePicker}
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              disabled={assignBusy}
              onClick={onClosePicker}
              className="flex-1 py-2 rounded-lg text-sm font-bold border border-white/10
                         text-white/50 hover:text-white transition-colors disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={assignBusy || !canSubmit || (isAssigned && unchanged)}
              onClick={onAssign}
              className="flex-1 py-2 rounded-lg text-sm font-bold transition-colors disabled:opacity-40"
              style={{
                background: 'rgba(77,249,237,0.12)',
                border:     '1px solid rgba(77,249,237,0.30)',
                color:      'var(--color-cyan)',
              }}
            >
              {assignBusy ? 'Assigning…' : isAssigned ? 'Update' : 'Assign'}
            </button>
          </div>
        }
      >
        {/* Company vs vendor-supplied crew toggle */}
        <div className="flex rounded-lg border border-white/10 p-0.5 text-[11px] font-bold">
          <button
            type="button"
            disabled={assignBusy}
            onClick={() => onVendorModeChange(false)}
            className="flex-1 py-1.5 rounded-md transition-colors disabled:opacity-40"
            style={!vendorMode
              ? { background: 'rgba(77,249,237,0.14)', color: 'var(--color-cyan)' }
              : { color: '#888' }}
          >
            Company fleet
          </button>
          <button
            type="button"
            disabled={assignBusy}
            onClick={() => onVendorModeChange(true)}
            className="flex-1 py-1.5 rounded-md transition-colors disabled:opacity-40"
            style={vendorMode
              ? { background: 'rgba(255,122,48,0.14)', color: '#ffea00' }
              : { color: '#888' }}
          >
            Vendor-supplied
          </button>
        </div>

        {/* What the vehicle has to carry. */}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-white/55">
          <span className="flex items-center gap-1">
            <Package size={12} className="text-white/35" />
            {cargo.totalPieces > 0 ? `${cargo.totalPieces} pieces` : '— pieces'}
          </span>
          <span className="flex items-center gap-1">
            <Weight size={12} className="text-white/35" />
            {cargo.grossWeightKg > 0 ? `${cargo.grossWeightKg.toLocaleString()} KG` : '— KG'}
          </span>
          <span className="flex items-center gap-1">
            <Layers size={12} className="text-white/35" />
            {cargo.volumeCbm > 0 ? `${cargo.volumeCbm.toFixed(2)} CBM` : '— CBM'}
          </span>
          {cargo.maxDimensionCm > 0 && (
            <span className="flex items-center gap-1">
              <Ruler size={12} className="text-white/35" />
              Longest item {cargo.maxDimensionCm} CM
            </span>
          )}
          {cargo.hasNonStackable && <span>· Non-stackable items</span>}
        </div>

        <RouteDistanceNote route={route} loading={routeLoading} />

        {vendorMode ? (
          <div className="space-y-3">
            <div>
              <label className="text-[11px] text-white/40 block mb-1">
                Vendor driver<span className="text-red-400"> *</span>
              </label>
              <DriverPicker
                ariaLabel="Vendor driver"
                placeholder="Select vendor driver"
                value={vendorForm.vendor_driver_user_id}
                disabled={assignBusy}
                loading={vendorDriversLoading}
                scheduleDate={detail.schedule_date}
                onChange={(v) => onVendorFieldChange('vendor_driver_user_id', v)}
                options={pickableVendorDrivers.map((v) => vendorOption(v, detail.booking_id))}
              />
              <p className="text-[10px] text-white/35 mt-1 leading-snug">
                {!vendorDriversLoading && pickableVendorDrivers.length === 0
                  ? 'No vendor drivers yet. Add them in User Management → Drivers → Vendor Drivers.'
                  : 'Their details and vendor are copied onto this delivery. Add or edit vendor drivers in User Management.'}
              </p>
              {/* Typed in before vendor drivers were registered: there is no
                  record to pick, so a registered driver has to be chosen to update. */}
              {!vendorForm.vendor_driver_user_id && vendorForm.vendor_driver_name && (
                <p className="text-[10px] text-amber-300/80 mt-1 leading-snug">
                  On this booking now: {vendorForm.vendor_driver_name} (typed in, not registered).
                </p>
              )}
            </div>
            {rule.second !== 'hidden' && (
            <div>
              <label className="text-[11px] text-white/40 block mb-1">{secondDriverLabelText}</label>
              <DriverPicker
                ariaLabel="Second driver"
                placeholder="Select second driver"
                emptyLabel={rule.second === 'required' ? undefined : 'No second driver'}
                value={vendorForm.second_vendor_driver_user_id}
                disabled={assignBusy}
                loading={vendorDriversLoading}
                scheduleDate={detail.schedule_date}
                onChange={(v) => onVendorFieldChange('second_vendor_driver_user_id', v)}
                options={pickableVendorDrivers
                  .filter((v) => v.user_id !== vendorForm.vendor_driver_user_id)
                  .map((v) => vendorOption(v, detail.booking_id))}
              />
              <p className="text-[10px] text-white/35 mt-1 leading-snug">{SECOND_DRIVER_HINT}</p>
            </div>
            )}
            {helperField}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-white/40 block mb-1">
                  Vehicle plate<span className="text-red-400"> *</span>
                </label>
                <input
                  value={vendorForm.vendor_vehicle_plate}
                  disabled={assignBusy}
                  onChange={(e) => onVendorFieldChange('vendor_vehicle_plate', formatPlateNumber(e.target.value))}
                  className={`${selectClass} font-mono tracking-widest uppercase`}
                  style={vendorPlateError ? { borderColor: 'rgba(246,38,38,0.6)' } : undefined}
                  placeholder="ABC 1234"
                  maxLength={8}
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  aria-invalid={!!vendorPlateError}
                />
                <FieldError>{vendorPlateError}</FieldError>
              </div>
              <div>
                <label htmlFor="vendor-vehicle-type" className="text-[11px] text-white/40 block mb-1">
                  Vehicle type<span className="text-red-400"> *</span>
                </label>
                <Dropdown
                  id="vendor-vehicle-type"
                  value={vendorForm.vendor_vehicle_type}
                  disabled={assignBusy || vehicleTypes.loading}
                  onChange={(e) => onVendorFieldChange('vendor_vehicle_type', e.target.value)}
                  className={selectClass.replace('text-sm', 'text-base sm:text-sm')}
                  style={{ colorScheme: 'dark' }}
                >
                  <option value="">{vehicleTypes.loading ? 'Loading types…' : 'Select type'}</option>
                  {vehicleTypes.options.map((vt) => (
                    <option key={vt} value={vt}>{vt}</option>
                  ))}
                </Dropdown>
                {vehicleTypes.error && (
                  <p className="text-[10px] text-amber-200/90 mt-1 leading-snug">
                    Couldn&apos;t load the vehicle types. Close and reopen this pop-up to try again.
                  </p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="text-[11px] text-white/40 block mb-1">Vehicle</label>
              <VehiclePicker
                trucks={trucks}
                selectedId={assignTruckId}
                cargo={cargo}
                disabled={assignBusy}
                codingOf={codingOf}
                onSelect={onTruckChange}
              />
              {trucks.length > 0 && (
                <p className="text-[10px] text-white/35 mt-1">
                  {`${trucks.length} vehicle${trucks.length === 1 ? '' : 's'} cleared by BLOWBAGETS. Picking one fills in its usual driver.`}
                </p>
              )}
            </div>
            <div>
              <label className="text-[11px] text-white/40 block mb-1">Driver</label>
              <DriverPicker
                ariaLabel="Driver"
                value={assignDriverId}
                disabled={assignBusy}
                scheduleDate={detail.schedule_date}
                onChange={onDriverChange}
                options={drivers.map((dr) => {
                  const driverId = dr.drivers?.driver_id ?? dr.user_id
                  // Picking a driver fills in their usual vehicle, so its
                  // coding day is worth seeing at this step too.
                  return companyOption(dr, codingOf(pairedPlateOf(driverId)) ? 'Usual vehicle coded' : null)
                })}
              />
              {/* The list is only ever the drivers who ticked THIS booking's day
                  on their own calendar, so an empty one means nobody offered to
                  work that day — not a bug, and not something to override here. */}
              <p className="text-[10px] text-white/35 mt-1">
                {drivers.length === 0
                  ? `No driver marked ${detail.schedule_date ?? 'this day'} as a day they can work.`
                  : `${drivers.length} driver${drivers.length === 1 ? '' : 's'} available on ${detail.schedule_date}.`}
              </p>
            </div>
            {rule.second !== 'hidden' && (
            <div>
              <label className="text-[11px] text-white/40 block mb-1">{secondDriverLabelText}</label>
              <DriverPicker
                ariaLabel="Second driver"
                placeholder="Select second driver"
                emptyLabel={rule.second === 'required' ? undefined : 'No second driver'}
                value={assignSecondDriverId}
                disabled={assignBusy}
                scheduleDate={detail.schedule_date}
                onChange={onSecondDriverChange}
                options={drivers
                  .filter((dr) => (dr.drivers?.driver_id ?? dr.user_id) !== assignDriverId)
                  .map((dr) => companyOption(dr, null))}
              />
              <p className="text-[10px] text-white/35 mt-1 leading-snug">{SECOND_DRIVER_HINT}</p>
            </div>
            )}
            {helperField}
          </div>
        )}

        {selectedCoding && <CodingNotice flag={selectedCoding} plate={selectedPlate!} />}
      </CrewPickerDialog>
    </>
  )
}

/**
 * The pop-up the crew is chosen in. Wider than ReusableModal, which is sized for
 * a yes/no question, because it holds the vehicle cards.
 *
 * Fixed size (user 2026-12-01): it does not grow or shrink as its content
 * changes (a tab, the vendor list, a notice appearing); the middle scrolls.
 */
function CrewPickerDialog({
  open, busy, title, subtitle, onClose, footer, children,
}: {
  open:     boolean
  busy:     boolean
  title:    string
  subtitle: string
  onClose:  () => void
  footer:   ReactNode
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy, onClose])
  useBodyScrollLock(open)

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="crew-picker-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={busy ? undefined : onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="crew-picker-title"
          className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.6)' }}
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="relative flex flex-col overflow-hidden w-full sm:max-w-2xl h-[90dvh] max-h-[90dvh] sm:h-[min(52rem,90dvh)]
                       rounded-t-[18px] sm:rounded-[18px] border border-white/[0.08] bg-[#232323]"
          >
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-5 pt-4 pb-3 border-b border-white/[0.06]">
              <div className="min-w-0">
                <h2 id="crew-picker-title" className="text-base font-bold text-white">{title}</h2>
                {subtitle && <p className="text-[11px] text-white/40 mt-0.5 truncate">{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                aria-label="Close"
                className="shrink-0 p-1 rounded-md text-white/45 hover:text-white transition-colors disabled:opacity-40"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 sm:px-5 py-4 space-y-3">
              {children}
            </div>
            <div className="shrink-0 px-4 sm:px-5 py-3 border-t border-white/[0.06]">
              {footer}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/**
 * The vehicle on (or about to go on) this booking is coded that day somewhere
 * the route goes. Informational: the operator may still assign it — a run
 * planned between the coding windows is fine, holidays suspend coding, and
 * some vehicles are exempt.
 */
function CodingNotice({ flag, plate }: { flag: CodingFlag; plate: string }) {
  return (
    <div
      className="rounded-lg border px-2.5 py-2 flex items-start gap-2"
      style={{ borderColor: 'rgba(255,122,48,0.35)', background: 'rgba(255,122,48,0.10)' }}
    >
      <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-400" />
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-semibold text-amber-300">
          Number coding: {plate} is coded on {flag.day}
        </p>
        <p className="text-[11px] text-white/65 leading-snug">
          Plate ends in {flag.digit}, and the route goes through {flag.cities.join(', ')}.
          Coding hours: {flag.hours}.
          {flag.callTimeCoded && ' The call time falls inside the coding hours.'}
        </p>
        <p className="text-[10px] text-white/35 leading-snug">
          Not enforced on public holidays. Some cities set their own hours.
        </p>
      </div>
    </div>
  )
}

// Read-only view of a BLOWBAGETS inspection that was recorded against the booking
// itself, back when the fleet manager reviewed each booking before dispatch.
// Inspections now belong to the vehicle (Vehicle Management), so this only ever
// renders for bookings created before that change.
function BlowbagetsRecord({ check }: { check: BlowbagetsCheck }) {
  const failed = BLOWBAGETS_ITEMS.filter((it) => !check.items[it.key])
  const when = (() => {
    const d = new Date(check.checked_at)
    return Number.isNaN(d.getTime()) ? check.checked_at : d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  })()

  return (
    <div className="rounded-xl border border-white/[0.08] p-3 space-y-2.5 bg-black/20">
      <div className="flex items-center gap-2">
        <ClipboardCheck size={14} className="text-[var(--color-cyan)]" />
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-white/40">
          BLOWBAGETS inspection recorded
        </h3>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {BLOWBAGETS_ITEMS.map((it) => {
          const on = !!check.items[it.key]
          return (
            <Tip label={`${it.label} — ${on ? 'passed' : 'failed'}`} key={it.key}><span
              className="inline-flex items-center gap-1 text-[11px] font-bold px-1.5 py-0.5 rounded-md border"
              style={
                on
                  ? { color: 'var(--color-cyan)', borderColor: 'rgba(77,249,237,0.35)', background: 'rgba(77,249,237,0.10)' }
                  : { color: '#f62626', borderColor: 'rgba(246,38,38,0.35)', background: 'rgba(246,38,38,0.10)' }
              }
            >
              {on ? <Check size={11} strokeWidth={3} /> : <X size={11} strokeWidth={3} />}
              {it.label}
            </span></Tip>
          )
        })}
      </div>

      {failed.length > 0 && (
        <p className="text-[11px] text-[#f62626]/90 leading-snug">
          {failed.length} item{failed.length > 1 ? 's' : ''} failed: {failed.map((f) => f.label).join(', ')}
        </p>
      )}
      <p className="text-[10px] text-white/35">Checked {when}</p>
    </div>
  )
}

function TransactionDocs({ docs }: { docs: string[] }) {
  return (
    <section data-jump="Transaction Documents">
      <SectionHeading tone="bright" icon={<History size={18} strokeWidth={2} />}>Transaction Documents</SectionHeading>
      {docs.length === 0 ? (
        <p className="text-sm text-white/40">No documents attached.</p>
      ) : (
        <ul className="space-y-2">
          {docs.map((url, i) => (
            <li key={url}>
              <DocumentRow url={url} filename={fileNameFromUrl(url) || `Document ${i + 1}`} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface BookingManagementViewProps {
  roleView?: BookingRoleView
}

// Reads the ?booking=<code> deep-link (a notification tap; older links
// carry the id) and opens that booking's detail once. Isolated so
// useSearchParams sits under its own Suspense boundary, as this view has
// several role-specific page entry points.
function BookingDeepLink({ onFocus }: { onFocus: (id: string) => void }) {
  const searchParams = useSearchParams()
  const focusBookingId = useResolvedBookingKey(searchParams.get('booking'))
  const autoOpenedRef = useRef<string | null>(null)
  useEffect(() => {
    if (focusBookingId && autoOpenedRef.current !== focusBookingId) {
      autoOpenedRef.current = focusBookingId
      onFocus(focusBookingId)
    }
  }, [focusBookingId, onFocus])
  return null
}

export default function BookingManagementView({ roleView = 'admin' }: BookingManagementViewProps = {}) {
  // 10 rows on phones, 20 from tablet up (lib/hooks/useTablePageSize).
  const PAGE_SIZE = useTablePageSize()
  const forcedStatus = ROLE_FORCED_STATUS[roleView]
  const hidePending  = !!ROLE_HIDE_PENDING[roleView]

  const actsAsGm    = roleView === 'general_manager'
  const [rawBookings, setRawBookings] = useState<Record<string, unknown>[]>([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError]     = useState<string | null>(null)
  const [listMeta, setListMeta]       = useState<{
    total: number
    totalPages: number
    statusCounts: Record<string, number>
  } | null>(null)

  // Booking-management tier for this user (full access in the admin shell unless
  // restricted). Write controls below are shown DISABLED when the user can't edit.
  const { canEdit } = useModuleAccess()

  const [search, setSearch]               = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter]   = useState<string>('all')
  const [page, setPage]                   = useState(0)

  const [selectedId, setSelectedId]       = useState<string | null>(null)
  // For async callbacks: is this booking still the one open when they land?
  const selectedIdRef = useRef<string | null>(null)
  selectedIdRef.current = selectedId
  const [detail, setDetail]               = useState<BookingDetail | null>(null)
  // review_version when this booking was opened (see changedSinceOpened).
  const [openedVersion, setOpenedVersion] = useState<number | null>(null)
  /** The side panel's scroll area, for the next-card arrow. */
  const panelScrollRef = useRef<HTMLDivElement>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError]     = useState<string | null>(null)

  const [pendingStatus, setPendingStatus] = useState(false)
  const [destBusyId, setDestBusyId]       = useState<string | null>(null)

  const [deleteAskId, setDeleteAskId]     = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy]       = useState(false)
  const [approveModalOpen, setApproveModalOpen] = useState(false)
  const [rejectModalOpen, setRejectModalOpen]   = useState(false)
  // The parts the client has to correct, ticked in the reject pop-up.
  const [rejectFields, setRejectFields]         = useState<RejectionField[]>([])
  const [pendingReject, setPendingReject]       = useState(false)

  const [drivers, setDrivers]             = useState<DriverUser[]>([])
  const [trucks, setTrucks]               = useState<TruckType[]>([])
  const [allAssignments, setAllAssignments] = useState<AssignmentRecord[]>([])
  const [assignDriverId, setAssignDriverId] = useState<string>('')
  // Optional second company driver ('' for none).
  const [assignSecondDriverId, setAssignSecondDriverId] = useState<string>('')

  // Picking the second driver as the main one (directly, or through a vehicle's
  // usual driver) leaves no second driver rather than the same person twice.
  useEffect(() => {
    if (assignSecondDriverId && assignSecondDriverId === assignDriverId) setAssignSecondDriverId('')
  }, [assignDriverId, assignSecondDriverId])
  const [assignTruckId, setAssignTruckId]   = useState<string>('')
  // Optional helper on a short route, by name ('' for none).
  const [assignHelperName, setAssignHelperName] = useState<string>('')
  // Why an assigned crew is being changed (2026-11-21, like Bringg's reassign
  // reason). Asked in the confirmation only when the booking already has a crew
  // and the pick changes it; the server requires it too.
  const [assignReason, setAssignReason] = useState('')
  const [assignReasonError, setAssignReasonError] = useState<string | null>(null)
  // The open booking's road distance. Read when the crew pop-up opens (cached
  // server-side), since it decides second driver vs helper.
  const [routeDistance, setRouteDistance]   = useState<RouteDistance | null>(null)
  const [routeLoading, setRouteLoading]     = useState(false)
  const [assignBusy, setAssignBusy]         = useState(false)
  // Assigning (or changing) the crew asks Yes / No before it saves.
  const [confirmAssign, setConfirmAssign]   = useState(false)
  // The "Choose vehicle and driver" pop-up is open. Closed on a successful
  // assign; cancelling it puts back what is on the booking.
  const [assignEditMode, setAssignEditMode] = useState(false)
  // "Upload Proof of Delivery" on a drop-off / "Upload Proof of Pickup" on a
  // run's pickup (Proof missing): which one.
  const [proofUploadFor, setProofUploadFor] = useState<{ kind: 'dropoff' | 'pickup'; id: string } | null>(null)
  // Bumped to remount TripPlanner when the booking changed under us.
  const [plannerTick, setPlannerTick]       = useState(0)

  // Vendor-supplied crew: a registered vendor driver plus a typed vehicle,
  // snapshotted onto the delivery.
  const [assignVendorMode, setAssignVendorMode] = useState(false)
  const [vendorForm, setVendorForm]             = useState<VendorAssignForm>(emptyVendorForm)
  const [vendorDrivers, setVendorDrivers]       = useState<VendorDriverUser[]>([])
  const [vendorDriversLoading, setVendorDriversLoading] = useState(false)

  // The crew picks as the "Choose vehicle and driver" pop-up opened: closing it
  // after a change asks first (user 2026-11-27). Assign already asks Yes / No.
  const crewNow = JSON.stringify([assignDriverId, assignTruckId, assignSecondDriverId, assignHelperName, assignVendorMode, vendorForm])
  const [crewStart, setCrewStart] = useState('')
  const crewGuard = useFormGuard(assignEditMode && crewNow !== crewStart)

  // Why the picked company vehicle may not take the load. The assign
  // confirmation lists these, so the warning comes before the save rather than
  // as a toast after it. A vendor vehicle has no capacity on file to judge by.
  const assignFitProblems = useMemo(() => {
    if (assignVendorMode || !detail || !assignTruckId) return []
    const truck = trucks.find((t) => t.truck_id === assignTruckId)
    return truck ? fitProblems(truck, cargoSummaryFromBooking(detail)) : []
  }, [assignVendorMode, detail, assignTruckId, trucks])

  // Read fresh each time the vendor picker is opened, so a driver just added in
  // User Management (or one whose access was just revoked) is reflected.
  useEffect(() => {
    if (!assignEditMode || !assignVendorMode) return
    let cancelled = false
    setVendorDriversLoading(true)
    externalDriverService.list()
      .then((rows) => { if (!cancelled) setVendorDrivers(rows) })
      .catch((e) => {
        if (!cancelled) appToast.error(getApiErrorMessage(e, 'Could not load vendor drivers.'), { action: 'vendor-drivers' })
      })
      .finally(() => { if (!cancelled) setVendorDriversLoading(false) })
    return () => { cancelled = true }
  }, [assignEditMode, assignVendorMode])

  const [committedAssignment, setCommittedAssignment] = useState<{
    driverId: string
    truckId: string
    secondDriverId?: string
    helperName?: string
  }>({ driverId: '', truckId: '' })

  // Measured each time the pop-up opens: a stop may have moved since.
  useEffect(() => {
    if (!assignEditMode || !selectedId) return
    let cancelled = false
    setRouteLoading(true)
    setRouteDistance(null)
    assignmentService.getRouteDistance(selectedId)
      .then((r) => { if (!cancelled) setRouteDistance(r) })
      .catch(() => { if (!cancelled) setRouteDistance(null) })
      .finally(() => { if (!cancelled) setRouteLoading(false) })
    return () => { cancelled = true }
  }, [assignEditMode, selectedId])

  useEffect(() => {
    // The fleet and assignment lists are large; show the last copy at once on
    // a return visit and re-read both behind it.
    const cachedTrucks = cachedData<TruckType[]>(['page', 'booking-management|trucks'])
    const cachedAssign = cachedData<AssignmentRecord[]>(['page', 'booking-management|assignments'])
    if (cachedTrucks) setTrucks(cachedTrucks)
    if (cachedAssign) setAllAssignments(cachedAssign)
    void Promise.all([
      adminFetchTrucks()
        .then((t) => { storeData(['page', 'booking-management|trucks'], t); setTrucks(t) })
        .catch(() => { if (!cachedTrucks) setTrucks([]) }),
      assignmentService.getAll()
        .then((a) => { storeData(['page', 'booking-management|assignments'], a); setAllAssignments(a) })
        .catch(() => { if (!cachedAssign) setAllAssignments([]) }),
    ])
  }, [])

  // Which drivers can be crewed depends on the day the booking runs — each
  // driver ticks the days they can work, and those days are the whole of their
  // opt-in. So the roster is re-read per booking rather than fetched once: a
  // single list cannot be right for two bookings on different days.
  const scheduleDay = detail?.schedule_date?.slice(0, 10) ?? null

  const reloadAssignableDrivers = useCallback(
    async (signal?: { cancelled: boolean }) => {
      if (!scheduleDay) { setDrivers([]); return }
      try {
        const rows = await driverService.getAssignable(
          scheduleDay,
          [committedAssignment.driverId, committedAssignment.secondDriverId],
        )
        if (!signal?.cancelled) setDrivers(rows)
      } catch {
        if (!signal?.cancelled) setDrivers([])
      }
    },
    [scheduleDay, committedAssignment.driverId, committedAssignment.secondDriverId],
  )

  useEffect(() => {
    const signal = { cancelled: false }
    void reloadAssignableDrivers(signal)
    return () => { signal.cancelled = true }
  }, [reloadAssignableDrivers])

  // A driver ticking a day changes who operations may pick, and the operator is
  // usually already sitting on the booking when it happens. The driver app
  // pushes on `fleet:availability`; the signal only says "the pool moved", so we
  // re-ask the API rather than patching the list from the payload — the server
  // also applies the status and unreturned-vehicle gates, which this component
  // has no way to evaluate.
  useEffect(() => {
    if (!scheduleDay) return

    // Shared, ref-counted channel (sharedBroadcast).
    return subscribeBroadcast('fleet:availability', {
      driver_availability_changed: (payload) => {
        // A write only ever rewrites one month, so a booking scheduled outside
        // it cannot have been affected.
        const month = (payload as { month?: string })?.month
        if (month && month !== scheduleDay.slice(0, 7)) return
        void reloadAssignableDrivers()
      },
    })
  }, [scheduleDay, reloadAssignableDrivers])

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 350)
    return () => window.clearTimeout(t)
  }, [search])

  const [dateRange, setDateRange] = useState<DateRange | null>(null)

  // The Order toggle: newest first (the Pending queue: oldest first), flipped.

  const [reverse, setReverse] = useState(false)

  const loadPage = useCallback(async (quiet = false) => {
    const query = {
      page:   page + 1,
      limit:  PAGE_SIZE,
      status: forcedStatus ?? statusFilter,
      search: debouncedSearch,
      dateFrom: dateRange?.from,
      dateTo:   dateRange?.to,
      ...reverseParam(reverse),
    }
    type PageRes = Awaited<ReturnType<typeof bookingService.fetchBookingsAdminPaginated>>
    const cacheKey = `booking-management|${JSON.stringify(query)}`
    const apply = (res: PageRes) => {
      setRawBookings(res.rows)
      setListMeta({
        total:        res.meta.total,
        totalPages:   res.meta.totalPages,
        statusCounts: res.meta.statusCounts,
      })
    }
    // Coming back to this page (or a page seen before): show the last answer
    // at once and re-read quietly behind it.
    const cached = quiet ? undefined : cachedData<PageRes>(['page', cacheKey])
    if (cached) { apply(cached); quiet = true; setListLoading(false) }
    try {
      if (!quiet) setListLoading(true)
      setListError(null)
      const res = await bookingService.fetchBookingsAdminPaginated(query)
      storeData(['page', cacheKey], res)
      apply(res)
      if (res.meta.totalPages >= 1 && page > res.meta.totalPages - 1) {
        setPage(res.meta.totalPages - 1)
      }
    } catch (e) {
      if (!quiet) setListError(getApiErrorMessage(e, 'Request failed. Please try again.'))
    } finally {
      if (!quiet) setListLoading(false)
    }
  }, [page, statusFilter, debouncedSearch, dateRange, PAGE_SIZE, reverse])

  useEffect(() => { void loadPage() }, [loadPage])

  // Live: the list and the crew pickers follow bookings and vehicles as they
  // change. The OPEN booking is deliberately not reloaded here — someone may be
  // mid-edit; its record lock's onStale already handles a change underneath.
  useLiveTable(['live:bookings'], () => {
    void loadPage(true)
    assignmentService.getAll().then(setAllAssignments).catch(() => {})
    // The exceptions are what the DRIVER does to the booking open here, which
    // decides what the office may do with it: pressing Start Navigation ends
    // re-assigning (a picker left open must not stay offering it), and pausing
    // or resuming opens and closes replacing the crew. Re-read it when either
    // moved, and say why the picker closed.
    //
    // Any other change (approval, call time, delay, a client edit or
    // confirmation, a problem reported, someone else assigning) refreshes the
    // open booking quietly (user 2026-11-12: every side panel live). Child rows
    // signal their own id, not the booking's, so it re-reads on every signal.
    // The driver/vehicle choice being made is left alone unless the saved
    // assignment itself changed and nobody is editing it.
    const openId = selectedId
    if (openId && detail) {
      const wasStatus = detail.status
      const wasPaused = (detail as { paused_at?: string | null }).paused_at ?? null
      const live      = ['approved', 'assigned', 'in_transit'].includes(String(wasStatus))
      void Promise.allSettled([
        bookingService.getBookingById(openId),
        assignmentService.getByBookingId(openId),
      ]).then(([bookingResp, assignmentResp]) => {
        if (selectedIdRef.current !== openId || bookingResp.status !== 'fulfilled' || !bookingResp.value) return
        const now = bookingResp.value as BookingDetail & { paused_at?: string | null }
        if (live && (now.status !== wasStatus || (now.paused_at ?? null) !== wasPaused)) {
          void refreshDetail(openId)
          if (now.status === 'in_transit' && wasStatus !== 'in_transit') {
            const ref = now.reference_number ?? detail.reference_number
            appToast.info(`The driver has started ${ref ? `delivery ${ref}` : 'this delivery'}. The driver and vehicle can no longer be changed.`, {
              action: 'assign', entityId: openId,
            })
          }
          return
        }
        setDetail(now)
        const rec = assignmentResp.status === 'fulfilled' ? assignmentResp.value as { driver_id?: string | null; truck_id?: string | null } | undefined : undefined
        const moved = !!rec && ((rec.driver_id ?? '') !== committedAssignment.driverId || (rec.truck_id ?? '') !== committedAssignment.truckId)
        if (moved && !assignEditMode) restoreAssignment(now, rec)
      })
    }
  })
  useLiveTable(['live:trucks'], () => {
    adminFetchTrucks().then(setTrucks).catch(() => {})
    // A vehicle's status is what flags a booking whose vehicle was pulled.
    assignmentService.getAll().then(setAllAssignments).catch(() => {})
  })

  const listRows  = useMemo(() => {
    const rows = toRows(rawBookings)
    return hidePending ? rows.filter((r) => normalizeBookingStatus(r.status) !== 'pending') : rows
  }, [rawBookings, hidePending])
  const pageCount = Math.max(1, listMeta?.totalPages ?? 1)
  const pageSafe  = Math.min(page, pageCount - 1)
  const totalRows = listMeta?.total ?? 0

  // Crew tied up on another booking that is still live. This reads the BOOKING's
  // status, not the delivery's: the delivery row is a second copy of the same
  // fact and used to be left behind when a booking finished, which quietly held
  // a free driver out of every dropdown with nothing on screen to explain it.
  const busyElsewhere = useMemo(
    () =>
      allAssignments.filter((a) => {
        if (a.booking_id === selectedId) return false
        const bookingStatus = a.bookings?.status
        if (!bookingStatus) return false
        if (bookingStatus === 'cancelled') return false
        // A completed booking still holds its crew until the vehicle is
        // confirmed back in the 8338 lot — the cargo being off the truck does
        // not put the truck in the yard. The server refuses these assignments
        // either way; this keeps the dropdowns from offering them first.
        if (bookingStatus === 'delivered' || bookingStatus === 'completed' || bookingStatus === 'failed') return !a.bookings?.fleet_return_at
        return true
      }),
    [allAssignments, selectedId],
  )

  const busyDriverIds = useMemo(
    () => new Set(
      busyElsewhere.flatMap((a) => [a.driver_id, a.second_driver?.driver_id]).filter(Boolean) as string[],
    ),
    [busyElsewhere],
  )

  // Bookings whose vehicle was taken out of service after it was assigned.
  const pulledByBooking = useMemo(() => {
    const byId = new Map<string, { plate: string; status: string }>()
    for (const a of allAssignments) {
      const pulled = outOfServiceVehicle(a)
      if (pulled) byId.set(a.booking_id, pulled)
    }
    return byId
  }, [allAssignments])

  const busyTruckIds = useMemo(
    () => new Set(busyElsewhere.map((a) => a.truck_id).filter(Boolean) as string[]),
    [busyElsewhere],
  )

  // `drivers` is already scoped to this booking's day by the server — it holds
  // only those who ticked it on their calendar and are not otherwise stopped.
  // All that is left is to drop anyone tied up on another live booking.
  const availableDrivers = useMemo(
    () =>
      drivers.filter((dr) => {
        const id = dr.drivers?.driver_id ?? dr.user_id
        if (id === assignDriverId || id === assignSecondDriverId) return true
        return !busyDriverIds.has(id)
      }),
    [drivers, busyDriverIds, assignDriverId, assignSecondDriverId],
  )

  // Only vehicles whose most recent BLOWBAGETS inspection passed can be picked.
  // The vehicle already on this booking stays listed for the same reason.
  const availableTrucks = useMemo(
    () =>
      trucks.filter((t) => {
        // Taken out of service: gone from the choices, even the one already on
        // this booking — the server refuses it, and keeping its card would
        // invite a save that cannot succeed. Live: the Fleet Manager's change
        // arrives on live:trucks and drops it from an open pop-up.
        if (isOutOfServiceStatus(t.status)) return false
        if (t.truck_id === assignTruckId) return true
        if (busyTruckIds.has(t.truck_id)) return false
        // BLOWBAGETS current, routine service not overdue, no return odometer
        // owed and registration valid on the delivery day — the same gates the
        // server's assertTruckAssignable applies.
        return isAssignable(t, scheduleDay)
      }),
    [trucks, busyTruckIds, assignTruckId, scheduleDay],
  )

  /**
   * Driver and vehicle, kept in step with the fleet's pairing.
   *
   * The decision itself lives in lib/crew-pairing so it can be tested without
   * rendering this screen; everything here is wiring. `pairFilled` travels with
   * the selection and records which field the SYSTEM filled — see that module
   * for why that distinction is the whole point.
   */
  const [pairFilled, setPairFilled] = useState<PairFilled>(null)

  // The selected vehicle was just pulled: clear the pick, so the pop-up asks for
  // another one instead of holding a choice it no longer shows.
  useEffect(() => {
    if (!assignTruckId) return
    const picked = trucks.find((t) => t.truck_id === assignTruckId)
    if (picked && isOutOfServiceStatus(picked.status)) {
      setAssignTruckId('')
      setPairFilled(null)
    }
  }, [trucks, assignTruckId])

  const pairedDriverOf = useCallback(
    (truckId: string) => trucks.find((t) => t.truck_id === truckId)?.assigned_driver_id ?? null,
    [trucks],
  )

  const pairedTruckOf = useCallback(
    (driverId: string) => trucks.find((t) => t.assigned_driver_id === driverId)?.truck_id ?? null,
    [trucks],
  )

  // "Pickable" is exactly "in the dropdown", which is already filtered by the
  // calendar, the fleet return and BLOWBAGETS.
  const truckPickable  = useCallback(
    (id: string) => availableTrucks.some((t) => t.truck_id === id),
    [availableTrucks],
  )
  const driverPickable = useCallback(
    (id: string) => availableDrivers.some((d) => (d.drivers?.driver_id ?? d.user_id) === id),
    [availableDrivers],
  )

  const applyCrew = useCallback((next: CrewSelection) => {
    setAssignDriverId(next.driverId)
    setAssignTruckId(next.truckId)
    setPairFilled(next.filled)
  }, [])

  const handleDriverChange = useCallback((driverId: string) => {
    applyCrew(pickDriver(
      { driverId: assignDriverId, truckId: assignTruckId, filled: pairFilled },
      driverId, pairedTruckOf, truckPickable,
    ))
  }, [applyCrew, assignDriverId, assignTruckId, pairFilled, pairedTruckOf, truckPickable])

  const handleTruckChange = useCallback((truckId: string) => {
    applyCrew(pickTruck(
      { driverId: assignDriverId, truckId: assignTruckId, filled: pairFilled },
      truckId, pairedDriverOf, driverPickable,
    ))
  }, [applyCrew, assignDriverId, assignTruckId, pairFilled, pairedDriverOf, driverPickable])

  const restoreAssignment = useCallback((detail: BookingDetail, assignment?: AssignmentRecord | { driver_id?: string | null; truck_id?: string | null }) => {
    const record = assignment as AssignmentRecord | undefined
    const isVendor = record?.is_vendor_supplied === true
    setAssignVendorMode(isVendor)
    setVendorForm(isVendor ? {
      vendor_driver_user_id: record?.vendor_driver_user_id ?? '',
      second_vendor_driver_user_id: record?.second_driver?.users?.user_id ?? '',
      vendor_vehicle_plate:  formatPlateNumber(record?.vendor_vehicle_plate ?? ''),
      vendor_vehicle_type:   record?.vendor_vehicle_type   ?? '',
      vendor_driver_name:    record?.vendor_driver_name    ?? '',
      vendor_name:           record?.vendor_name           ?? '',
    } : emptyVendorForm)

    const fallback = getPrefillFromBookingDetail(detail, trucks)
    const ids = {
      driverId: (isVendor ? '' : assignment?.driver_id) ?? fallback.driverId,
      truckId:  (isVendor ? '' : assignment?.truck_id)  ?? fallback.truckId,
      secondDriverId: isVendor ? '' : record?.second_driver?.driver_id ?? '',
      helperName: record?.helper_name ?? '',
    }
    setAssignDriverId(ids.driverId)
    setAssignSecondDriverId(ids.secondDriverId)
    setAssignHelperName(ids.helperName)
    setAssignTruckId(ids.truckId)
    // These came off the booking, not out of the pairing, so nothing here may be
    // moved or cleared by a later change to the other field.
    setPairFilled(null)
    setCommittedAssignment(ids)
  }, [trucks])

  const openDetail = useCallback(async (bookingId: string) => {
    setSelectedId(bookingId)
    setDetail(null)
    setDetailError(null)
    setDeleteAskId(null)
    setApproveModalOpen(false)
    setRejectModalOpen(false)
    setAssignDriverId('')
    setAssignSecondDriverId('')
    setAssignHelperName('')
    setAssignTruckId('')
    setPairFilled(null)
    setAssignVendorMode(false)
    setVendorForm(emptyVendorForm)
    setAssignEditMode(false)
    try {
      setDetailLoading(true)
      const [bookingResp, assignmentResp] = await Promise.allSettled([
        bookingService.getBookingById(bookingId),
        assignmentService.getByBookingId(bookingId),
      ])

      if (bookingResp.status !== 'fulfilled') throw bookingResp.reason

      const d = bookingResp.value as BookingDetail
      setDetail(d)
      // The version first seen: a later in-place reload with a higher one while
      // still pending means the client changed it under this approver.
      setOpenedVersion((d as DetailWithExtra).review_version ?? null)

      if (assignmentResp.status === 'fulfilled') {
        restoreAssignment(d, assignmentResp.value)
      } else {
        restoreAssignment(d)
      }
    } catch (e) {
      setDetailError(getApiErrorMessage(e, 'Request failed. Please try again.'))
    } finally {
      setDetailLoading(false)
    }
  }, [restoreAssignment])

  // The open booking's file links expire; swap in fresh ones without touching
  // anything someone may be editing.
  useSignedLinkRefresh(detail, () => {
    const id = selectedIdRef.current
    if (!id) return
    bookingService.getBookingById(id)
      .then((b) => { if (selectedIdRef.current === id) setDetail((prev) => (prev ? withFreshLinks(prev, b) : prev)) })
      .catch(() => {})
  })

  /**
   * Re-read the open booking in place — for when someone else changed it. Unlike
   * openDetail this keeps the panel up, so the edit lock is not dropped and
   * re-taken around the reload.
   */
  const refreshDetail = useCallback(async (bookingId: string) => {
    const [bookingResp, assignmentResp] = await Promise.allSettled([
      bookingService.getBookingById(bookingId),
      assignmentService.getByBookingId(bookingId),
    ])
    if (bookingResp.status !== 'fulfilled') return
    const d = bookingResp.value as BookingDetail
    setDetail(d)
    setAssignEditMode(false)
    restoreAssignment(d, assignmentResp.status === 'fulfilled' ? assignmentResp.value : undefined)
    setPlannerTick((n) => n + 1)
  }, [restoreAssignment])

  const closeDetail = useCallback(() => {
    setSelectedId(null)
    setDetail(null)
    setDetailError(null)
    setDeleteAskId(null)
    setApproveModalOpen(false)
    setRejectModalOpen(false)
    setAssignDriverId('')
    setAssignSecondDriverId('')
    setAssignHelperName('')
    setAssignTruckId('')
    setPairFilled(null)
    setAssignVendorMode(false)
    setVendorForm(emptyVendorForm)
    setAssignEditMode(false)
    setCommittedAssignment({ driverId: '', truckId: '' })
  }, [])

  const mergeListRow = useCallback((bookingId: string, patch: Partial<ListRow>) => {
    setRawBookings((prev) =>
      prev.map((b) => String(b.booking_id) !== bookingId ? b : { ...b, ...patch }),
    )
  }, [])

  const handleDestStatus = async (destinationId: string, status: DestinationDeliveryStatus) => {
    setDestBusyId(destinationId)
    try {
      const deliveredAt = status === 'delivered' ? nowDate().toISOString() : undefined
      await bookingService.updateDestinationStatus(destinationId, status, deliveredAt)
      if (selectedId) await openDetail(selectedId)
      await loadPage()
      appToast.success('Stop updated.', { action: 'dest-status', entityId: destinationId })
    } catch (e) {
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action: 'dest-status', entityId: destinationId })
    } finally {
      setDestBusyId(null)
    }
  }

  const handleDeleteDest = async () => {
    if (!deleteAskId) return
    setDeleteBusy(true)
    try {
      await bookingService.deleteDestinationAdmin(deleteAskId)
      setDeleteAskId(null)
      if (selectedId) await openDetail(selectedId)
      await loadPage()
      appToast.success('Stop removed.', { action: 'dest-delete', entityId: deleteAskId })
    } catch (e) {
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action: 'dest-delete', entityId: deleteAskId ?? '' })
    } finally {
      setDeleteBusy(false)
    }
  }

  const handleAssign = async () => {
    if (!selectedId) return
    if (assignVendorMode) {
      if (!vendorForm.vendor_driver_user_id) return
      const plateMsg = plateError(vendorForm.vendor_vehicle_plate)
      if (plateMsg) { appToast.error(plateMsg); return }
      if (!vendorForm.vendor_vehicle_type.trim()) { appToast.error('Choose the vehicle type'); return }
    } else if (!assignDriverId || !assignTruckId) {
      return
    }
    // Only what the route allows goes out: a short route sends no second driver,
    // a long one no helper, so a value left in a hidden field is never saved.
    const rule       = crewRule(routeDistance)
    const keepSecond = rule.second !== 'hidden'
    const helperName = rule.helper ? assignHelperName.trim() || null : null
    // The confirmation already showed these, so the reply's warning needs no toast.
    const warnedBeforeSave = assignFitProblems.length > 0
    const changeReason = crewChangeNeedsReason() ? assignReason.trim() : null
    setAssignBusy(true)
    try {
      const result = assignVendorMode
        ? await assignmentService.assignBooking(selectedId, {
            is_vendor_supplied:    true,
            vendor_driver_user_id: vendorForm.vendor_driver_user_id,
            vendor_vehicle_plate:  vendorForm.vendor_vehicle_plate.trim(),
            vendor_vehicle_type:   vendorForm.vendor_vehicle_type.trim(),
            second_vendor_driver_user_id: keepSecond ? vendorForm.second_vendor_driver_user_id || null : null,
            helper_name:           helperName,
            change_reason:         changeReason,
          })
        : await assignmentService.assignBooking(selectedId, {
            driver_id: assignDriverId,
            truck_id:  assignTruckId,
            second_driver_id: keepSecond ? assignSecondDriverId || null : null,
            helper_name:      helperName,
            change_reason:    changeReason,
          })
      setCommittedAssignment({
        driverId:       assignDriverId,
        truckId:        assignTruckId,
        secondDriverId: keepSecond ? assignSecondDriverId : '',
        helperName:     helperName ?? '',
      })
      setAssignEditMode(false)
      setAssignReason('')
      await openDetail(selectedId)
      await loadPage()
      assignmentService.getAll().then(setAllAssignments).catch(() => null)
      // The assignment stands either way — operations may know something the
      // recorded figures do not — but an overloaded vehicle must not go by
      // silently. It is on the audit log too. The toast is only the fallback for
      // a problem the confirmation could not see (the server also measures each
      // cargo line against the bed).
      const warning = result?.capacity_warning
      if (warning?.reasons?.length && !warnedBeforeSave) {
        appToast.warn(
          `Assigned, but this vehicle may not fit the load. ${warning.reasons[0]}`,
          { action: 'assign', entityId: selectedId },
        )
      } else {
        appToast.success('Driver and vehicle assigned.', { action: 'assign', entityId: selectedId })
      }
    } catch (e) {
      const message = getApiErrorMessage(e, 'Request failed. Please try again.')
      appToast.error(message, { action: 'assign', entityId: selectedId })
      // The driver started first: show the booking as it now stands.
      if (/already started/i.test(message)) void refreshDetail(selectedId)
    } finally {
      setAssignBusy(false)
    }
  }

  /**
   * A decision failed. When the server refused it because the booking moved
   * (409: the client changed it after this screen loaded it, or someone else
   * decided first), show the booking as it now stands so the approver decides
   * on what is really there.
   */
  const afterDecisionError = (e: unknown, action: string) => {
    appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action, entityId: selectedId ?? undefined })
    if (selectedId && isAxiosError(e) && e.response?.status === 409) {
      void refreshDetail(selectedId)
      void loadPage(true)
    }
  }

  const handleApprove = async (remarks: string) => {
    if (!selectedId || !detail) return
    setApproveModalOpen(false)
    setPendingStatus(true)
    try {
      await bookingService.updateBookingStatusAdmin(selectedId, 'approved', undefined, remarks, d?.review_version)
      mergeListRow(selectedId, { status: 'approved' })
      // Re-read: the decision moved the booking's version on the server.
      await refreshDetail(selectedId)
      appToast.success('Booking approved.', { action: 'booking-status', entityId: selectedId })
    } catch (e) {
      afterDecisionError(e, 'booking-status')
    } finally {
      setPendingStatus(false)
    }
  }

  const handleReject = async (remarks: string) => {
    if (!selectedId || !detail) return
    setRejectModalOpen(false)
    setPendingReject(true)
    try {
      // The administrator's own decision: their remarks are stored on the
      // booking and sent to the client, and the record shows they made the call
      // (not the GM, who may never have seen it).
      await bookingService.updateBookingStatusAdmin(selectedId, 'cancelled', remarks, undefined, d?.review_version, rejectFields)
      mergeListRow(selectedId, { status: 'cancelled' })
      await refreshDetail(selectedId)
      appToast.success('Booking rejected.', { action: 'booking-status', entityId: selectedId })
    } catch (e) {
      afterDecisionError(e, 'booking-status')
    } finally {
      setPendingReject(false)
    }
  }

  const refreshAfterAction = useCallback(async () => {
    if (selectedId) await openDetail(selectedId)
    await loadPage()
  }, [selectedId, openDetail, loadPage])

  // The GM decision — the single approval gate. Approving routes the booking to
  // operations; rejecting cancels it and sends the remarks to the client. The
  const handleGmReview = async (decision: 'approved' | 'rejected', remarks: string) => {
    if (!selectedId) return
    if (decision === 'approved') setPendingStatus(true); else setPendingReject(true)
    try {
      // The version this screen shows: refused (409) if the client changed the
      // booking after it loaded.
      const expected_version = d?.review_version ?? undefined
      await bookingService.gmReview(selectedId, decision === 'approved'
        ? { gm_status: decision, approval_remarks: remarks, expected_version }
        : { gm_status: decision, rejection_reason: remarks, rejection_fields: rejectFields, expected_version })
      await refreshAfterAction()
      appToast.success(decision === 'approved' ? 'Approved — sent to the Operations Manager.' : 'Booking rejected.', { action: 'gm-review', entityId: selectedId })
    } catch (e) {
      afterDecisionError(e, 'gm-review')
    } finally {
      setPendingStatus(false); setPendingReject(false)
    }
  }

  // Dispatch the generic Approve/Reject modals to the right stage. Both run from
  // a click, so `decidesGmStage` below is already initialised by then.
  const confirmApprove = (remarks: string) => {
    setApproveModalOpen(false)
    if (decidesGmStage) return void handleGmReview('approved', remarks)
    return void handleApprove(remarks)
  }
  const confirmReject = (remarks: string) => {
    setRejectModalOpen(false)
    if (decidesGmStage) return void handleGmReview('rejected', remarks)
    return void handleReject(remarks)
  }

  const statusCounts = listMeta?.statusCounts ?? { all: 0 }

  const selectClass =
    'w-full rounded-lg border border-white/10 bg-[#1a1a1a] text-sm text-white px-3 py-2.5 outline-none focus:border-[var(--color-cyan)]/50 disabled:opacity-50'

  const deleteAskAddress = useMemo(() => {
    if (!deleteAskId || !detail) return ''
    return detail.booking_destinations?.find((d) => d.destination_id === deleteAskId)?.address ?? ''
  }, [deleteAskId, detail])

  const docCount = ((detail as DetailWithExtra | null)?.transaction_documents?.length) ?? 0
  const d        = detail as DetailWithExtra | null
  const cargoItems: CargoItem[] = d?.booking_cargo_items ?? []
  const cargoPieces = cargoItems.reduce((n, i) => n + (i.quantity ?? 0), 0)
  const sortedStops = (detail?.booking_destinations ?? [])
    .slice()
    .sort((a, b) => a.sequence_order - b.sequence_order)
  const stopCount = sortedStops.length
  // "Cargo 2 (drop off 1)": each line names the stop it goes to, numbered as listed.
  const stopNumberById = new Map(sortedStops.map((s, i) => [s.destination_id, i + 1]))

  /**
   * Whether this user's Approve/Reject acts on the GM stage specifically.
   *
   * The administrator deliberately does NOT: in a small operation they approve
   * or reject a booking on their own authority, without the GM being involved at
   * all. Routing them through the GM endpoint would stamp `gm_status` and tell
   * the client "rejected by the general manager" for a decision the GM never
   * made, so the admin keeps the status endpoint — which now carries their
   * remarks and records them as the decision-maker.
   */
  const decidesGmStage = actsAsGm

  // Approve/reject is shown to whoever holds the GM authority on a booking that
  // is still awaiting a decision, and to admins on the top-level status control.
  // The client changed the booking after this approver opened it (the panel
  // reloaded it in place). Only while it still waits for a decision: a decision
  // moves the version too, and then there is nothing left to warn about.
  const changedSinceOpened = !!d && normalizeBookingStatus(d.status) === 'pending' &&
    openedVersion != null && (d.review_version ?? 0) > openedVersion
  const showStageActions = !!detail && (
    (roleView === 'admin' && normalizeBookingStatus(detail.status) === 'pending') ||
    (actsAsGm && d?.gm_status === 'pending')
  )
  const showAssignment = !!detail &&
    (roleView === 'admin' || roleView === 'operations_manager') &&
    (normalizeBookingStatus(detail.status) === 'approved' || normalizeBookingStatus(detail.status) === 'assigned')

  /**
   * The trip planner appears once a vehicle is actually on the booking, and
   * stays visible for the rest of the job.
   *
   * Not on `approved`: the whole question is how many times THIS truck has to go
   * back and forth, which cannot be answered before one is chosen. And not
   * hidden again once the run starts — the panel is where operations reads the
   * per-run proof of pickup, which only exists after the driver is moving.
   */
  // The assigned vehicle's limits, for the planner's per-trip warning.
  const plannerCapacity = useMemo(() => {
    if (!detail) return null
    const m = trucks.find((t) => t.truck_id === getAssignedTruckId(detail, trucks))?.truck_model
    return m ? { maxWeightKg: m.max_weight_kg ?? 0, maxVolumeCbm: m.max_volume_cbm ?? 0 } : null
  }, [detail, trucks])

  const showTripPlanner = !!detail &&
    (roleView === 'admin' || roleView === 'operations_manager') &&
    ['assigned', 'in_transit', 'delivered', 'completed', 'failed'].includes(normalizeBookingStatus(detail.status))

  // Stop times exist once a vehicle and its trips do; every role that sees the
  // booking may read them.
  const showStopTimes = !!detail &&
    ['assigned', 'in_transit', 'delivered', 'completed', 'failed'].includes(normalizeBookingStatus(detail.status))

  /**
   * One person edits a booking at a time. Operations and the Company Admin can
   * both crew it, the GM and the admin can both decide it — whoever opens it
   * first holds the lock, and everyone else sees it read-only with their name.
   * The API refuses colliding writes (423) regardless; this is what keeps
   * people from getting that far.
   *
   * Only for people who could change something here, and only while there is
   * something left to change: a read-only viewer or a finished booking must not
   * lock anybody out.
   */
  const bookingOpen = !!detail &&
    !['delivered', 'completed', 'failed', 'cancelled'].includes(String(detail.status ?? '').toLowerCase())
  const mayEditBooking = canEdit
  const bookingLock = useRecordLock({
    type:    'booking',
    id:      detail?.booking_id ?? null,
    enabled: bookingOpen && mayEditBooking && !detailLoading,
    onStale: () => {
      if (!selectedId) return
      void refreshDetail(selectedId)
      appToast.info('This booking was just updated by someone else — showing the latest.', {
        action: 'booking-stale', entityId: selectedId,
      })
    },
  })
  const bookingReadOnly = bookingLock.readOnly
  // The crew record on the open booking (vendor snapshot, helper), for the replacement pop-up.
  const currentAssignment = detail ? allAssignments.find((a) => a.booking_id === detail.booking_id) : undefined

  /**
   * Whether this pick changes a crew already on the booking (driver, second
   * driver, helper or vehicle). The first assignment, or the same crew saved
   * again, needs no reason. Mirrors the server's check in assignBookingService.
   */
  const crewChangeNeedsReason = (): boolean => {
    const a = currentAssignment
    if (!a || !(a.driver_id || a.vendor_driver_user_id || a.truck_id || a.vendor_vehicle_plate)) return false
    const rule   = crewRule(routeDistance)
    const helper = (rule.helper ? assignHelperName.trim() : '') || null
    const n = (v: unknown) => (typeof v === 'string' ? v.trim().toUpperCase() : v ?? null) || null
    if (assignVendorMode) {
      const second = rule.second !== 'hidden' ? vendorForm.second_vendor_driver_user_id || null : null
      return n(a.driver_id) !== null
        || n(a.vendor_driver_user_id) !== n(vendorForm.vendor_driver_user_id)
        || n(a.second_driver?.users?.user_id) !== n(second)
        || n(a.helper_name) !== n(helper)
        || n(a.truck_id) !== null
        || n(a.vendor_vehicle_plate) !== n(vendorForm.vendor_vehicle_plate)
    }
    const second = rule.second !== 'hidden' ? assignSecondDriverId || null : null
    return n(a.driver_id) !== n(assignDriverId)
      || n(a.vendor_driver_user_id) !== null
      || n(a.second_driver?.driver_id) !== n(second)
      || n(a.helper_name) !== n(helper)
      || n(a.truck_id) !== n(assignTruckId)
      || n(a.vendor_vehicle_plate) !== null
  }
  const needsChangeReason = confirmAssign && crewChangeNeedsReason()
  const stage = detail ? normalizeBookingStatus(detail.status) : 'pending'

  // The crew card on the road and after (Figma "Driver and Vehicle Assignment").
  const crewSummary: CrewSummary | null = (() => {
    if (!detail) return null
    // No assignment record loaded (yet): the booking's own driver and vehicle,
    // so the card is still the design's card, never the old fallback.
    if (!currentAssignment) {
      const v = detail.vehicle ?? detail.driver?.truck ?? null
      return {
        vendor: false,
        driver: detail.driver?.name ?? null,
        vehicle: v?.plate_number ? `${v.plate_number}${v.vehicle_type ? `, ${v.vehicle_type}` : ''}` : null,
      }
    }
    const a = currentAssignment
    const person = (u?: { first_name?: string | null; last_name?: string | null } | null) =>
      [u?.first_name, u?.last_name].filter(Boolean).join(' ').trim() || null
    if (a.is_vendor_supplied) {
      return {
        vendor: true,
        driver: a.vendor_driver_name ?? detail.driver?.name ?? null,
        secondDriver: person(a.second_driver?.users),
        helper: a.helper_name ?? null,
        vehicle: [a.vendor_vehicle_plate, a.vendor_vehicle_type].filter(Boolean).join(', ') || null,
        vendorName: a.vendor_name,
      }
    }
    const dr = drivers.find((x) => (x.drivers?.driver_id ?? x.user_id) === a.driver_id)
    const truck = trucks.find((t) => t.truck_id === a.truck_id)
    return {
      vendor: false,
      driver: dr ? `${dr.first_name} ${dr.last_name}` : detail.driver?.name ?? null,
      secondDriver: person(a.second_driver?.users),
      helper: a.helper_name ?? null,
      vehicle: truck
        ? `${truck.plate_number}${truck.vehicle_type ? `, ${truck.vehicle_type}` : ''}`
        : a.trucks?.plate_number ?? null,
    }
  })()
  // ── Progress steps ───────────────────────────────────────────────────────
  const isOpsOrAdmin = roleView === 'admin' || roleView === 'operations_manager'
  const crewLine = crewSummary ? [crewSummary.vehicle, crewSummary.driver].filter(Boolean).join(' · ') || null : null
  const dropoffCounts = {
    total:  sortedStops.length,
    done:   sortedStops.filter((s) => s.status === 'delivered').length,
    failed: sortedStops.filter((s) => s.status === 'failed').length,
  }
  const progressBooking: ProgressBooking | null = d ? {
    ...d,
    hasCrew: !!(currentAssignment?.driver_id || currentAssignment?.vendor_driver_user_id || d.driver?.driver_id),
  } : null
  // A call time saved in the step or in Trips: update the booking in place, no
  // full reload (that would throw away an unsaved trip plan).
  const applyCallTime = useCallback((time: string | null, date: string | null) => {
    setDetail((prev) => (prev ? { ...prev, driver_call_time: time, driver_call_date: date } : prev))
  }, [])
  const stepButton = 'flex-1 min-w-[120px] min-h-[48px] px-3 py-2 rounded-[10px] border text-base font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
  const progressActions: Partial<Record<StepKey, ReactNode>> = {}
  if (detail && showStageActions) {
    progressActions.approval = (
      <fieldset disabled={bookingReadOnly} className="flex flex-wrap gap-2.5 min-w-0 border-0 p-0 m-0">
        <button type="button" disabled={pendingStatus || pendingReject} onClick={() => { setRejectFields([]); setRejectModalOpen(true) }}
          {...writeAccess(canEdit)} className={stepButton}
          style={{ background: '#3a0d0d', borderColor: PALETTE.red, color: PALETTE.red }}>
          {pendingReject ? 'Rejecting…' : 'Reject'}
        </button>
        <button type="button" disabled={pendingStatus || pendingReject} onClick={() => setApproveModalOpen(true)}
          {...writeAccess(canEdit)} className={stepButton} style={TEAL_BUTTON_STYLE}>
          {pendingStatus ? 'Approving…' : 'Approve'}
        </button>
      </fieldset>
    )
  }
  if (detail && showAssignment && stage === 'approved') {
    progressActions.assignment = (
      <button type="button" disabled={bookingReadOnly || assignBusy} onClick={() => setAssignEditMode(true)}
        aria-haspopup="dialog" {...writeAccess(canEdit)}
        className={`${TEAL_BUTTON_CLASS} min-h-[48px]`} style={TEAL_BUTTON_STYLE}>
        Choose Vehicle and Driver
      </button>
    )
  }
  if (detail && isOpsOrAdmin && stage === 'assigned' && !detail.driver_call_time) {
    progressActions.call_time = (
      <DriverCallTime
        key={`step-call-${detail.booking_id}`}
        variant="step"
        bookingId={detail.booking_id}
        clientCallTime={detail.call_time}
        scheduleDate={detail.schedule_date}
        driverCallTime={detail.driver_call_time}
        driverCallDate={detail.driver_call_date}
        canEdit={!bookingReadOnly}
        allowed={canEdit}
        editable
        onSaved={applyCallTime}
      />
    )
  }

  // Badges are informational, so read-only viewers see them too.
  const bookingLocks    = useRecordLocks('booking')
  const clockNow        = useMinuteClock()
  const showAfterHours  = (status: string | null | undefined, createdAt: string | null | undefined) =>
    normalizeBookingStatus(status ?? '') === 'pending' && submittedAfterCloseToday(createdAt, clockNow)

  return (
    <div className="flex flex-1 min-h-0 flex-col h-[calc(100dvh-70px)] lg:h-[calc(100dvh-60px)] overflow-y-auto overflow-x-hidden lg:overflow-hidden ff-sc bg-[var(--color-bg)]">

      {/* Notification deep-link: opens the booking named in ?booking=<id>. */}
      <Suspense fallback={null}>
        <BookingDeepLink onFocus={openDetail} />
      </Suspense>

      <RemarksModal
        open={approveModalOpen}
        title="Approve this booking?"
        description={
          (docCount > 0
            ? `Please confirm you have reviewed all ${docCount} transaction document${docCount > 1 ? 's' : ''} submitted by the client before proceeding.`
            : 'Please confirm you have reviewed all client-submitted documents and details before proceeding.')
          + (decidesGmStage
            ? ' The Operations Manager will then be asked to select a vehicle and driver. This cannot be undone.'
            : ' Approving cannot be undone.')
        }
        // Required on both paths (General Manager and Company Administrator).
        // The client sees these in their transaction history, and staff see
        // them on the Approvals card of the admin transaction history.
        remarksLabel="Remarks"
        remarksPlaceholder="e.g. Documents complete, schedule confirmed with the client…"
        tone="approve"
        confirmLabel="Approve"
        cancelLabel="Go back"
        onConfirm={confirmApprove}
        onCancel={() => setApproveModalOpen(false)}
        disableBackdropClose={pendingStatus}
        busy={pendingStatus}
      />

      <RemarksModal
        open={rejectModalOpen}
        title="Reject this booking?"
        // Remarks are the point of a rejection on either path: the GM endpoint
        // and the admin status endpoint both store them and send them on to the
        // client with the rejection notification.
        description={
          'This booking will be rejected and stays cancelled; the client is notified with your remarks. If they resubmit, it comes back as a new booking with only the parts you tick open to change.' +
          // The client's last chance was used: this rejection is final (no resubmit, no cancel).
          (detail && resubmissionsOf(detail) >= MAX_RESUBMISSIONS
            ? ` It was already resubmitted ${MAX_RESUBMISSIONS} times, so this rejection is final: the client cannot resubmit it again and would have to make a new booking.`
            : '')
        }
        remarksLabel="Remarks — why this booking was not approved"
        remarksPlaceholder="e.g. Incomplete documents, route not serviceable, margin below threshold…"
        confirmLabel="Reject"
        cancelLabel="Go back"
        confirmDisabled={rejectFields.length === 0}
        onConfirm={confirmReject}
        onCancel={() => setRejectModalOpen(false)}
        disableBackdropClose={pendingReject}
        busy={pendingReject}
      >
        <RejectionFieldPicker value={rejectFields} onChange={setRejectFields} disabled={pendingReject} />
      </RemarksModal>

      <ReusableModal
        open={confirmAssign}
        title={
          assignFitProblems.length > 0
            ? 'This vehicle may not fit the load'
            : committedAssignment.driverId ? 'Change the driver and vehicle?' : 'Assign this driver and vehicle?'
        }
        description={
          assignFitProblems.length > 0
            ? 'You can still assign it if you know the load will go, but check first:'
            : committedAssignment.driverId
              ? 'The booking will move to the vehicle and driver you picked, and the drivers will be notified.'
              : 'The vehicle and driver you picked will be assigned to this booking, and the drivers will be notified.'
        }
        confirmLabel={assignFitProblems.length > 0 ? 'Assign anyway' : 'Yes'}
        cancelLabel={assignFitProblems.length > 0 ? 'Go back' : 'No'}
        zClassName="z-[80]"
        onConfirm={() => {
          if (needsChangeReason && assignReason.trim().length < 3) {
            setAssignReasonError('Say why the driver, second driver, helper or vehicle is being changed.')
            return
          }
          setConfirmAssign(false)
          void handleAssign()
        }}
        onCancel={() => setConfirmAssign(false)}
      >
        {needsChangeReason && (
          <div className="mt-3 text-left">
            <label htmlFor="assign-change-reason" className="text-[11px] text-white/40 block mb-1">
              Reason for the change<span className="text-red-400"> *</span>
            </label>
            <textarea
              id="assign-change-reason"
              value={assignReason}
              onChange={(e) => { setAssignReason(e.target.value); if (assignReasonError) setAssignReasonError(null) }}
              maxLength={500}
              rows={3}
              placeholder="e.g. Juan is on sick leave; Pedro takes the booking."
              aria-invalid={!!assignReasonError}
              className={`${selectClass} resize-none ${errorBorder(assignReasonError)}`}
            />
            <FieldError>{assignReasonError}</FieldError>
            <p className="text-[10px] text-white/35 mt-1 leading-snug">Kept in the booking’s Driver and Vehicle Changes.</p>
          </div>
        )}
        {assignFitProblems.length > 0 && (
          <ul className="mt-3 m-0 pl-0 list-none flex flex-col gap-1.5">
            {assignFitProblems.map((p) => (
              <li
                key={p}
                className="rounded-md border px-2.5 py-1.5 text-[13px] leading-snug break-words"
                style={{ color: '#f62626', background: 'rgba(246,38,38,0.12)', borderColor: 'rgba(246,38,38,0.35)' }}
              >
                {p}
              </li>
            ))}
          </ul>
        )}
      </ReusableModal>

      <ReusableModal
        open={!!deleteAskId}
        title="Remove this stop?"
        description={
          deleteAskAddress
            ? `"${deleteAskAddress}" will be permanently removed from the booking. This cannot be undone.`
            : 'This stop will be permanently removed from the booking. This cannot be undone.'
        }
        confirmLabel={deleteBusy ? 'Removing…' : 'Remove'}
        cancelLabel="Cancel"
        onConfirm={() => void handleDeleteDest()}
        onCancel={() => !deleteBusy && setDeleteAskId(null)}
        disableBackdropClose={deleteBusy}
      />

      <div className="flex flex-[1_0_auto] lg:flex-1 lg:min-h-0 lg:overflow-hidden">
        <div className="flex-1 flex flex-col min-w-0 lg:min-h-0 p-3 lg:p-4 3xl:p-[34px] 3xl:pl-9 gap-3 3xl:gap-[14px] bg-[#0a0a0a]">

          {/* Untitled UI's table card from the "No vendors found" table, as in User
              Management: the header (title + count), then its filter row with the
              status tabs on the left (a dropdown on phones) and search + Refresh
              on the right. The General Manager and Fleet Manager views have one
              fixed status, so no tabs. */}
          <TableCard.Root className="flex-[1_0_auto] lg:flex-1 lg:min-h-0 flex flex-col">
            <FilterBar
              layout="split"
              search={{ value: search, onChange: (v) => { setSearch(v); setPage(0) }, placeholder: 'Search reference, company, pickup, drop-off or delayed' }}
              // Untitled UI's "Select dates": the schedule-date window, filtered on the server.
              dateRange={{ value: dateRange, onChange: (r) => { setDateRange(r); setPage(0) } }}
              fields={[orderField((forcedStatus ?? statusFilter) === 'pending' ? ORDER_LABELS.oldest : ORDER_LABELS.newest)]}
              values={orderRules(reverse)}
              onChange={(v) => { setReverse(isReversed(v)); setPage(0) }}
              leading={!forcedStatus && (
                <TabsMinimal
                  label="Booking status"
                  // Tags, not statuses: "Resubmitted" after Pending (or first,
                  // when Pending is hidden) = corrected by the client after a
                  // rejection, any status now; "Delayed" after In Transit =
                  // not at the pickup point by the client's pick-up time now.
                  items={(['all', ...(hidePending ? ['resubmitted'] : []), ...BOOKING_STATUSES.filter((s) => !hidePending || s !== 'pending')])
                    // "Partly Failed" after Completed: Delivered/Completed with a failed drop-off.
                    .flatMap((key) => (key === 'in_transit' ? [key, 'delayed'] : key === 'pending' ? [key, 'resubmitted'] : key === 'completed' ? [key, 'partly_failed'] : [key]))
                    .map((key) => ({
                      id: key,
                      label: `${key === 'all' ? (hidePending ? 'All (active)' : 'All') : (BOOKING_STATUSES as string[]).includes(key) ? mainStatusLabel(key) : fmtStatus(key)} (${key === 'all' ? statusCounts.all : statusCounts[key] ?? 0})`,
                    }))}
                  selectedKey={statusFilter}
                  onSelectionChange={(key) => { setStatusFilter(key); setPage(0) }}
                />
              )}
            />

            {listLoading ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 py-16">
                <div className="w-9 h-9 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: 'var(--color-cyan)' }} />
                <p className="text-sm text-white/45">Loading bookings…</p>
              </div>
            ) : listError ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-red-400 text-sm">{listError}</p>
                <button type="button" onClick={() => void loadPage()} className="text-[var(--color-cyan)] text-sm font-semibold">Try again</button>
              </div>
            ) : (
              <>
                <div className="flex flex-col overflow-x-auto lg:overflow-auto flex-[1_0_auto] lg:flex-1 lg:min-h-0">
                  <table className="data-table">
                    {/* Headers keep the small caps face; the data rows are regular Alegreya Sans. */}
                    <thead className="sticky top-0 z-10">
                      <tr className="text-[13px] 3xl:text-[16px] text-[#818181] [&>th]:border-b-[0.5px] [&>th]:border-[#818181] [&>th]:font-bold [&>th]:px-4 3xl:[&>th]:px-6 [&>th]:py-2.5 3xl:[&>th]:py-[13px] [&>th]:whitespace-nowrap">
                        <th>booking</th>
                        <th>status</th>
                        <th>schedule</th>
                        <th className="hidden md:table-cell">client</th>
                        <th>origin</th>
                        <th className="hidden lg:table-cell">vehicle</th>
                        <th>stops</th>
                      </tr>
                    </thead>
                    <tbody className="ff-regular text-[13px] 3xl:text-[16px] text-[#818181]">
                      {listRows.map((r) => {
                        const active = selectedId === r.booking_id
                        return (
                          <tr
                            key={r.booking_id}
                            role="button"
                            tabIndex={0}
                            onClick={() => void openDetail(r.booking_id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void openDetail(r.booking_id) }
                            }}
                            className={`border-b-[0.5px] border-[#818181] cursor-pointer transition-colors 3xl:h-[55px] [&>td]:px-4 3xl:[&>td]:px-6 [&>td]:py-2.5 3xl:[&>td]:py-3 ${
                              active ? 'bg-[#4df9ed]/10' : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <td className="font-bold max-w-[200px]">
                              {/* The lock sits right of the booking number (user 2026-11-26), not under it. */}
                              <div className="flex items-center gap-1.5 min-w-0">
                                <TruncatedText as="div" className="text-[#4df9ed] min-w-0">{r.display_id}</TruncatedText>
                                <RecordLockBadge holder={bookingLocks.get(r.booking_id)} />
                              </div>
                              {/* Status-type badges keep the small-caps face. */}
                              <div className="font-[family-name:var(--font-alegreya-sc)]">
                                {showAfterHours(r.status, r.created_at) && <AfterHoursBadge />}
                                {(pulledByBooking.get(r.booking_id) ?? vendorHoldOf(r.raw)) && (
                                  <VehiclePulledBadge {...(pulledByBooking.get(r.booking_id) ?? vendorHoldOf(r.raw))!} />
                                )}
                              </div>
                            </td>
                            <td>
                              <BookingStatusTag
                                booking={r.raw}
                                staff
                                extra={[
                                  ...(['assigned', 'in_transit'].includes(r.status) &&
                                    crewLicenseFlags(allAssignments.find((x) => x.booking_id === r.booking_id), r.schedule_date).length > 0
                                    ? [{ key: 'license', label: 'License Expiring', color: PALETTE.yellow,
                                        hint: "A driver's license expires before, during or within 7 days of this delivery" }]
                                    : []),
                                  ...(r.late_pending > 0
                                    ? [{ key: 'late_confirmation', label: `Late Confirmation${r.late_pending > 1 ? `s · ${r.late_pending}` : ''}`, color: PALETTE.orange,
                                        hint: "The previous main driver's phone sent a confirmation after the drivers were changed: accept or dismiss it in the booking" }]
                                    : []),
                                ]}
                              />
                            </td>
                            <td className="whitespace-nowrap text-white">{r.schedule_date ?? '—'}</td>
                            <td className="max-w-[180px] 3xl:max-w-[260px] truncate hidden md:table-cell text-white"><TruncatedText>{r.company ?? '—'}</TruncatedText></td>
                            <td className="max-w-[220px] truncate text-white"><TruncatedText>{r.origin ?? '—'}</TruncatedText></td>
                            <td className="hidden lg:table-cell text-white">{r.truck_type_needed ?? '—'}</td>
                            <td className="text-white">{r.stops}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  {listRows.length === 0 && (
                    <TableEmptyState
                      icon={EmptyBookingsIcon}
                      filtered={!!search || statusFilter !== 'all' || !!dateRange}
                      title={!search && statusFilter === 'all' && !dateRange ? 'No bookings yet' : undefined}
                      message={!search && statusFilter === 'all' && !dateRange
                        ? 'Bookings appear here once clients make them.'
                        : 'No bookings match your search or filters.'}
                      onClear={() => { setSearch(''); setStatusFilter('all'); setDateRange(null); setReverse(false); setPage(0) }}
                    />
                  )}
                </div>
                <Pagination page={pageSafe + 1} totalPages={pageCount} total={totalRows} pageSize={PAGE_SIZE} onPageChange={(p) => setPage(p - 1)} />
              </>
            )}
          </TableCard.Root>
        </div>

        {/* Detail panel */}
        <AnimatePresence>
          {selectedId && (
            <>
              <motion.button
                type="button"
                aria-label="Close panel"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="fixed inset-0 z-[40] bg-black/60 lg:hidden"
                onClick={closeDetail}
              />
              <motion.aside
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 28, stiffness: 260 }}
                className="fixed lg:relative z-[50] inset-y-0 right-0 w-full max-w-[455px] shrink-0 border-l border-[#424242] flex flex-col shadow-2xl lg:shadow-none"
                style={{ background: PANEL_BG }}
              >
                <div className="shrink-0 flex items-center justify-between gap-3 pl-4 sm:pl-[26px] pr-2 sm:pr-3 py-3 min-h-[59px] border-b border-[#424242]">
                  <span className="text-base font-bold uppercase text-[#818181]">Booking</span>
                  <div className="flex items-center gap-1.5 min-w-0">
                    {detail && !detailLoading && (
                      <>
                        <BookingStatusTag booking={detail as unknown as Record<string, unknown>} staff size="md" align="end" />
                      </>
                    )}
                    <button type="button" onClick={closeDetail} className="p-2 rounded-lg hover:bg-white/5 text-[#818181] hover:text-white transition-colors" aria-label="Close">
                      <X size={19} strokeWidth={2} />
                    </button>
                  </div>
                </div>

                <div ref={panelScrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 pt-[18px] pb-24 space-y-[18px]">
                  {detailLoading && <PanelSpinner />}
                  {detailError && !detailLoading && (
                    <p className="text-sm text-red-400 text-center py-8">{detailError}</p>
                  )}
                  {/* Nothing shows until every section has its first answer
                      (user 2026-11-14), so the panel doesn't fill in piece by piece. */}
                  {detail && !detailLoading && (
                    <PanelReadyGate key={detail.booking_id} fallback={<PanelSpinner />} className="space-y-[18px]">
                      <PanelSectionFlag loading={showAssignment && routeLoading} />
                      <RecordLockBanner lock={bookingLock} noun="booking" />
                      {changedSinceOpened && (
                        <div role="status"
                          className="flex items-start gap-2.5 rounded-lg border border-amber-400/30 bg-amber-400/[0.08] px-3 py-2.5 text-xs text-amber-200">
                          <PencilLine size={15} className="mt-0.5 shrink-0" />
                          <div>
                            <p className="font-bold">Changed by the client since you opened it.</p>
                            <p className="text-amber-200/70 mt-0.5">
                              The details below are the new ones. Check them before you approve or reject.
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Step by step: what's done, what's next and who does it (2026-11-24). */}
                      <BookingProgress
                        booking={progressBooking!}
                        crewLine={crewLine}
                        dropoffs={dropoffCounts}
                        actions={progressActions}
                      />

                      {/* Booking info */}
                      <BookingInfoCard
                        // Grey while Pending, cyan from Approved on (Figma frames).
                        accentReference={stage !== 'pending'}
                        reference={bookingRef(detail)}
                        extras={detail.created_at && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#818181]">
                            <span>Submitted {formatPhDateTime(detail.created_at)}</span>
                            {showAfterHours(detail.status, detail.created_at) && <AfterHoursBadge />}
                          </div>
                        )}
                        origin={detail.origin}
                        company={detail.clients?.company_name}
                        date={detail.schedule_date}
                        time={detail.call_time}
                        vehicleType={detail.truck_type_needed}
                        // The assignment card carries the crew where it is shown.
                        driverLine={!showAssignment && detail.driver?.name
                          ? `${detail.driver.name}${detail.driver.truck?.plate_number ? ` · ${detail.driver.truck.plate_number}` : ''}`
                          : null}
                      />

                      {/* Cargo items */}
                      {cargoItems.length > 0 && (
                        <section data-jump="Cargo Items">
                          <SectionHeading tone="bright"
                            icon={<Boxes size={18} strokeWidth={2} />}
                            right={
                              <span className="text-xs font-bold text-[#818181] whitespace-nowrap">
                                {cargoPieces > 0 ? cargoPieces : cargoItems.length} item{(cargoPieces > 0 ? cargoPieces : cargoItems.length) === 1 ? '' : 's'}
                                <span className="inline-block w-4" />
                                {stopCount} stop{stopCount === 1 ? '' : 's'}
                              </span>
                            }
                          >
                            Cargo Items
                          </SectionHeading>
                          <div className="space-y-3">
                            {cargoItems.map((item, idx) => {
                              const dropOff = item.destination_id ? stopNumberById.get(item.destination_id) ?? null : null
                              return (
                                <CargoItemCard
                                  key={item.item_id ?? idx}
                                  index={idx + 1}
                                  dropOff={dropOff}
                                  quantity={item.quantity}
                                  commodity={resolveLabel(item.commodity_id, item.commodity_text, item.commodities)}
                                  product={resolveLabel(item.product_id, item.product_text, item.products)}
                                  shc={item.shc?.name ?? item.shc?.code ?? item.shc_text ?? null}
                                  ashc={item.ashc?.name ?? item.ashc?.code ?? item.ashc_text ?? null}
                                  weight={fmtNum(item.weight_kg, 'KG')}
                                  volume={fmtNum(item.volume_cbm, 'CBM', 4)}
                                  dims={item.length_cm && item.width_cm && item.height_cm
                                    ? formatSize(item.length_cm, item.width_cm, item.height_cm, item.dimension_unit)
                                    : null}
                                  notes={item.notes}
                                />
                              )
                            })}
                          </div>
                        </section>
                      )}

                      {/* Cargo summary */}
                      <section data-jump="Cargo Summary">
                        <SectionHeading tone="bright" icon={<AssetIcon name="cargo-summary" />}>Cargo Summary</SectionHeading>
                        <CargoSummaryTiles
                          weightKg={d?.required_weight_kg ?? null}
                          volumeCbm={d?.required_volume_cbm ?? null}
                          lengthCm={d?.required_length_cm ?? null}
                        />
                        {/* The constraint worth flagging is cargo that must NOT
                            be stacked — it dictates how the truck is loaded.
                            `stackable_required` is the old field, set with the
                            opposite sense and never populated for loose cargo;
                            it is still read so historical bookings keep their
                            note. */}
                        {d?.non_stackable_cargo ? (
                          <p className="text-xs text-amber-400 mt-2 flex items-center gap-1.5">
                            <Layers size={12} />Contains non-stackable cargo
                          </p>
                        ) : d?.stackable_required ? (
                          <p className="text-xs text-[var(--color-cyan)] mt-2 flex items-center gap-1.5">
                            <Layers size={12} />Stackable pallets included
                          </p>
                        ) : null}
                      </section>

                      {/* Delivery stops: one card, pickup then drop-offs (Figma "delivery stops"). */}
                      <section data-jump="Delivery Stops">
                        <SectionHeading tone="bright" icon={<AssetIcon name="delivery-stops" />}>Delivery Stops</SectionHeading>
                        <DeliveryStopsCard
                          bookingId={detail.booking_id}
                          status={stage}
                          origin={detail.origin}
                          stops={sortedStops}
                          pickupProofUrl={d?.pickup_proof_photo_url ?? null}
                          pickupProofAt={d?.pickup_proof_at ?? null}
                          onUploadProof={(id) => setProofUploadFor({ kind: 'dropoff', id })}
                          onUploadPickupProof={(id) => setProofUploadFor({ kind: 'pickup', id })}
                          canUploadProof={canEdit}
                        />
                        <UploadDocumentModal
                          open={!!proofUploadFor}
                          initialTarget="booking"
                          initialBooking={{
                            booking_id:       detail.booking_id,
                            reference_number: detail.reference_number ?? null,
                            status:           detail.status ?? '',
                            schedule_date:    detail.schedule_date ?? null,
                            company_name:     detail.clients?.company_name ?? null,
                          }}
                          initialDocType={proofUploadFor?.kind === 'pickup' ? 'proof_of_pickup' : 'proof_of_delivery'}
                          initialDestinationId={proofUploadFor?.kind === 'dropoff' ? proofUploadFor.id : null}
                          initialTripId={proofUploadFor?.kind === 'pickup' ? proofUploadFor.id : null}
                          onClose={() => setProofUploadFor(null)}
                          onUploaded={() => setProofUploadFor(null)}
                        />
                      </section>

                      {/* Transaction documents */}
                      <TransactionDocs docs={d?.transaction_documents ?? []} />

                      {/* Booking status (user 2026-12-01): the status banner first (trip
                          started / awaiting the client's confirmation), notices, then the
                          driver and vehicle card, complete for the driver, and pause.
                          What happened on the road is in History. */}
                      {/* Approved (user 2026-12-01): no Booking Status; the stepper's
                          "Choose vehicle and driver" is the only action. The section
                          stays mounted with no box of its own ('contents') because the
                          assignment panel inside holds that button's pop-up. */}
                      <section data-jump={stage === 'approved' ? undefined : 'Booking Status'}
                        className={stage === 'approved' ? 'contents' : 'space-y-3'}>
                        {!showStageActions && stage !== 'approved' && (
                          <SectionHeading tone="bright" icon={<CalendarRange size={18} strokeWidth={2} />}>
                            Booking Status
                          </SectionHeading>
                        )}

                        {/* On the road: when the driver set off, and where to watch
                            the truck (Figma booking status, 2026-12-01). What
                            happened on the road is in History below. */}
                        {stage === 'in_transit' && currentAssignment?.pickup_time && (
                          <TripStartedBanner
                            startedAt={currentAssignment.pickup_time}
                            trackingHref={TRACKING_PATH[roleView]
                              ? `${TRACKING_PATH[roleView]}${bookingQuery(detail)}`
                              : null}
                          />
                        )}

                        {/* Delivered: waiting on the client. Staff can only resolve a reported problem. */}
                        {(roleView === 'admin' || roleView === 'operations_manager') && (
                          <CompletionPanel booking={detail as unknown as BookingWithRelations} mode="staff" canAct={canEdit}
                            look="booking"
                            onUpdated={() => { void refreshDetail(detail.booking_id); void loadPage() }} />
                        )}

                        {/* Approve / Reject live in the progress step at the top (2026-11-24). */}

                        {/* The remarks on a rejected booking, what was marked for
                            correction, and the new booking it was resubmitted as. */}
                        {String(d?.status) === 'cancelled' && (d?.gm_status === 'rejected' || !!d?.cancelled_by) && d?.rejection_reason && (
                          <div
                            className="rounded-[10px] border px-3 py-2 space-y-1"
                            style={{ borderColor: 'rgba(246,38,38,0.30)', background: 'rgba(246,38,38,0.08)' }}
                          >
                            <p className="text-xs font-bold uppercase text-[#f62626]/80">
                              {d.gm_status === 'rejected' ? 'Rejected by the General Manager' : 'Rejected'}
                            </p>
                            <p className="text-sm text-white/75 leading-snug">{d.rejection_reason}</p>
                            {(rejectionFieldsOf(detail)?.length ?? 0) > 0 && (
                              <p className="text-xs text-white/60">To correct: {rejectionFieldList(rejectionFieldsOf(detail))}</p>
                            )}
                            {resubmittedAs(detail) && (
                              <p className="text-xs text-white/60">
                                Resubmitted by the client as booking{' '}
                                <Link className="text-[#4df9ed] underline" href={bookingQuery({ booking_id: resubmittedAs(detail)!.id, reference_number: resubmittedAs(detail)!.reference })}>
                                  {resubmittedAs(detail)!.reference ?? 'the new booking'}
                                </Link>
                              </p>
                            )}
                          </div>
                        )}
                        {resubmittedFrom(detail) && (
                          <p className="text-xs text-white/60">
                            Resubmitted in place of rejected booking{' '}
                            <Link className="text-[#4df9ed] underline" href={bookingQuery({ booking_id: resubmittedFrom(detail)!.id, reference_number: resubmittedFrom(detail)!.reference })}>
                              {resubmittedFrom(detail)!.reference ?? 'the rejected booking'}
                            </Link>
                          </p>
                        )}

                        {/* Inspection recorded against the booking itself, on records
                            predating the move to per-vehicle inspections. */}
                        {d?.blowbagets_check && <BlowbagetsRecord check={d.blowbagets_check} />}

                        {/* The vehicle was pulled after it was assigned. Shown at every
                            stage and to every role, not only inside the crew panel. */}
                        {(pulledByBooking.get(detail.booking_id) ?? vendorHoldOf(detail as unknown as Record<string, unknown>)) && (
                          <VehiclePulledBanner
                            {...(pulledByBooking.get(detail.booking_id) ?? vendorHoldOf(detail as unknown as Record<string, unknown>))!}
                            onTheRoad={stage !== 'assigned'}
                          />
                        )}

                        {/* A crew license that lapses before, during or just after this
                            delivery (an expired one is already refused at assignment). */}
                        {!['completed', 'failed', 'cancelled', 'rejected'].includes(stage) &&
                          crewLicenseFlags(currentAssignment, detail.schedule_date).map((f) => (
                          <div key={f.text} className="rounded-xl border px-3.5 py-2.5 text-[13px] text-white/85"
                            style={{ borderColor: f.tone === 'red' ? '#F6262666' : '#FFEA0055', background: f.tone === 'red' ? '#F6262612' : '#FFEA000d' }}>
                            <span className="font-bold" style={{ color: f.tone === 'red' ? '#F62626' : '#FFEA00' }}>License · </span>{f.text}
                          </div>
                        ))}

                        {/* A breakdown or accident the driver reported, waiting for the office: pause
                            it (note pre-filled) or close it if the truck moves on. */}
                        {(() => {
                          const bd = detail as { breakdown_reported_at?: string | null; breakdown_kind?: string | null; breakdown_note?: string | null; paused_at?: string | null }
                          return bd.breakdown_reported_at && !bd.paused_at && stage === 'in_transit' ? (
                            <BreakdownPanel
                              bookingId={detail.booking_id}
                              reportedAt={bd.breakdown_reported_at}
                              kind={bd.breakdown_kind ?? null}
                              note={bd.breakdown_note ?? null}
                              canAct={(roleView === 'admin' || roleView === 'operations_manager') && !bookingReadOnly}
                              allowed={canEdit}
                              onUpdated={() => { void refreshDetail(detail.booking_id); void loadPage(true) }}
                            />
                          ) : null
                        })()}

                        {/* On the road: no movement, or no location from the phone, for
                            30 min (vehicle-idle.scheduler). "Checked with the driver"
                            stops the reminders. Keyed so the minutes re-count on a re-read. */}
                        {(() => {
                          const im = detail as { stopped_since?: string | null; stopped_checked_at?: string | null; no_location_since?: string | null; no_location_checked_at?: string | null; paused_at?: string | null }
                          if (stage !== 'in_transit' || im.paused_at) return null
                          const kind  = im.no_location_since ? 'no_location' as const : im.stopped_since ? 'not_moving' as const : null
                          if (!kind) return null
                          const since   = (kind === 'no_location' ? im.no_location_since : im.stopped_since)!
                          const checked = (kind === 'no_location' ? im.no_location_checked_at : im.stopped_checked_at) ?? null
                          return (
                            <NotMovingPanel
                              key={`${kind}:${since}:${checked ?? ''}`}
                              bookingId={detail.booking_id}
                              kind={kind}
                              since={since}
                              checkedAt={checked}
                              canAct={(roleView === 'admin' || roleView === 'operations_manager') && !bookingReadOnly}
                              allowed={canEdit}
                              onUpdated={() => { void refreshDetail(detail.booking_id); void loadPage(true) }}
                            />
                          )
                        })()}

                        {/* Drop-off confirmations from the previous main driver's phone
                            that arrived after a swap and failed the checks: Accept /
                            Dismiss. Shown whenever the booking has any. */}
                        <LateConfirmationsPanel
                          bookingId={detail.booking_id}
                          canAct={(roleView === 'admin' || roleView === 'operations_manager') && !bookingReadOnly}
                          allowed={canEdit}
                          onUpdated={() => { void refreshDetail(detail.booking_id); void loadPage(true) }}
                        />


                        {/* Driver / vehicle assignment (Approved, Assigned). */}
                        {showAssignment && (
                          <fieldset disabled={bookingReadOnly} className="min-w-0 border-0 p-0 m-0">
                          <AssignmentPanel
                            detail={detail}
                            drivers={availableDrivers}
                            trucks={availableTrucks}
                            assignDriverId={assignDriverId}
                            assignSecondDriverId={assignSecondDriverId}
                            secondDriver={
                              allAssignments.find((a) => a.booking_id === detail.booking_id)?.second_driver ?? null
                            }
                            onSecondDriverChange={setAssignSecondDriverId}
                            helperName={assignHelperName}
                            savedHelperName={
                              allAssignments.find((a) => a.booking_id === detail.booking_id)?.helper_name ?? null
                            }
                            onHelperNameChange={setAssignHelperName}
                            route={routeDistance}
                            routeLoading={routeLoading}
                            assignTruckId={assignTruckId}
                            assignBusy={assignBusy}
                            pickerOpen={assignEditMode}
                            vendorMode={assignVendorMode}
                            vendorForm={vendorForm}
                            vendorDrivers={vendorDrivers}
                            vendorDriversLoading={vendorDriversLoading}
                            selectClass={selectClass}
                            onDriverChange={handleDriverChange}
                            onTruckChange={handleTruckChange}
                            onVendorModeChange={setAssignVendorMode}
                            onVendorFieldChange={(key, value) =>
                              setVendorForm((prev) => {
                                const next = { ...prev, [key]: value }
                                // Never the same person as both drivers.
                                if (key === 'vendor_driver_user_id' && value && value === prev.second_vendor_driver_user_id) {
                                  next.second_vendor_driver_user_id = ''
                                }
                                return next
                              })
                            }
                            onAssign={() => { setAssignReason(''); setAssignReasonError(null); setConfirmAssign(true) }}
                            onOpenPicker={() => { setCrewStart(crewNow); setAssignEditMode(true) }}
                            canEdit={canEdit}
                            unchanged={crewNow === crewStart}
                            hideEmptyCard
                            onClosePicker={() => crewGuard.requestClose(() => {
                              setAssignEditMode(false)
                              const restore = committedAssignment.driverId || committedAssignment.truckId
                                ? committedAssignment
                                : getPrefillFromBookingDetail(detail, trucks)
                              setAssignDriverId(restore.driverId)
                              setAssignTruckId(restore.truckId)
                              setAssignSecondDriverId(committedAssignment.secondDriverId ?? '')
                              setAssignHelperName(committedAssignment.helperName ?? '')
                              setPairFilled(null)
                            })}
                          />
                          {crewGuard.modal}
                          </fieldset>
                        )}

                        {/* On the road and after: the crew card. On the road it holds
                            "Replace driver or vehicle?" (only while paused); after
                            delivery it just lists the crew. Also every replacement. */}
                        {!showAssignment && (
                          <ReplaceCrewPanel
                            bookingId={detail.booking_id}
                            reference={detail.reference_number ?? null}
                            inTransit={stage === 'in_transit'}
                            paused={!!(detail as { paused_at?: string | null }).paused_at}
                            canReplace={(roleView === 'admin' || roleView === 'operations_manager') && !bookingReadOnly}
                            allowed={canEdit}
                            drivers={drivers}
                            trucks={trucks}
                            currentDriverId={committedAssignment.driverId || null}
                            currentSecondDriverId={committedAssignment.secondDriverId || null}
                            currentTruckId={committedAssignment.truckId || null}
                            currentHelperName={currentAssignment?.helper_name ?? null}
                            currentIsVendor={!!currentAssignment?.is_vendor_supplied}
                            currentVendorDriverUserId={currentAssignment?.vendor_driver_user_id ?? null}
                            currentVendorPlate={currentAssignment?.vendor_vehicle_plate ?? null}
                            currentVendorType={currentAssignment?.vendor_vehicle_type ?? null}
                            cargo={cargoSummaryFromBooking(detail)}
                            crew={['in_transit', 'delivered', 'completed', 'failed'].includes(stage) ? crewSummary : null}
                            onReplaced={() => {
                              void refreshDetail(detail.booking_id)
                              void loadPage(true)
                              assignmentService.getAll().then(setAllAssignments).catch(() => {})
                              adminFetchTrucks().then(setTrucks).catch(() => {})
                            }}
                          />
                        )}


                        {/* The driver can't (phone stolen or dead): the office records
                            the next step for them, or a problem on the road. Locked
                            until unlocked. */}
                        <OfficeProgressPanel
                          bookingId={detail.booking_id}
                          status={stage}
                          fleetReturned={!!(detail as { fleet_return_at?: string | null }).fleet_return_at}
                          paused={!!(detail as { paused_at?: string | null }).paused_at}
                          canAct={(roleView === 'admin' || roleView === 'operations_manager') && !bookingReadOnly}
                          allowed={canEdit}
                          onUpdated={() => { void refreshDetail(detail.booking_id); void loadPage(true) }}
                        />

                        {/* Pausing a delivery in transit, and ending the pause: the
                            Operations Manager's and the Company Administrator's, never
                            the driver's. Also lists every earlier pause. Not on a
                            Completed booking (user 2026-12-01): nothing can be done to
                            it, and its pauses are in History. */}
                        {stage !== 'completed' && <PausePanel
                          bookingId={detail.booking_id}
                          pausedAt={(detail as { paused_at?: string | null }).paused_at}
                          inTransit={stage === 'in_transit'}
                          canControl={(roleView === 'admin' || roleView === 'operations_manager') && !bookingReadOnly}
                          allowed={canEdit}
                          onUpdated={() => { void refreshDetail(detail.booking_id); void loadPage(true) }}
                          plate={currentAssignment?.trucks?.plate_number ?? currentAssignment?.vendor_vehicle_plate ?? null}
                          route={detail}
                        />}
                      </section>

                      {/* Figma (2026-11-14): Trips, Stop Times, Changes after
                          Rejection and History as cyan sections that open and close,
                          under a dashed rule. */}
                      <div data-jump={showTripPlanner ? 'Trips and History' : showStopTimes ? 'Stop Times and History' : 'History'}>
                        <DashedDivider />
                        {/* How many runs the assigned vehicle makes. Only once a
                            vehicle actually exists. */}
                        {showTripPlanner && (
                          <CollapsibleSection key={`trips-${detail.booking_id}`} title="Trips">
                            <TripPlanner
                              key={`${detail.booking_id}:${plannerTick}`}
                              detail={detail}
                              canEdit={!bookingReadOnly}
                              allowed={canEdit}
                              capacity={plannerCapacity}
                              onCallTimeSaved={applyCallTime}
                            />
                          </CollapsibleSection>
                        )}
                        {/* Arrival, start and finish at the loading and each
                            drop-off, per trip. */}
                        {showStopTimes && (
                          <CollapsibleSection key={`times-${detail.booking_id}`} title="Stop Times">
                            <StopTimesPanel
                              key={`times-${detail.booking_id}`}
                              bookingId={detail.booking_id}
                              staff
                              look="booking"
                              pickupAddress={detail.origin}
                              summary={stopTimesSummary(d?.required_weight_kg ?? null, d?.required_volume_cbm ?? null)}
                              // Stop times are what happened on the road: nothing to
                              // fill in before the delivery starts (server refuses too).
                              canEdit={(roleView === 'admin' || roleView === 'operations_manager') && !bookingReadOnly
                                && ['in_transit', 'delivered', 'completed', 'failed'].includes(String(detail.status))}
                              allowed={canEdit}
                            />
                          </CollapsibleSection>
                        )}
                        {/* What the client changed when resubmitting after a rejection,
                            so the approver sees the old values (and files) next to the new. */}
                        {resubmissionsOf(detail) > 0 && (
                          <CollapsibleSection key={`rev-${detail.booking_id}`} title="Changes after Rejection"
                            defaultOpen={showStageActions}>
                            <ResubmissionChanges key={`rev-${detail.booking_id}`} bookingId={detail.booking_id}
                              resubmissionCount={resubmissionsOf(detail)} look="booking" />
                          </CollapsibleSection>
                        )}
                        {/* Figma "transaction_history/History" (2026-11-26): Approvals,
                            Transaction Activities, Transit Activities — the same cards as
                            Transaction History. Read when opened, not before. */}
                        <CollapsibleSection key={`hist-${detail.booking_id}`} title="History" lazy>
                          <BookingHistorySection bookingId={detail.booking_id} resubmissionCount={resubmissionsOf(detail)} />
                        </CollapsibleSection>
                      </div>
                    </PanelReadyGate>
                  )}
                </div>
                {/* "Next card ⌄": jumps card by card down the panel. */}
                {detail && !detailLoading && <NextCardJumper key={detail.booking_id} scrollRef={panelScrollRef} />}
              </motion.aside>
            </>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}


/**
 * Each portal's Transit Tracking page. The General Manager has no Transit
 * Tracking module, so their banner names it without a link.
 */
const TRACKING_PATH: Record<BookingRoleView, string | null> = {
  admin:              '/admin/transit-tracking',
  operations_manager: '/operations_admin/transit-tracking',
  general_manager:    null,
}

/**
 * Figma booking status (2026-12-01): "The driver started the trip on [date],
 * [time]. Track the live location in the Transit Tracking module." The link
 * opens this booking's route there (?booking=).
 */
function TripStartedBanner({ startedAt, trackingHref }: { startedAt: string; trackingHref: string | null }) {
  const at   = parseDbTimestamp(startedAt)
  const date = at.toLocaleDateString('en-US', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric' })
  const time = at.toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' })
  return (
    <div
      className="flex items-start gap-3 rounded-xl border px-4 py-3 font-[family-name:var(--font-alegreya-sc)] font-bold text-[15px] leading-snug"
      style={{ borderColor: 'rgba(77,249,237,0.7)', background: 'rgba(77,249,237,0.16)', color: PALETTE.cyan }}
    >
      <Truck size={20} strokeWidth={2} className="shrink-0 mt-0.5" aria-hidden />
      <p className="m-0 min-w-0 break-words">
        The driver started the trip on {date}, {time}. Track the live location in the{' '}
        {trackingHref ? (
          <Link href={trackingHref} className="underline underline-offset-2">Transit Tracking</Link>
        ) : (
          'Transit Tracking'
        )}{' '}
        module.
      </p>
    </div>
  )
}

/** "1,200 kg · 4.5 CBM" under the Stop Times title. */
function stopTimesSummary(weightKg: number | null, volumeCbm: number | null): string | null {
  const parts = [
    weightKg ? `${weightKg.toLocaleString('en-PH', { maximumFractionDigits: 2 })} kg` : null,
    volumeCbm ? `${volumeCbm.toLocaleString('en-PH', { maximumFractionDigits: 4 })} CBM` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}
