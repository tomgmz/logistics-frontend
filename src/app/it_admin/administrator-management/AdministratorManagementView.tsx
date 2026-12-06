'use client'

import TableEmptyState from '@/components/ui/TableEmptyState'
import Pagination from '@/components/ui/Pagination'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import { useState, useEffect, useCallback, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { unmaskId, useLinkedAccountSearch, useTidyIdParam } from '@/lib/masked-id'
import { motion, AnimatePresence } from 'framer-motion'
import {
  ShieldCheck as ShieldCheckIcon, UserPlus,
  Pencil, Eye, ShieldCheck, ShieldOff, Archive, ArchiveRestore, SlidersHorizontal,
  AlertTriangle,
} from 'lucide-react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import type {
  UserTab, AnyUser, UserStatus, AdminUser,
} from '@/app/types/admin/user-management.types'
import {
  userService, adminService,
  generalManagerService,
  fleetAdminService, operationsAdminService,
} from '@/lib/services/admin/user-management.service'
import { appToast } from '@/lib/toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { isManagedRole } from '@/constants/modules'
import UserFormModal from '@/app/admin/user-management/UserFormModal'
import UserManagementClient from '@/app/admin/user-management/UserManagementClient'
import { useRecordLocks } from '@/lib/hooks/useRecordLock'
import { RecordLockBadge } from '@/components/ui/RecordLockBanner'
import PermissionsModal from './PermissionsModal'
import AccountTypePicker, { type AccountTypeOption } from '@/components/admin/AccountTypePicker'
import PasswordResetQueue from '@/components/admin/PasswordResetQueue'
import ModuleSectionTabs, { type ModuleSection } from '@/components/admin/ModuleSectionTabs'
import { passwordResetService } from '@/lib/services/admin/password-reset.service'

import FilterBar, { type FilterValues } from '@/components/ui/FilterBar'
import { TableCard } from '@/components/ui/untitled/table-card'
import { Button } from '@/components/ui/untitled/button'
import { TabsMinimal } from '@/components/ui/untitled/tabs'
import { UserPlus01 as UserPlusIcon } from '@untitledui/icons'
import RowActionMenu, { type RowAction } from '@/components/ui/RowActionMenu'
import AccountActionConfirm, { statusConfirmCopy, type AccountConfirm } from '@/components/admin/AccountActionConfirm'
import { useAccountSecurity } from '@/components/admin/AccountSecurityActions'
import { useServerTable } from '@/lib/hooks/useServerTable'
import { TruncatedText } from '@/components/ui/TruncatedText'
import { ORDER_LABELS, isReversed, orderField, orderRules, reverseParam, withoutOrder } from '@/lib/table-order'
import { Tip } from '@/components/ui/tooltip'
type AdminMgmtTab = Extract<
  UserTab,
  'admins' | 'general-managers' | 'fleet-admins' | 'operations-admins'
>
// The form also opens an archived IT Administrator from the Archive (view
// only, 2026-12-06); there is no IT Administrators tab or create.
type FormTab = AdminMgmtTab | 'it-admins'
// 'password-resets' is a queue, not a user list, so it renders its own panel and
// skips the fetch/search/paginate machinery below.
// The dropdown below filters the directory by role. Password resets are a queue
// you act on, not a slice of the directory, so they are a top-level section
// instead - see ModuleSectionTabs.
// 'archived': every archived staff account, shown only by the Archive module
// (`archive` prop, 2026-11-11), never as a tab on this page.
type TabValue = AdminMgmtTab | 'all' | 'archived'

// Kept for the ?tab=password-resets deep-link a reset notification sends.
const RESETS_DEEPLINK = 'password-resets'

const TABS: { key: TabValue; label: string }[] = [
  { key: 'all',                label: 'All Administrators'  },
  { key: 'admins',             label: 'Company Administrators'      },
  { key: 'general-managers',   label: 'General Managers'    },
  { key: 'fleet-admins',       label: 'Fleet Managers'      },
  { key: 'operations-admins',  label: 'Operations Managers' },
]

// The archived list's Role filter (Archive module).
const ROLE_OPTIONS = [
  { value: 'admin',              label: 'Company Administrator' },
  { value: 'general_manager',    label: 'General Manager' },
  { value: 'fleet_manager',      label: 'Fleet Manager' },
  { value: 'operations_manager', label: 'Operations Manager' },
  // Archived IT Administrators, view only (2026-12-06): the role changes hands
  // only through the handover, so they have no Restore.
  { value: 'it_admin',           label: 'IT Administrator' },
]

const NEW_ACCOUNT_TYPES: AccountTypeOption<AdminMgmtTab>[] = [
  { key: 'admins',            label: 'Company Administrator', hint: 'Manages users, bookings and company settings.' },
  { key: 'general-managers',  label: 'General Manager',       hint: 'Approves client bookings.' },
  { key: 'operations-admins', label: 'Operations Manager',    hint: 'Plans trips and assigns the vehicle and driver.' },
  { key: 'fleet-admins',      label: 'Fleet Manager',         hint: 'Looks after vehicles, maintenance and odometer checks.' },
]

const muiTheme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: '#4df9ed' },
    background: { paper: '#1b1b1b' },
  },
})

// Rows per page: 10 on a phone, 20 on anything wider (the user's call, 2026-10-25).

async function updateStatus(tab: AdminMgmtTab, id: string, status: UserStatus, reason = '', notify = false): Promise<void> {
  const svcMap = {
    admins:              adminService,
    'general-managers':  generalManagerService,
    'fleet-admins':      fleetAdminService,
    'operations-admins': operationsAdminService,
  } as const

  const svc = svcMap[tab]

  if (status === 'active')      return svc.activate(id).then()
  if (status === 'deactivated') return svc.deactivate(id, reason, notify).then()
  if (status === 'archived')    return svc.remove(id)

  return svc.update(id, { status } as never).then()
}

const SERVICE_FOR_TAB = {
  admins:              adminService,
  'general-managers':  generalManagerService,
  'fleet-admins':      fleetAdminService,
  'operations-admins': operationsAdminService,
} as const

// Archived accounts come from /admin/users?status=archived (the per-role lists
// hide them), in the Archive module only. "Status: All" means every current status.
function displayName(u: AnyUser): string {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email
}

function tabFromRole(role: string): AdminMgmtTab {
  switch (role) {
    case 'admin':            return 'admins'
    case 'general_manager':  return 'general-managers'
    case 'fleet_manager':      return 'fleet-admins'
    case 'operations_manager': return 'operations-admins'
    default:                 return 'admins'
  }
}

// The table format (Figma 3234:1321): the name bold cyan, the rest bold white,
// headers grey small caps. Spacing and sizes come from .data-table (globals.css).
const TD_NAME   = 't-name'
const TD_MUTED  = ''
const TD_BADGE  = ''




/** Long addresses are cut short with an ellipsis at the edge of their column. */
function EmailText({ value }: { value: string | null | undefined }) {
  return <TruncatedText className="max-lg:max-w-[170px]">{value ?? '—'}</TruncatedText>
}

const STATUS_CFG: Record<UserStatus, { label: string; cls: string }> = {
  active:             { label: 'Active',      cls: 'bg-[#4df9ed]/[0.24] text-[#4df9ed] border-[#4df9ed]' },
  inactive:           { label: 'Inactive',    cls: 'bg-[#8a38f5]/[0.12] text-[#8a38f5] border-[#8a38f5]' },
  deactivated:        { label: 'Deactivated', cls: 'bg-[#ff7a30]/20 text-[#ff7a30] border-[#ff7a30]'     },
  archived:           { label: 'Archived',    cls: 'bg-[#ffea00]/20 text-[#ffea00] border-[#ffea00]'     },
  permanently_locked: { label: 'Locked',      cls: 'bg-[#f62626]/20 text-[#f62626] border-[#f62626]'     },
}

// The Status dropdown's choices, in the badge order. No Revoked (status 'inactive'): only a vendor
// driver whose app access was revoked is ever Inactive, never a staff account.
// No Archived either: archived accounts have their own tab.
const STATUS_OPTIONS = (Object.keys(STATUS_CFG) as UserStatus[])
  .filter((s) => s !== 'inactive' && s !== 'archived')
  .map((s) => ({ value: s, label: STATUS_CFG[s].label }))

// Figma 3234:1321: the role pill is an outline in the role's colour with white
// text (no fill), in the fixed palette.
const ROLE_COLORS: Record<string, string> = {
  admin:              'border-[#3af626]',
  it_admin:           'border-[#4df9ed]',
  general_manager:    'border-[#f62626]',
  fleet_manager:      'border-[#8a38f5]',
  operations_manager: 'border-[#ffea00]',
}

const ROLE_LABELS: Record<string, string> = {
  admin:            'Company Administrator',
  it_admin:         'IT Administrator',
  general_manager:  'General Manager',
  fleet_manager:      'Fleet Manager',
  operations_manager: 'Operations Manager',
}

function StatusBadge({ status }: { status: UserStatus }) {
  const { label, cls } = STATUS_CFG[status] ?? STATUS_CFG.inactive
  return (
    <span className={`t-badge min-w-[62px] 3xl:min-w-[70px] ${cls}`}>
      {label}
    </span>
  )
}

function RoleBadge({ role }: { role: string }) {
  const cls   = ROLE_COLORS[role]  ?? 'border-[#818181]'
  const label = ROLE_LABELS[role]  ?? role.replace(/_/g, ' ')
  return (
    <span className={`t-badge text-white ${cls}`}>
      {label}
    </span>
  )
}

interface RowMenuProps {
  user: AnyUser
  onView: () => void
  onEdit: () => void
  onManageAccess: () => void
  onStatusChange: (s: UserStatus) => void
  /** Reset Password (useAccountSecurity). */
  security: RowAction[]
  /** Someone else has this account open for editing: no actions until they finish. */
  lockedBy?: string
}

/** Someone else is editing the account: their name, and View (read-only) still works. */
function LockedRow({ holder, onView }: { holder: string; onView: () => void }) {
  return (
    <div className="flex items-center justify-end gap-1.5">
      <RecordLockBadge holder={holder} />
      <Tip label="View Details"><button onClick={onView} aria-label="View Details"
        className="rounded-md p-1.5 text-[#818181] transition [@media(hover:hover)]:hover:bg-[#2a2a2a] [@media(hover:hover)]:hover:text-white">
        <Eye size={15} />
      </button></Tip>
    </div>
  )
}

function staffName(u: AnyUser): string {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email
}

function RowMenu({ user, onView, onEdit, onManageAccess, onStatusChange, security, lockedBy }: RowMenuProps) {
  if (lockedBy) return <LockedRow holder={lockedBy} onView={onView} />

  const status: RowAction[] = ([
    { status: 'active'      as UserStatus, label: 'Activate',   icon: <ShieldCheck size={15} />, tone: 'default' as const, description: 'Let them sign in again' },
    { status: 'deactivated' as UserStatus, label: 'Deactivate', icon: <ShieldOff size={15} />,   tone: 'caution' as const, description: 'Sign them out and block sign-in' },
    { status: 'archived'    as UserStatus, label: 'Archive',    icon: <Archive size={15} />,     tone: 'warning' as const, description: 'Remove from the list; can be restored' },
  ]).filter((a) => a.status !== user.status).map((a) => ({
    label: a.label, icon: a.icon, tone: a.tone, section: 'Account', description: a.description,
    onSelect: () => onStatusChange(a.status),
  }))

  const actions: RowAction[] = [
    { label: 'View Details', icon: <Eye size={15} />, onSelect: onView, section: 'Details', description: 'Open the account read-only' },
    // Every list, All Administrators included: openEdit picks the form from the row's role.
    { label: 'Edit', icon: <Pencil size={15} />, onSelect: onEdit, section: 'Details', description: 'Change their details' },
    ...(isManagedRole(user.role)
      ? [{ label: 'Manage Access', icon: <SlidersHorizontal size={15} />, tone: 'accent' as const, onSelect: onManageAccess,
           section: 'Details', description: 'Read Only or Manage All per module' }]
      : []),
    ...status,
    ...security,
  ]
  return <RowActionMenu actions={actions} heading={staffName(user)} subheading={user.email} iconSize={18} />
}

function TableSkeleton({ cols, rows }: { cols: number; rows: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i}>
          {Array.from({ length: cols }).map((_, j) => (
            <td key={j}>
              <div
                className="h-3 animate-pulse rounded bg-[#2a2a2a]"
                style={{ width: j === 0 ? '140px' : j === cols - 1 ? '60px' : '100px', animationDelay: `${i * 40}ms` }}
              />
              {j === 0 && (
                <div className="mt-1.5 h-2.5 animate-pulse rounded bg-[#2a2a2a]" style={{ width: '80px', animationDelay: `${i * 40 + 20}ms` }} />
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

/** The archived view's row menu: look at the account, or bring it back. */
function ArchivedRowMenu({ user, onView, onRestore, lockedBy }: {
  user:      AnyUser
  onView:    () => void
  onRestore: () => void
  lockedBy?: string
}) {
  if (lockedBy) return <LockedRow holder={lockedBy} onView={onView} />
  const actions: RowAction[] = [
    { label: 'View Details', icon: <Eye size={15} />, onSelect: onView, section: 'Details', description: 'Open the account read-only' },
    // An IT Administrator comes back only through the handover's Bring Back
    // This Account (one may hold the role at a time), never from here.
    ...(user.role === 'it_admin' ? [] : [
      { label: 'Restore', icon: <ArchiveRestore size={15} />, tone: 'accent' as const, onSelect: onRestore, section: 'Account', description: 'Bring the account back as Active' },
    ]),
  ]
  return <RowActionMenu actions={actions} heading={staffName(user)} subheading={user.email} iconSize={18} />
}

function EmptyState({ tab, onAdd, archived = false, filtered, onClear }: { tab: TabValue; onAdd: () => void; archived?: boolean; filtered: boolean; onClear: () => void }) {
  const label = tab === 'all' || tab === 'archived' ? 'administrator accounts' : TABS.find(t => t.key === tab)?.label.toLowerCase() ?? tab
  return (
    <TableEmptyState
      icon={ShieldCheckIcon}
      filtered={filtered}
      onClear={onClear}
      title={filtered ? undefined : archived ? `No archived ${label}` : `No ${label} yet`}
      message={filtered
        ? `No ${label} match your search or filters.`
        : archived ? `Archived ${label} appear here.` : `${label.charAt(0).toUpperCase() + label.slice(1)} appear here once they are added.`}
      action={tab !== 'all' && tab !== 'archived' && !archived && (
        <button
          onClick={onAdd}
          className="flex items-center gap-2 rounded-lg bg-[#4df9ed] px-4 py-2 text-sm font-semibold text-[#0a0a0a] transition [@media(hover:hover)]:hover:bg-[#7bfbf5]"
        >
          <UserPlus size={14} /> Add First Account
        </button>
      )}
    />
  )
}

const SHARED_HEADERS = ['Name', 'Email', 'Phone', 'Role', 'Status']

// Only the user-list tabs have table headers; the resets tab brings its own table.
const HEADERS: Record<TabValue, string[]> = {
  all:                 SHARED_HEADERS,
  admins:              SHARED_HEADERS,
  'general-managers':  SHARED_HEADERS,
  'fleet-admins':      SHARED_HEADERS,
  'operations-admins': SHARED_HEADERS,
  archived:            SHARED_HEADERS,
}

function renderCells(user: AnyUser) {
  const u = user as AdminUser
  const name = [u.first_name, u.middle_name, u.last_name, u.suffix].filter(Boolean).join(' ') || '—'
  return (
    <>
      <td className={TD_NAME}>{name}</td>
      <td className={TD_MUTED}><EmailText value={u.email} /></td>
      <td className={TD_MUTED}>{u.phone ?? '—'}</td>
      <td className={TD_BADGE}><RoleBadge role={u.role} /></td>
      <td className={TD_BADGE}><StatusBadge status={u.status} /></td>
    </>
  )
}

export default function AdministratorManagementView({ archive }: {
  /**
   * The Archive module's tab switcher. When given, this is the archived staff
   * list only: no section tabs, no Create Administrator, an "Archived" count only.
   */
  archive?: ReactNode
} = {}) {
  const searchParams = useSearchParams()
  // A password-reset notification deep-links here as ?tab=password-resets&request=…
  const deepLinkTab    = searchParams.get('tab')
  // A masked code (or an older link's raw id, rewritten to the code).
  const rawRequest     = searchParams.get('request')
  const focusRequestId = unmaskId('request', rawRequest)
  useTidyIdParam('request', 'request', rawRequest)
  // "Email not delivered" / "Account locked" / "signed out for safety" open the
  // directory on that account: ?account=<masked email> (older links ?search=<email>).
  const linkedSearch   = useLinkedAccountSearch(searchParams)

  const [section,          setSection]          = useState<ModuleSection>(
    archive ? 'directory'
      : deepLinkTab === RESETS_DEEPLINK ? 'password-resets'
      // "Account signed out for safety" for a client or driver: ?tab=people&search=<email>
      : deepLinkTab === 'people' ? 'people'
      : 'directory',
  )
  // Opens on All Administrators: every staff account at once.
  const homeTab: TabValue = archive ? 'archived' : 'all'
  const [activeTab,        setActiveTab]        = useState<TabValue>(homeTab)
  const [resetCount,       setResetCount]       = useState(0)
  const [searchInput,      setSearchInput]      = useState(linkedSearch)
  const [search,           setSearch]           = useState(linkedSearch)
  const [showForm,         setShowForm]         = useState(false)
  const [editUser,         setEditUser]         = useState<AnyUser | null>(null)
  const [formViewOnly,     setFormViewOnly]     = useState(false)
  const [formTab,          setFormTab]          = useState<FormTab>('admins')
  const [showTypePicker,   setShowTypePicker]   = useState(false)
  // The confirm pop-up in front of Activate / Deactivate / Archive / Restore.
  const [confirmAction,    setConfirmAction]    = useState<AccountConfirm | null>(null)
  const [permUser,         setPermUser]         = useState<AnyUser | null>(null)
  const userLocks = useRecordLocks('user')
  // The Status dropdown: one status at a time; none picked is "Status: All", every
  // current status. On the archived list the same dropdown picks a role instead.
  // Archived rows get a Restore action.
  const [statusFilter,     setStatusFilter]     = useState<FilterValues>([])
  const [reverse,          setReverse]          = useState(false)
  const showArchived = activeTab === 'archived'
  const statusPick   = showArchived ? 'archived' : statusFilter.find((r) => r.field === 'status')?.value ?? null
  const rolePick     = showArchived ? statusFilter.find((r) => r.field === 'role')?.value ?? null : null
  const isResetsTab = section === 'password-resets'
  // Clients & Drivers: the Company Admin's directory in IT Administrator mode
  // (status, restore and vendor passkey access; no add or edit).
  const isPeopleTab = section === 'people'

  // Seeded once on mount so the tab can show a badge before anyone opens it -
  // the panel itself only fetches when mounted, which is too late to tell someone
  // there is work waiting. Best effort: a failure just means no badge.
  const loadResetCount = useCallback(() => {
    passwordResetService.list()
      .then((rows) => setResetCount(rows.filter((r) => r.status === 'pending' || r.status === 'expired').length))
      .catch(() => {})
  }, [])

  useEffect(() => { loadResetCount() }, [loadResetCount])

  useLiveTable(['live:password_resets'], loadResetCount)

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 400)
    return () => clearTimeout(t)
  }, [searchInput])

  // Server-side pages (10 on phones, 20 from tablet up): the server builds the
  // tab's list, applies the Status pick and the search, and sends one page.
  // `meta.tab` keeps a response for a tab
  // already left off the screen. The resets panel and Clients & Drivers load
  // their own data.
  const directoryTab = activeTab === 'all' || activeTab === 'archived' ? 'all-admins' : activeTab
  // The archived list and the current All list share the server's tab, so the
  // response is matched to the page tab, not the server's.
  const viewTab = activeTab
  const sent = [
    ...(statusPick ? [{ field: 'status', op: 'is', value: statusPick }] : []),
    ...(rolePick   ? [{ field: 'role',   op: 'is', value: rolePick }]   : []),
  ]
  const table = useServerTable(
    async (q) => {
      const tab = viewTab
      const res = await userService.getDirectory({
        ...q,
        tab: directoryTab,
        ...(sent.length && { filters: JSON.stringify(sent) }),
        ...(search && { search }),
        ...reverseParam(reverse),
      })
      return { data: res.data, meta: { ...res.meta, tab } }
    },
    `${viewTab}|${statusPick ?? ''}|${rolePick ?? ''}|${search}|${reverse}`,
    {
      enabled:      !isResetsTab && !isPeopleTab,
      errorMessage: 'Failed to load accounts. Check your connection or permissions.',
      cacheKey:     'administrator-management',
    },
  )
  const tableReady = table.meta?.tab === viewTab
  const loading    = table.loading || !tableReady
  const fetching   = table.fetching
  const error      = table.error
  const { page, setPage, pageSize, total, totalPages } = table
  const users      = tableReady ? table.rows : []

  // Someone else (or the driver app) changed an account: re-read the open tab.
  useLiveTable(['live:users'], () => {
    if (isResetsTab || isPeopleTab) return
    void table.reload(true)
  })

  // A new tab or status starts with an empty search box (page 1 comes with it),
  // reset during render so the old search is never sent with the new tab.
  const viewKey = `${activeTab}|${section}|${statusPick ?? ''}`
  const [lastViewKey, setLastViewKey] = useState(viewKey)
  if (viewKey !== lastViewKey) {
    setLastViewKey(viewKey)
    setSearch('')
    setSearchInput('')
  }
  // Another "Email not delivered" tapped while already here: show that account.
  const [lastLinkedSearch, setLastLinkedSearch] = useState(linkedSearch)
  if (linkedSearch !== lastLinkedSearch) {
    setLastLinkedSearch(linkedSearch)
    if (linkedSearch) {
      setSection('directory')
      setActiveTab(homeTab)
      // Mark the view as already seen, so the reset above keeps this search.
      setLastViewKey(`${homeTab}|directory|${statusPick ?? ''}`)
      setSearchInput(linkedSearch)
      setSearch(linkedSearch)
    }
  }

  /** Reload whichever user list is showing. A no-op on the resets panel, which owns its own data. */
  const reloadTable = table.reload
  const refetchCurrentTab = useCallback(async () => {
    if (isResetsTab) return
    await reloadTable()
  }, [isResetsTab, reloadTable])

  // Reset Password (shown once), Deactivate with a reason, Activate with a reset.
  const security = useAccountSecurity(refetchCurrentTab)

  function handleStatusChange(user: AnyUser, status: UserStatus) {
    const serviceTab = activeTab === 'all' || activeTab === 'archived'
      ? tabFromRole(user.role)
      : activeTab
    if (status === 'active' || status === 'deactivated') {
      security.confirmStatus(
        user, status, statusConfirmCopy(displayName(user), status),
        (reason, notify) => updateStatus(serviceTab, user.user_id, status, reason, notify),
      )
      return
    }
    // Archive is confirmed in a pop-up first.
    setConfirmAction({
      ...statusConfirmCopy(displayName(user), status),
      run: async () => {
        try {
          await appToast.promise(
            updateStatus(serviceTab, user.user_id, status),
            {
              loading: 'Updating account…',
              success: `Status updated → ${STATUS_CFG[status].label}`,
              error:   (e) => getApiErrorMessage(e, 'Failed to update account.'),
            },
            { action: 'update-status', entityId: user.user_id },
          )
          await refetchCurrentTab()
        } catch { /* handled by toast */ }
      },
    })
  }

  function handleRestore(user: AnyUser) {
    setConfirmAction({
      title:        `Restore ${displayName(user)}?`,
      description:  'The account comes back as Active and they can sign in again.',
      confirmLabel: 'Restore',
      run: async () => {
        try {
          await appToast.promise(
            SERVICE_FOR_TAB[tabFromRole(user.role)].restore(user.user_id),
            {
              loading: 'Restoring account…',
              success: `${displayName(user)} restored and can sign in again.`,
              error:   (e) => getApiErrorMessage(e, 'Failed to restore the account.'),
            },
            { action: 'restore-user', entityId: user.user_id },
          )
          await refetchCurrentTab()
        } catch { /* handled by toast */ }
      },
    })
  }

  function openEdit(user: AnyUser, viewOnly = false) {
    const tab: FormTab = user.role === 'it_admin' ? 'it-admins'
      : activeTab === 'all' || activeTab === 'archived' ? tabFromRole(user.role)
      : activeTab
    setFormTab(tab)
    setEditUser(user)
    setFormViewOnly(viewOnly)
    setShowForm(true)
  }

  // "Create Administrator" asks for the account type first; the form opens once one is picked.
  // Only one General Manager that isn't archived (backend users_one_general_manager):
  // the picker greys the option out while one exists. Read fresh on every opening,
  // and greyed out until that read is back (null), so it can't be picked in the
  // moment before the answer arrives. A failed read leaves it to the server.
  const [hasGeneralManager, setHasGeneralManager] = useState<boolean | null>(null)
  // On a role's own tab the button opens that role's form straight away; the
  // type picker is for All Administrators only.
  const tabAccountType: AdminMgmtTab | null =
    NEW_ACCOUNT_TYPES.find((t) => t.key === activeTab)?.key ?? null
  const addLabel = tabAccountType
    ? `Add ${NEW_ACCOUNT_TYPES.find((t) => t.key === tabAccountType)!.label}`
    : 'Create Administrator'
  const [checkingGeneralManager, setCheckingGeneralManager] = useState(false)

  async function openCreate() {
    if (tabAccountType === 'general-managers') {
      // Same one-General-Manager rule as the picker; checked before the form opens.
      setCheckingGeneralManager(true)
      try {
        const list = await generalManagerService.getAll()
        if (list.some((u) => u.status !== 'archived')) {
          appToast.error('There is already a General Manager. Archive the current one first.')
          return
        }
      } catch { /* the server still refuses a second one */ }
      finally { setCheckingGeneralManager(false) }
      createAccount('general-managers')
      return
    }
    if (tabAccountType) { createAccount(tabAccountType); return }
    setHasGeneralManager(null)
    setShowTypePicker(true)
    generalManagerService.getAll()
      .then((list) => setHasGeneralManager(list.some((u) => u.status !== 'archived')))
      .catch(() => setHasGeneralManager(false))
  }

  function createAccount(type: AdminMgmtTab) {
    setShowTypePicker(false)
    setFormTab(type)
    setEditUser(null)
    setFormViewOnly(false)
    setShowForm(true)
  }


  const colCount = isResetsTab ? 1 : HEADERS[activeTab].length + 1

  // Staff, then clients and drivers, then the one reset queue for everybody.
  const sectionTabs = (
    <ModuleSectionTabs
      value={section}
      onChange={setSection}
      directoryLabel="Administrators"
      peopleLabel="Clients & Drivers"
      resetsLabel="Password Reset"
      pendingCount={resetCount}
      variant="large"
    />
  )

  if (isPeopleTab) return <UserManagementClient mode="it-admin" sectionTabs={sectionTabs} />

  return (
    <ThemeProvider theme={muiTheme}>
      <div className="flex flex-1 min-h-0 flex-col h-[calc(100dvh-70px)] lg:h-[calc(100dvh-60px)] overflow-y-auto overflow-x-hidden lg:overflow-hidden bg-[#0a0a0a] text-white">
        <div className="flex flex-col flex-[1_0_auto] lg:flex-1 lg:min-h-0 px-3 py-3 sm:px-4 lg:px-5 3xl:px-6 lg:pt-3 lg:pb-4 3xl:pb-5 gap-3 3xl:gap-4 lg:overflow-hidden">

          {/* No count cards on this page (user, 2026-11-27). */}

          {/* Table card */}
          <TableCard.Root className="flex flex-col flex-[1_0_auto] lg:flex-1 lg:min-h-0">

            {/* Staff, clients and drivers, and the reset queue: three top-level tabs. */}
            {!archive && sectionTabs}

            {/* The table format's filter row (Figma 3234:1321): search, the role
                dropdown, Filters (Status), Refresh, and Create Administrator at
                the far right. The reset queue brings its own row. */}
            {!isResetsTab && (
            <FilterBar
              layout="split"
              leading={archive ?? (
                <TabsMinimal
                  label="Administrator role"
                  items={TABS.map((t) => ({ id: t.key, label: t.label }))}
                  selectedKey={activeTab}
                  onSelectionChange={(k: TabValue) => setActiveTab(k)}
                />
              )}
              // Names exactly what the server searches (user-directory.service.ts).
              search={{ value: searchInput, onChange: setSearchInput, placeholder: 'Search name, email or phone' }}
              // One status at a time, as before; now inside the Filters panel.
              // The archived list picks a role instead.
              fields={[
                showArchived
                  ? { key: 'role', label: 'Role', single: true, options: ROLE_OPTIONS }
                  : { key: 'status', label: 'Status', single: true, options: STATUS_OPTIONS },
                orderField(ORDER_LABELS.name),
              ]}
              values={[...statusFilter, ...orderRules(reverse)]}
              onChange={(v) => { setStatusFilter(withoutOrder(v)); setReverse(isReversed(v)) }}
              trailing={!archive && (
                <Button size="toolbar" color="accent" iconLeading={UserPlusIcon} onClick={openCreate} disabled={checkingGeneralManager}>
                  {addLabel}
                </Button>
              )}
            />
            )}

            {isResetsTab ? (
              <PasswordResetQueue
                focusRequestId={focusRequestId}
                onPendingCountChange={setResetCount}
                regularData
                cardHeader
              />
            ) : (
            <>
            {error && (
              <div className="flex items-center gap-3 border-b border-red-500/20 bg-red-500/10 px-5 py-3 text-sm text-red-400 shrink-0">
                <AlertTriangle size={14} /> {error}
              </div>
            )}

            {/* Table */}
            <div className="flex flex-col overflow-x-auto flex-[1_0_auto] lg:flex-1 lg:overflow-auto lg:min-h-0">
              {/* Fixed layout: every column, Actions included, gets the same width. */}
              <table className="data-table max-lg:min-w-[900px] lg:table-fixed">
                <thead className="sticky top-0 z-10">
                  <tr>
                    {HEADERS[activeTab].map((h) => <th key={h}>{h}</th>)}
                    <th className="text-right">actions</th>
                  </tr>
                </thead>
                <tbody className="max-lg:whitespace-nowrap">
                  {(loading || fetching) ? (
                    <TableSkeleton cols={colCount} rows={pageSize} />
                  ) : users.length === 0 ? null : (
                    <AnimatePresence mode="wait">
                      {users.map((user, i) => (
                        <motion.tr
                          key={user.user_id}
                          initial={{ opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: i * 0.02 }}
                          className="transition-colors [@media(hover:hover)]:hover:bg-[#2a2a2a]/40"
                        >
                          {renderCells(user)}
                          {/* The row menu sits at the far right of the table. */}
                          <td className="text-right">
                            {user.status === 'archived' ? (
                              <ArchivedRowMenu
                                user={user}
                                onView={() => openEdit(user, true)}
                                onRestore={() => handleRestore(user)}
                                lockedBy={userLocks.get(user.user_id)}
                              />
                            ) : (
                              <RowMenu
                                user={user}
                                onView={() => openEdit(user, true)}
                                onEdit={() => openEdit(user)}
                                onManageAccess={() => setPermUser(user)}
                                onStatusChange={(s) => handleStatusChange(user, s)}
                                security={security.actionsFor(user)}
                                lockedBy={userLocks.get(user.user_id)}
                              />
                            )}
                          </td>
                        </motion.tr>
                      ))}
                    </AnimatePresence>
                  )}
                </tbody>
              </table>
              {/* Empty: the message fills the space under the headers, centred
                  (sticky left-0 keeps it in view while the table scrolls sideways on phones). */}
              {!(loading || fetching) && users.length === 0 && (
                <EmptyState
                  tab={activeTab} onAdd={openCreate} archived={showArchived}
                  filtered={!!search || statusFilter.length > 0}
                  onClear={() => { setSearchInput(''); setSearch(''); setStatusFilter([]); setReverse(false) }}
                />
              )}
            </div>

            {/* Pagination */}
            {!loading && total > 0 && (
              <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} disabled={fetching} />
            )}
            </>
            )}
          </TableCard.Root>
        </div>
      </div>

      {showForm && (
        <UserFormModal
          tab={formTab}
          user={editUser}
          startInView={formViewOnly}
          // Archived accounts are view-only; every current one can be edited from any list.
          canEdit={editUser?.status !== 'archived'}
          lockedBy={editUser ? userLocks.get(editUser.user_id) : undefined}
          enablePermissions
          onClose={() => setShowForm(false)}
          onSaved={async () => {
            setShowForm(false)
            await refetchCurrentTab()
          }}
        />
      )}

      <AccountActionConfirm pending={confirmAction} onClose={() => setConfirmAction(null)} />
      {security.dialogs}

      <AccountTypePicker
        open={showTypePicker}
        options={NEW_ACCOUNT_TYPES.map((t) => t.key !== 'general-managers' || hasGeneralManager === false ? t
          : hasGeneralManager === null
            ? { ...t, disabledReason: 'Checking for an existing General Manager…' }
            : { ...t, disabledReason: 'There is already a General Manager. Archive the current one first.' })}
        onPick={createAccount}
        onClose={() => setShowTypePicker(false)}
      />

      {permUser && (
        <PermissionsModal
          userId={permUser.user_id}
          userName={
            [permUser.first_name, permUser.last_name].filter(Boolean).join(' ') || permUser.email
          }
          onClose={() => setPermUser(null)}
        />
      )}
    </ThemeProvider>
  )
}