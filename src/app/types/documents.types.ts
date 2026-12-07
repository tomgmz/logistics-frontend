/**
 * Document Management — mirrors logistics-backend/src/types/documents.types.ts.
 *
 * Derived documents (client attachments, driver proof photos, fleet photos and
 * receipts) are read-only evidence from other flows. Only staff documents —
 * paperwork attached from this page — can be archived.
 */

/**
 * Staff paperwork types. Contract is no longer uploaded (user 2026-11-27) and
 * stays only so older, archived contract files still read as "Contract".
 * Proof of Delivery, Proof of Pickup (2026-12-01) and Other go on a booking; Other carries the type the
 * uploader typed in and is staff only.
 */
export const STAFF_DOCUMENT_TYPES = [
  'contract',
  'proof_of_delivery',
  'proof_of_pickup',
  'vehicle_registration',
  'vehicle_insurance',
  'other',
] as const
export type StaffDocumentType = (typeof STAFF_DOCUMENT_TYPES)[number]

/** What can be picked when uploading to a booking. */
export const BOOKING_DOCUMENT_TYPES = ['proof_of_delivery', 'proof_of_pickup', 'other'] as const satisfies readonly StaffDocumentType[]

/** What can be picked when uploading to a vehicle (its Fleet folder). */
export const VEHICLE_DOCUMENT_TYPES = ['vehicle_registration', 'vehicle_insurance', 'other'] as const satisfies readonly StaffDocumentType[]

/** Where an upload is filed. No review step: an upload counts at once (user 2026-11-27). */
export type UploadTarget = 'booking' | 'vehicle'

export interface VehicleOption {
  truck_id:     string
  plate_number: string | null
  /** Model and type. */
  description:  string | null
}

/** The longest type an uploader may type in for Other (the backend's OTHER_LABEL_MAX). */
export const OTHER_LABEL_MAX = 60

export const DERIVED_DOCUMENT_TYPES = [
  'transaction_document',
  'pickup_proof',
  'delivery_proof',
  'odometer_photo',
  'service_receipt',
] as const
export type DerivedDocumentType = (typeof DERIVED_DOCUMENT_TYPES)[number]

export type LibraryDocumentType = StaffDocumentType | DerivedDocumentType

// Spelled out in full — the UI never shows abbreviations (DTR, POD, PO).
export const DOCUMENT_TYPE_LABELS: Record<LibraryDocumentType, string> = {
  transaction_document: 'Transaction Document',
  pickup_proof:         'Pickup Proof',
  delivery_proof:       'Delivery Proof',
  odometer_photo:       'Odometer Photo',
  service_receipt:      'Service Receipt',
  proof_of_delivery:    'Proof of Delivery',
  proof_of_pickup:      'Proof of Pickup',
  other:                'Other',
  contract:             'Contract',
  vehicle_registration: 'Vehicle Registration',
  vehicle_insurance:    'Insurance',
}

/** A row's type as shown: Other reads "Other: <what was typed>". */
export function documentTypeLabel(d: { doc_type: LibraryDocumentType; other_label?: string | null }): string {
  if (d.doc_type === 'other' && d.other_label) return `Other: ${d.other_label}`
  return DOCUMENT_TYPE_LABELS[d.doc_type] ?? d.doc_type
}

export type DocumentSource = 'client' | 'driver' | 'fleet' | 'staff'

export const DOCUMENT_SOURCE_LABELS: Record<DocumentSource, string> = {
  client: 'Client',
  driver: 'Driver',
  fleet:  'Fleet Manager',
  staff:  'Staff Upload',
}

export type ReviewStatus = 'pending' | 'approved' | 'rejected'

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending:  'Awaiting Review',
  approved: 'Approved',
  rejected: 'Rejected',
}

export interface LibraryDocument {
  doc_key:          string
  doc_type:         LibraryDocumentType
  /** `client`: a contract, filed under the client rather than a booking. */
  doc_group:        'booking' | 'fleet' | 'client'
  source:           DocumentSource
  file_url:         string
  file_name:        string
  uploaded_at:      string | null
  detail:           string | null
  notes:            string | null
  override_reason:  string | null
  booking_id:       string | null
  reference_number: string | null
  booking_status:   string | null
  company_name:     string | null
  client_id:        string | null
  /** Other only: the type the uploader typed in. */
  other_label:      string | null
  truck_id:         string | null
  plate_number:     string | null
  uploaded_by:      string | null
  uploaded_by_name: string | null
  uploaded_by_role: string | null
  document_id:      string | null
  review_status:    ReviewStatus | null
  rejection_reason: string | null
  reviewed_at:      string | null
  reviewed_by_name: string | null
  archived_at:      string | null
  bytes:            number | null
}

export interface DocumentCounts {
  total:          number
  pending_review: number
  by_type:        Partial<Record<LibraryDocumentType, number>>
}

export interface DocumentFilters {
  search?:        string
  types?:         LibraryDocumentType[]
  group?:         'booking' | 'fleet' | 'client'
  review_status?: ReviewStatus
  booking_id?:    string
  /** A client's Contract folder (with group 'client'). */
  client_id?:     string
  /** A vehicle's folder. */
  truck_id?:      string
  date_from?:     string
  date_to?:       string
  archived?:      'hide' | 'only'
  sort?:          'asc' | 'desc'
}

export interface DocumentPage {
  data:   LibraryDocument[]
  total:  number
  page:   number
  limit:  number
  counts: DocumentCounts
}

/** A folder row: a client, one of its bookings, or a vehicle (see backend findFolders). */
export interface DocumentFolder {
  id:             string | null
  name:           string | null
  client_id:      string | null
  company_name:   string | null
  booking_status: string | null
  schedule_date:  string | null
  booking_count:  number
  file_count:     number
  pending_review: number
  last_upload:    string | null
  /** vehicles level only (Fleet table): status, type, model, photo, regular driver. */
  vehicle_status?:  string | null
  vehicle_type?:    string | null
  model_name?:      string | null
  model_image_url?: string | null
  driver_name?:     string | null
  /** bookings level only: what the status sub-tags read (BookingStatusTag). */
  delayed_since?:            string | null
  delay_minutes?:            number | null
  delay_max_minutes?:        number | null
  paused_at?:                string | null
  pause_reason?:             string | null
  late_start_for?:           string | null
  stopped_since?:            string | null
  stopped_checked_at?:       string | null
  no_location_since?:        string | null
  no_location_checked_at?:   string | null
  breakdown_reported_at?:    string | null
  breakdown_kind?:           string | null
  client_issue_reported_at?: string | null
  client_issue_resolved_at?: string | null
  client_issue_note?:        string | null
  resubmission_count?:       number | null
}

export type DocumentFolderLevel = 'clients' | 'bookings' | 'vehicles'

export interface ClientOption {
  client_id:    string
  company_name: string | null
}

export interface BookingOption {
  booking_id:       string
  reference_number: string | null
  status:           string
  schedule_date:    string | null
  company_name:     string | null
}

/**
 * One drop-off of a booking and its proof (2026-11-27). "missing": recorded
 * delivered without a photo and no Proof of Delivery uploaded for it yet;
 * null: nothing owed.
 */
export type DropoffProofState = 'missing' | null

/** A Proof of Delivery / Pickup uploaded for one drop-off or run, with who uploaded it (2026-12-02). */
export interface ProofDocument {
  document_id:      string
  /** A sealed link; open it with FileViewButton. */
  file_url:         string
  file_name:        string
  uploaded_at:      string
  uploaded_by_name: string | null
  uploaded_by_role: string | null
}

export interface DropoffProof {
  destination_id: string
  sequence_order: number
  address:        string
  status:         string
  proof_state:    DropoffProofState
  /** Newest first. Absent from an older server. */
  documents?:     ProofDocument[]
}

/**
 * One run's pickup and its proof (2026-12-01). "missing": recorded loaded
 * without a photo and no Proof of Pickup uploaded for it yet; null: nothing owed.
 */
export interface PickupProof {
  trip_id:     string
  trip_number: number
  picked_up:   boolean
  proof_state: DropoffProofState
  /** Newest first. Absent from an older server. */
  documents?:  ProofDocument[]
}

export type PreviewKind = 'image' | 'pdf' | 'other'

/** How the file can be shown in the browser, judged from its URL. */
export function previewKind(url: string): PreviewKind {
  const path = url.split('?')[0].toLowerCase()
  if (/\.(jpe?g|png|webp|gif|heic|heif|avif)$/.test(path)) return 'image'
  if (path.endsWith('.pdf')) return 'pdf'
  return 'other'
}

/**
 * Saves the file instead of opening it. File links are signed and expire, so
 * the name cannot be forced through the URL; the file is fetched and saved
 * from a blob instead. Files never open in a new tab (the storage link must
 * not be exposed), so a refused fetch (storage CORS, expired link) is a toast.
 */
export async function downloadFile(url: string, fileName: string): Promise<void> {
  try {
    // Through a single-use pass (lib/files/fileAccess): the link alone opens
    // nothing. A file already shown on the page is reused, not fetched again.
    const { loadStoredFile, isSealedFileLink } = await import('@/lib/files/fileAccess')
    if (isSealedFileLink(url)) {
      saveBlob((await loadStoredFile(url)).blob, fileName)
      return
    }
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) throw new Error(String(res.status))
    saveBlob(await res.blob(), fileName)
  } catch {
    const { default: toast } = await import('react-hot-toast')
    toast.error('The file could not be downloaded. Refresh the page and try again.')
  }
}

/** Hands a file built in the browser to the user as a download. */
export function saveBlob(blob: Blob, fileName: string): void {
  const href = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = href
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Safari reads the blob after click() returns; revoke it later, not now.
  setTimeout(() => URL.revokeObjectURL(href), 60_000)
}

export function fileSizeLabel(bytes: number | null): string | null {
  if (!bytes) return null
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
