// Module-level RBAC registry — frontend mirror of
// logistics-backend/src/constants/modules.ts (keep keys/labels in sync).

export interface ModuleFlags {
  can_view:   boolean
  can_create: boolean
  can_edit:   boolean
  can_delete: boolean
  can_export: boolean
}

// The granular actions shown as checkboxes, in display order.
export const PERMISSION_ACTIONS: { key: keyof ModuleFlags; label: string }[] = [
  { key: 'can_view',   label: 'View'   },
  { key: 'can_create', label: 'Create' },
  { key: 'can_edit',   label: 'Edit'   },
  { key: 'can_delete', label: 'Archive' },  // the flag behind every archive
  { key: 'can_export', label: 'Export' },
]

export const EMPTY_FLAGS: ModuleFlags = {
  can_view: false, can_create: false, can_edit: false, can_delete: false, can_export: false,
}
export const ALL_FLAGS: ModuleFlags = {
  can_view: true, can_create: true, can_edit: true, can_delete: true, can_export: true,
}

// Tiered access model shown in the Administrator Management matrix. The 5 granular
// flags above remain the source of truth in the DB + backend guard; these two
// mutually-exclusive levels are just how an IT Admin assigns them:
//   Read Only  -> view + export
//   Manage All -> view + create + edit + export + delete
export type AccessLevel = 'none' | 'read' | 'all'

export const ACCESS_LEVELS: { key: Exclude<AccessLevel, 'none'>; label: string }[] = [
  { key: 'read', label: 'Read Only'  },
  { key: 'all',  label: 'Manage All' },
]

// Expand a level into the concrete flag set persisted to module_permissions.
export function levelToFlags(level: AccessLevel): ModuleFlags {
  switch (level) {
    case 'read':   return { can_view: true, can_create: false, can_edit: false, can_delete: false, can_export: true }
    case 'all':    return { ...ALL_FLAGS }
    default:       return { ...EMPTY_FLAGS }
  }
}

// Collapse an arbitrary flag set back into a level. Tolerant of older rows saved
// under the retired "Manage" tier (no delete): any write flag => Manage All.
// Export alone is Read Only, which includes it.
export function flagsToLevel(f: ModuleFlags): AccessLevel {
  if (!f.can_view) return 'none'
  if (f.can_create || f.can_edit || f.can_delete) return 'all'
  return 'read'
}

// Roles an IT Admin can tailor — every account type in Administrator Management.
export const MANAGED_ROLES = [
  'admin',
  'general_manager',
  'fleet_manager',
  'operations_manager',
] as const
export type ManagedRole = (typeof MANAGED_ROLES)[number]

export function isManagedRole(role: string | undefined | null): role is ManagedRole {
  return !!role && (MANAGED_ROLES as readonly string[]).includes(role)
}

export const MODULE_KEYS = [
  'user-management',
  'booking-management',
  'vehicle-management',
  'document-management',
  'transit-tracking',
  'transaction-history',
  'system-maintenance',
  'audit-logs',
  'reports',
  'support-tickets',
] as const
export type ModuleKey = (typeof MODULE_KEYS)[number]

export const MODULE_LABELS: Record<ModuleKey, string> = {
  'user-management':      'User Management',
  'booking-management':   'Booking Management',
  'vehicle-management':   'Vehicle Management',
  'document-management':  'Document Management',
  'transit-tracking':     'Transit Tracking',
  'transaction-history':  'Transaction History',
  'system-maintenance':   'System Maintenance',
  // Scope named explicitly: the IT Admin's own Logs page (audit + system
  // tabs) bypasses RBAC entirely, so this row only ever governs whether a
  // company admin can open /admin/audit-logs. The key stays 'audit-logs'
  // because module_permissions rows reference it by name.
  'audit-logs':           'Audit Logs (Company Administrator)',
  // Incidents drivers raise from the road (the driver app's Reports tab).
  'reports':              'Reports',
  // Client support: the Support page (Conversations + Tickets, renamed from
  // "Tickets" 2026-11-22) and the dashboard queue. The key stays.
  'support-tickets':      'Support',
}

// Modules with nothing to change: the matrix only offers Read Only for them
// (mirror of the backend VIEW_ONLY_MODULES, which also clamps what is saved).
export const VIEW_ONLY_MODULES: readonly ModuleKey[] = ['transit-tracking', 'transaction-history', 'audit-logs']

// Assignable modules per managed role (matches the role's dashboard nav).
export const MODULES_BY_ROLE: Record<ManagedRole, ModuleKey[]> = {
  admin: [
    'user-management',
    'booking-management',
    'transit-tracking',
    'vehicle-management',
    'transaction-history',
    'document-management',
    'system-maintenance',
    'audit-logs',
    'reports',
    'support-tickets',
  ],
  general_manager: [
    'vehicle-management',
    'booking-management',
    'transaction-history',
    'document-management',
  ],
  // No booking-management (user 2026-11-11): vehicles are readied in Vehicle Management.
  fleet_manager: ['vehicle-management', 'transit-tracking', 'reports', 'document-management'],
  operations_manager: ['booking-management', 'vehicle-management', 'transaction-history', 'document-management', 'transit-tracking', 'reports', 'support-tickets'],
}

// Default access tier per role per module — mirror of the backend
// ROLE_MODULE_DEFAULTS (keep in sync). Used to pre-fill the matrix for a user who
// has no saved permissions yet, so the IT Admin sees the role's defaults.
type DefaultTier = Exclude<AccessLevel, 'none'>
export const ROLE_MODULE_DEFAULTS: Record<ManagedRole, Partial<Record<ModuleKey, DefaultTier>>> = {
  admin: {
    'user-management':     'all',
    'booking-management':  'all',
    'vehicle-management':  'all',
    'document-management': 'all',
    'system-maintenance':  'all',
    'transit-tracking':    'read',
    'transaction-history': 'read',
    'audit-logs':          'read',
    'reports':             'all',
    'support-tickets':     'all',
  },
  general_manager: {
    'booking-management':  'all',
    'vehicle-management':  'read',
    'transaction-history': 'read',
    'document-management': 'read',
  },
  fleet_manager: {
    'vehicle-management': 'all',
    'transit-tracking':   'read',
    // Vehicle-related reports only — scoped by the server, not this tier.
    'reports':            'all',
    // Vehicle files only — scoped by the server, not this tier.
    'document-management': 'all',
  },
  operations_manager: {
    'booking-management':  'all',
    'vehicle-management':  'read',
    // Read Only, like every role that has it (2026-11-30).
    'transaction-history': 'read',
    'document-management': 'all',
    'transit-tracking':    'read',
    'reports':             'all',
    'support-tickets':     'all',
  },
}

// Build the default flag map for a role, keyed by module — used to seed the
// matrix UI when a user has no saved rows.
export function defaultFlagsForRole(role: string | undefined | null): Record<string, ModuleFlags> {
  if (!isManagedRole(role)) return {}
  const out: Record<string, ModuleFlags> = {}
  for (const [moduleKey, tier] of Object.entries(ROLE_MODULE_DEFAULTS[role])) {
    out[moduleKey] = levelToFlags(tier as DefaultTier)
  }
  return out
}

// Map a dashboard route href to its module key (used to gate nav items).
// Matches the trailing segment, e.g. "/fleet_admin/booking-management" -> "booking-management".
export function moduleFromHref(href: string): ModuleKey | null {
  const seg = href.split('/').filter(Boolean).pop() ?? ''
  return (MODULE_KEYS as readonly string[]).includes(seg) ? (seg as ModuleKey) : null
}
