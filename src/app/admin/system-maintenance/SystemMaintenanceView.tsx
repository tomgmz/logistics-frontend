'use client'

import TableEmptyState from '@/components/ui/TableEmptyState'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Plus, Tag, Layers, Package, Phone, Truck, Pencil, Trash2, X, Search } from 'lucide-react'
import { appToast } from '@/lib/toast'
import { getApiErrorField, getApiErrorMessage } from '@/lib/api-error'
import { systemMaintenanceService, type CatalogTab } from '@/lib/services/admin/system-maintenance.service'
import { useModuleAccess } from '@/components/layout/ModuleAccess'
import { useRecordLock, useRecordLocks } from '@/lib/hooks/useRecordLock'
import { useIsMobile } from '@/lib/hooks/useIsMobile'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import RecordLockBanner, { RecordLockBadge } from '@/components/ui/RecordLockBanner'
import ReusableModal from '@/components/layout/ReusableModal'
import { useFormGuard } from '@/lib/hooks/useFormGuard'
import type {
  Commodity,
  CreateCommodityPayload,
  CreateHandlingCodePayload,
  CreateLandlinePrefixPayload,
  CreateProductPayload,
  HandlingCode,
  UpdateHandlingCodePayload,
  UpdateCommodityPayload,
  UpdateProductPayload,

  LandlinePrefix,
  Product,
  UpdateLandlinePrefixPayload,
  VehicleType,
} from '@/lib/services/admin/system-maintenance.service'

import Pagination from '@/components/ui/Pagination'
import { useServerTable } from '@/lib/hooks/useServerTable'
import { useDebouncedValue } from '@/lib/hooks/useDebouncedValue'
import { cachedData, storeData } from '@/lib/query/useApiQuery'
import Combobox from '@/components/ui/Combobox'
import { FieldError, errorBorder } from '@/components/ui/FieldError'
import { Tip } from '@/components/ui/tooltip'


const TABS = [
  { key: 'handling',      label: 'Handling Codes',    singular: 'Handling Code',   icon: Tag },
  { key: 'commodities',   label: 'Commodities',       singular: 'Commodity',       icon: Layers },
  { key: 'products',      label: 'Products',          singular: 'Product',         icon: Package },
  { key: 'landline',      label: 'Landline Prefixes', singular: 'Landline Prefix', icon: Phone },
  { key: 'vehicle_types', label: 'Vehicle Types',     singular: 'Vehicle Type',    icon: Truck },
] as const
type TabKey = (typeof TABS)[number]['key']

type HandlingForm    = { code: string; name: string; description: string; is_active: boolean }
type CommodityForm   = { name: string; is_active: boolean }
type ProductForm     = { commodity_id: string; name: string; is_active: boolean }
type LandlineForm    = { prefix: string; city: string }
type VehicleTypeForm = { name: string; description: string; is_active: boolean }

const initHandling:    HandlingForm    = { code: '', name: '', description: '', is_active: true }
const initCommodity:   CommodityForm   = { name: '', is_active: true }
const initProduct:     ProductForm     = { commodity_id: '', name: '', is_active: true }
const initLandline:    LandlineForm    = { prefix: '', city: '' }
const initVehicleType: VehicleTypeForm = { name: '', description: '', is_active: true }

const VEHICLE_TYPE_NAME_MAX = 60
// Landline area code as the NTC lists it since 2019 (2 Metro Manila, 32 Cebu...);
// the leading 0 is dialled before it and is not stored. Same rules as the server's
// landline-prefix.schema.ts.
const LANDLINE_PREFIX_REGEX = /^[1-9][0-9]?$/
const CITY_MAX = 100
const CITY_REGEX = /^[\p{L}][\p{L} .,'()-]*$/u
const VEHICLE_TYPE_DESC_MAX = 300

// 16px on phones: iOS Safari zooms the page into any input smaller than that.
const inputCls =
  'w-full rounded-lg border border-white/10 bg-[#0a0a0a] px-3 py-2.5 text-base sm:text-sm text-white outline-none transition placeholder:text-white/25 focus:border-[#4DF9ED]/40 focus:ring-0 disabled:opacity-50'
const labelCls = 'block text-[11px] font-bold uppercase tracking-widest text-white/40 mb-1.5'

/** Collapse inner whitespace, as the server stores vehicle type names. */
const cleanName = (s: string) => s.trim().replace(/\s+/g, ' ')

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      {children}
      {error
        ? <FieldError>{error}</FieldError>
        : hint && <p className="mt-1 text-[11px] text-white/30">{hint}</p>}
    </div>
  )
}

type ConfirmTarget =
  | { kind: 'prefix'; item: LandlinePrefix }
  | { kind: 'vehicle_type'; item: VehicleType }
  | { kind: 'handling'; item: HandlingCode }
  | { kind: 'commodity'; item: Commodity }
  | { kind: 'product'; item: Product }

const bookingsText = (n: number) => `${n} booking${n === 1 ? '' : 's'}`

/** What a handling code, commodity or product is used by; '' when nothing. */
function usageText(item: { booking_count?: number; product_count?: number }) {
  return [
    item.booking_count ? bookingsText(item.booking_count) : '',
    item.product_count ? `${item.product_count} product${item.product_count === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(' and ')
}

/**
 * Past bookings read these names through their link, so a rename shows on
 * them too. Shown while a used entry's name is being changed.
 */
function renameHint(item: { booking_count?: number } | null, changed: boolean) {
  if (!item || !changed || !item.booking_count) return undefined
  return `${bookingsText(item.booking_count)} already show this name and will show the new one. `
    + 'Use this to fix the spelling; for a different item, add a new one and make this one inactive.'
}

export default function SystemMaintenanceView() {
  // System-maintenance tier: hide the create/edit form and per-row write actions.
  const { canCreate, canEdit, canDelete } = useModuleAccess()

  const [tab, setTab] = useState<TabKey>('handling')
  const [search, setSearch] = useState('')

  // Full lists only where a form needs them: the product form's commodity
  // picker and the vehicle type duplicate-name check. The table pages on the server.
  const [commodities,   setCommodities]  = useState<Commodity[]>([])
  const [vehicleTypes,  setVehicleTypes] = useState<VehicleType[]>([])

  const [loading,  setLoading]  = useState(false)
  const [saving,   setSaving]   = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [confirm,  setConfirm]  = useState<ConfirmTarget | null>(null)

  const [hForm, setHForm] = useState<HandlingForm>(initHandling)
  const [cForm, setCForm] = useState<CommodityForm>(initCommodity)
  const [pForm, setPForm] = useState<ProductForm>(initProduct)
  // The Products list's commodity filter. Picking a commodity on the add form
  // sets it (as before); opening a product to edit doesn't.
  const [productFilter, setProductFilter] = useState('')

  // The active tab's list, one server page at a time (10 on phones, 20 from
  // tablet up). `meta.tab` says which tab the rows belong to, so a tab switch
  // never renders the previous tab's rows with the new tab's columns.
  const debouncedSearch = useDebouncedValue(search.trim())
  const table = useServerTable(
    async (q) => {
      const t   = tab as CatalogTab
      const res = await systemMaintenanceService.getCatalogPage(t, {
        ...q,
        ...(debouncedSearch && { search: debouncedSearch }),
        ...(t === 'products' && productFilter && { commodity_id: productFilter }),
      })
      return { data: res.data, meta: { ...res.meta, tab: t } }
    },
    `${tab}|${debouncedSearch}|${tab === 'products' ? productFilter : ''}`,
    { errorMessage: 'Failed to load data', cacheKey: 'system-maintenance' },
  )
  const { page, setPage, pageSize: PAGE_SIZE, totalPages } = table
  const tableReady = table.meta?.tab === tab
  const refreshTable = () => { void table.reload(true) }
  const [lForm, setLForm] = useState<LandlineForm>(initLandline)
  const [vForm, setVForm] = useState<VehicleTypeForm>(initVehicleType)
  const [vTouched, setVTouched] = useState(false)
  // Which form has had Save pressed: its field errors then show under the fields, live.
  const [tried, setTried] = useState<Partial<Record<'h' | 'c' | 'p' | 'l', boolean>>>({})
  // A value the server refused as already taken: shown under its field until it changes.
  const [taken, setTaken] = useState<{ form: 'h' | 'c' | 'p' | 'l'; field: string; value: string; message: string } | null>(null)

  const [editingPrefix, setEditingPrefix] = useState<LandlinePrefix | null>(null)
  const [editingType,   setEditingType]   = useState<VehicleType | null>(null)
  const [editingHandling,  setEditingHandling]  = useState<HandlingCode | null>(null)
  const [editingCommodity, setEditingCommodity] = useState<Commodity | null>(null)
  const [editingProduct,   setEditingProduct]   = useState<Product | null>(null)

  // Below lg the form panel would squeeze the list to nothing, so the form
  // opens as a sheet over the list instead.
  const compact = useIsMobile(1024)
  const [sheetOpen, setSheetOpen] = useState(false)
  useBodyScrollLock(compact && sheetOpen)

  // One admin edits a prefix at a time; a form that waited on someone else's
  // edit is stale, so it is dropped and the list re-read.
  const prefixLock = useRecordLock({
    type:    'landline_prefix',
    id:      editingPrefix?.prefix_id ?? null,
    onStale: () => {
      appToast.info('This prefix was just changed by someone else. Reopen it to edit the latest.')
      cancelEdit()
      void load()
    },
  })
  const prefixLocks = useRecordLocks('landline_prefix', tab === 'landline')

  const typeLock = useRecordLock({
    type:    'vehicle_type',
    id:      editingType?.vehicle_type_id ?? null,
    onStale: () => {
      appToast.info('This vehicle type was just changed by someone else. Reopen it to edit the latest.')
      cancelEdit()
      void load()
    },
  })
  const typeLocks = useRecordLocks('vehicle_type', tab === 'vehicle_types')

  const staleEdit = (noun: string) => () => {
    appToast.info(`This ${noun} was just changed by someone else. Reopen it to edit the latest.`)
    cancelEdit()
    void load()
  }
  const handlingLock  = useRecordLock({ type: 'handling_code', id: editingHandling?.handling_code_id ?? null, onStale: staleEdit('handling code') })
  const commodityLock = useRecordLock({ type: 'commodity',     id: editingCommodity?.commodity_id ?? null,   onStale: staleEdit('commodity') })
  const productLock   = useRecordLock({ type: 'product',       id: editingProduct?.product_id ?? null,       onStale: staleEdit('product') })
  const handlingLocks  = useRecordLocks('handling_code', tab === 'handling')
  const commodityLocks = useRecordLocks('commodity',     tab === 'commodities')
  const productLocks   = useRecordLocks('product',       tab === 'products')

  // `quiet` re-reads in place (a live signal): no spinner and no error toast.
  async function load(quiet = false) {
    // Coming back: the last dropdown lists show at once (the table has its own
    // cache) and everything is re-read behind them without the page spinner.
    if (!quiet) {
      const cached = cachedData<{ comms: Awaited<ReturnType<typeof systemMaintenanceService.getCommodities>>; types: Awaited<ReturnType<typeof systemMaintenanceService.getVehicleTypes>> }>(['page', 'system-maintenance|lists'])
      if (cached) { setCommodities(cached.comms); setVehicleTypes(cached.types); quiet = true }
    }
    try {
      if (!quiet) setLoading(true)
      const [comms, types] = await Promise.all([
        systemMaintenanceService.getCommodities(),
        systemMaintenanceService.getVehicleTypes(),
        table.reload(true),
      ])
      storeData(['page', 'system-maintenance|lists'], { comms, types })
      setCommodities(comms)
      setVehicleTypes(types)
    } catch (e: unknown) {
      if (!quiet) appToast.error(getApiErrorMessage(e) || 'Failed to load data')
    } finally {
      if (!quiet) setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  useLiveTable(['live:catalog'], () => { void load(true) })

  // Escape closes the sheet, as it does every other pop-up.
  useEffect(() => {
    if (!(compact && sheetOpen)) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !catalogGuard.asking) requestCloseSheet() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Keep the selected tab in view on a phone, where the tab row scrolls.
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({})
  useEffect(() => {
    tabRefs.current[tab]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])

  function cancelEdit() {
    // A half-typed new entry survives a tab switch; an edit form is dropped.
    if (editingHandling)  setHForm(initHandling)
    if (editingCommodity) setCForm(initCommodity)
    if (editingProduct)   setPForm({ ...initProduct, commodity_id: productFilter })
    setEditingHandling(null)
    setEditingCommodity(null)
    setEditingProduct(null)
    setEditingPrefix(null)
    setLForm(initLandline)
    setEditingType(null)
    setTaken(null)
    setVForm(initVehicleType)
    setVTouched(false)
    setTried({})
  }

  function closeSheet() {
    setSheetOpen(false)
    cancelEdit()
  }

  function switchTab(key: TabKey) {
    if (key === tab) return
    setTab(key)
    setSearch('')
    setSheetOpen(false)
    cancelEdit()
  }

  function openCreate() {
    cancelEdit()
    setSheetOpen(true)
  }

  // Field checks for the four catalogue forms, shown under each field.
  const normValue = (v: string) => v.trim().toLowerCase()
  const takenMsg = (form: 'h' | 'c' | 'p' | 'l', field: string, value: string) =>
    taken && taken.form === form && taken.field === field && taken.value === normValue(value) ? taken.message : undefined
  // A 409 that names a field goes under that field; anything else is a toast.
  function refused(e: unknown, form: 'h' | 'c' | 'p' | 'l', values: Record<string, string>, fallback: string) {
    const field = getApiErrorField(e)
    if (field && field in values) {
      setTaken({ form, field, value: normValue(values[field]), message: `${getApiErrorMessage(e)}.` })
      setTried(t => ({ ...t, [form]: true }))
      return
    }
    appToast.error(getApiErrorMessage(e) || fallback)
  }
  const takenCommodity = commodities.find(c =>
    c.commodity_id !== editingCommodity?.commodity_id && c.name.trim().toLowerCase() === cForm.name.trim().toLowerCase())
  const hCheck = {
    code: !hForm.code.trim() ? 'Enter a code.' : takenMsg('h', 'code', hForm.code),
    name: !hForm.name.trim() ? 'Enter a name.' : takenMsg('h', 'name', hForm.name),
  }
  const cCheck = {
    name: !cForm.name.trim() ? 'Enter the commodity name.'
      : takenCommodity ? `"${takenCommodity.name}" already exists.` : takenMsg('c', 'name', cForm.name),
  }
  const pCheck = {
    commodity: !pForm.commodity_id ? 'Choose a commodity.' : undefined,
    name:      !pForm.name.trim() ? 'Enter the product name.' : takenMsg('p', 'name', `${pForm.commodity_id}|${pForm.name}`),
  }
  const lCheck = {
    prefix: !lForm.prefix.trim() ? 'Enter the area code.'
      : !LANDLINE_PREFIX_REGEX.test(lForm.prefix.trim()) ? 'Area code must be 1 or 2 digits, without the leading 0.'
      : takenMsg('l', 'prefix', lForm.prefix),
    city:   !lForm.city.trim() ? 'Enter the city.'
      : lForm.city.trim().length > CITY_MAX ? `City must be at most ${CITY_MAX} characters.`
      : !CITY_REGEX.test(lForm.city.trim()) ? "Use letters, spaces and . , ' ( ) - only."
      : takenMsg('l', 'city', lForm.city),
  }
  const hasError = (check: Record<string, string | undefined>) => Object.values(check).some(Boolean)
  const hErr: Partial<typeof hCheck> = tried.h ? hCheck : {}
  const cErr: Partial<typeof cCheck> = tried.c ? cCheck : {}
  const pErr: Partial<typeof pCheck> = tried.p ? pCheck : {}
  const lErr: Partial<typeof lCheck> = tried.l ? lCheck : {}

  // The open form against what it started from: closing it after a change asks
  // first, and saving asks once more (user 2026-11-27).
  const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b)
  const catalogDirty =
    tab === 'handling'      ? !same(hForm, editingHandling ? { code: editingHandling.code, name: editingHandling.name, description: editingHandling.description ?? '', is_active: editingHandling.is_active } : initHandling)
    : tab === 'commodities' ? !same(cForm, editingCommodity ? { name: editingCommodity.name, is_active: editingCommodity.is_active } : initCommodity)
    : tab === 'products'    ? !same({ ...pForm, commodity_id: editingProduct ? pForm.commodity_id : '' }, editingProduct ? { commodity_id: pForm.commodity_id, name: editingProduct.name, is_active: editingProduct.is_active } : { ...initProduct, commodity_id: '' })
                              || (!!editingProduct && pForm.commodity_id !== editingProduct.commodity_id)
    : tab === 'landline'    ? !same(lForm, editingPrefix ? { prefix: editingPrefix.prefix, city: editingPrefix.city } : initLandline)
    : tab === 'vehicle_types' ? !same(vForm, editingType ? { name: editingType.name, description: editingType.description ?? '', is_active: editingType.is_active } : initVehicleType)
    : false
  const catalogGuard = useFormGuard(catalogDirty)
  const requestCloseSheet = () => { if (!saving) catalogGuard.requestClose(closeSheet) }
  // `ok`: the form passes its checks. If not, the save runs as before and the
  // checks show under the fields; nothing to confirm yet.
  const askSave = (run: () => void, what: string, editing: boolean, ok: boolean) => !ok ? run() : catalogGuard.confirmSubmit(run, {
    title:        editing ? `Save changes to ${what}?` : `Add ${what}?`,
    description:  'It is used on the booking form and in the other modules straight away.',
    confirmLabel: editing ? 'Save' : 'Add',
  })

  async function submitHandling() {
    setTried(t => ({ ...t, h: true }))
    if (hasError(hCheck)) return
    if (editingHandling) {
      const payload: UpdateHandlingCodePayload = {
        code:        hForm.code.trim().toUpperCase(),
        name:        hForm.name.trim(),
        description: hForm.description.trim() || null,
        is_active:   hForm.is_active,
      }
      try {
        setSaving(true)
        const updated = await systemMaintenanceService.updateHandlingCode(editingHandling.handling_code_id, payload)
        refreshTable()
        setTried({}); appToast.success(`Handling code ${updated.code} saved.`)
        closeSheet()
      } catch (e: unknown) {
        refused(e, 'h', { code: hForm.code, name: hForm.name }, 'Failed to save handling code')
      } finally {
        setSaving(false)
      }
      return
    }
    const payload: CreateHandlingCodePayload = {
      code:        hForm.code.trim().toUpperCase(),
      name:        hForm.name.trim(),
      description: hForm.description.trim() || undefined,
      is_active:   hForm.is_active,
    }
    try {
      setSaving(true)
      const created = await systemMaintenanceService.createHandlingCode(payload)
      refreshTable()
      setHForm(initHandling)
      setSheetOpen(false)
      setTried({}); appToast.success(`Handling code ${created.code} added.`)
    } catch (e: unknown) {
      refused(e, 'h', { code: payload.code, name: payload.name }, 'Failed to add handling code')
    } finally {
      setSaving(false)
    }
  }

  async function submitCommodity() {
    // Includes the same duplicate check the server makes (case and outer spaces ignored).
    setTried(t => ({ ...t, c: true }))
    if (hasError(cCheck)) return
    if (editingCommodity) {
      const payload: UpdateCommodityPayload = { name: cForm.name.trim(), is_active: cForm.is_active }
      try {
        setSaving(true)
        const updated = await systemMaintenanceService.updateCommodity(editingCommodity.commodity_id, payload)
        setCommodities(prev => prev.map(c => c.commodity_id === updated.commodity_id ? { ...c, ...updated } : c))
        refreshTable()
        setTried({}); appToast.success(`Commodity "${updated.name}" saved.`)
        closeSheet()
      } catch (e: unknown) {
        refused(e, 'c', { name: cForm.name }, 'Failed to save commodity')
      } finally {
        setSaving(false)
      }
      return
    }
    const payload: CreateCommodityPayload = {
      name:      cForm.name.trim(),
      is_active: cForm.is_active,
    }
    try {
      setSaving(true)
      const created = await systemMaintenanceService.createCommodity(payload)
      setCommodities(prev => [created, ...prev])
      refreshTable()
      setCForm(initCommodity)
      setSheetOpen(false)
      setTried({}); appToast.success(`Commodity "${created.name}" added.`)
    } catch (e: unknown) {
      refused(e, 'c', { name: payload.name }, 'Failed to add commodity')
    } finally {
      setSaving(false)
    }
  }

  async function submitProduct() {
    setTried(t => ({ ...t, p: true }))
    if (hasError(pCheck)) return
    if (editingProduct) {
      const payload: UpdateProductPayload = {
        commodity_id: pForm.commodity_id,
        name:         pForm.name.trim(),
        is_active:    pForm.is_active,
      }
      try {
        setSaving(true)
        const updated = await systemMaintenanceService.updateProduct(editingProduct.product_id, payload)
        refreshTable()
        setTried({}); appToast.success(`Product "${updated.name}" saved.`)
        closeSheet()
      } catch (e: unknown) {
        refused(e, 'p', { name: `${payload.commodity_id}|${payload.name}` }, 'Failed to save product')
      } finally {
        setSaving(false)
      }
      return
    }
    const payload: CreateProductPayload = {
      commodity_id: pForm.commodity_id,
      name:         pForm.name.trim(),
      is_active:    pForm.is_active,
    }
    try {
      setSaving(true)
      const created = await systemMaintenanceService.createProduct(payload)
      // Re-read the page: the list endpoint embeds the commodity; the create response does not.
      refreshTable()
      setPForm({ ...initProduct, commodity_id: pForm.commodity_id })
      setSheetOpen(false)
      setTried({}); appToast.success(`Product "${created.name}" added.`)
    } catch (e: unknown) {
      refused(e, 'p', { name: `${payload.commodity_id}|${payload.name}` }, 'Failed to add product')
    } finally {
      setSaving(false)
    }
  }

  async function submitLandline() {
    setTried(t => ({ ...t, l: true }))
    if (hasError(lCheck)) return

    try {
      setSaving(true)

      if (editingPrefix) {
        const payload: UpdateLandlinePrefixPayload = {
          prefix: lForm.prefix.trim(),
          city:   lForm.city.trim(),
        }
        const updated = await systemMaintenanceService.updateLandlinePrefix(editingPrefix.prefix_id, payload)
        refreshTable()
        setTried({}); appToast.success(`Prefix (${updated.prefix}) updated.`)
        closeSheet()
      } else {
        const payload: CreateLandlinePrefixPayload = {
          prefix: lForm.prefix.trim(),
          city:   lForm.city.trim(),
        }
        const created = await systemMaintenanceService.createLandlinePrefix(payload)
        refreshTable()
        setLForm(initLandline)
        setSheetOpen(false)
        setTried({}); appToast.success(`Prefix (${created.prefix}) added.`)
      }
    } catch (e: unknown) {
      refused(e, 'l', { prefix: lForm.prefix, city: lForm.city }, 'Failed to save the area code')
    } finally {
      setSaving(false)
    }
  }

  // Shown under the fields as the admin types, after the first save attempt.
  const vErrors = useMemo(() => {
    const errs: { name?: string; description?: string } = {}
    const name = cleanName(vForm.name)
    if (!name) errs.name = 'Name is required.'
    else if (name.length > VEHICLE_TYPE_NAME_MAX) errs.name = `At most ${VEHICLE_TYPE_NAME_MAX} characters.`
    else if (vehicleTypes.some(t =>
      t.vehicle_type_id !== editingType?.vehicle_type_id && t.name.toLowerCase() === name.toLowerCase(),
    )) errs.name = `"${name}" already exists.`
    if (vForm.description.trim().length > VEHICLE_TYPE_DESC_MAX) errs.description = `At most ${VEHICLE_TYPE_DESC_MAX} characters.`
    return errs
  }, [vForm, vehicleTypes, editingType])

  const vChanged = !editingType || (
    cleanName(vForm.name) !== editingType.name ||
    vForm.description.trim() !== (editingType.description ?? '') ||
    vForm.is_active !== editingType.is_active
  )

  async function submitVehicleType() {
    setVTouched(true)
    if (vErrors.name || vErrors.description) return
    const payload = {
      name:        cleanName(vForm.name),
      description: vForm.description.trim() || null,
      is_active:   vForm.is_active,
    }
    try {
      setSaving(true)
      if (editingType) {
        const renamed = payload.name !== editingType.name && editingType.model_count > 0
        const updated = await systemMaintenanceService.updateVehicleType(editingType.vehicle_type_id, payload)
        setVehicleTypes(prev => prev.map(t => t.vehicle_type_id === updated.vehicle_type_id ? updated : t))
        refreshTable()
        appToast.success(renamed
          ? `${updated.name} saved. ${updated.model_count} truck model${updated.model_count === 1 ? '' : 's'} renamed with it.`
          : `${updated.name} saved.`)
        closeSheet()
      } else {
        const created = await systemMaintenanceService.createVehicleType(payload)
        setVehicleTypes(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)))
        refreshTable()
        setVForm(initVehicleType)
        setVTouched(false)
        setSheetOpen(false)
        appToast.success(`Vehicle type ${created.name} added.`)
      }
    } catch (e: unknown) {
      appToast.error(getApiErrorMessage(e) || 'Failed to save vehicle type')
    } finally {
      setSaving(false)
    }
  }

  async function runConfirm() {
    if (!confirm) return
    const target = confirm

    if (target.kind === 'prefix') {
      const pfx = target.item
      try {
        setDeleting(pfx.prefix_id)
        await systemMaintenanceService.deleteLandlinePrefix(pfx.prefix_id)
        refreshTable()
        if (editingPrefix?.prefix_id === pfx.prefix_id) closeSheet()
        appToast.success(`Prefix (${pfx.prefix}) deleted.`)
        setConfirm(null)
      } catch (e: unknown) {
        appToast.error(getApiErrorMessage(e) || 'Failed to delete prefix')
        setConfirm(null)
      } finally {
        setDeleting(null)
      }
      return
    }

    if (target.kind === 'handling' || target.kind === 'commodity' || target.kind === 'product') {
      const item  = target.item
      const used  = usageText(item) !== ''
      const id    = target.kind === 'handling' ? target.item.handling_code_id
                  : target.kind === 'commodity' ? target.item.commodity_id
                  : target.item.product_id
      const label = target.kind === 'handling' ? target.item.code : target.item.name
      // In use and already inactive: the confirm only explained why.
      if (used && !item.is_active) { setConfirm(null); return }
      try {
        setDeleting(id)
        if (used) {
          if (target.kind === 'handling')  await systemMaintenanceService.updateHandlingCode(id, { is_active: false })
          if (target.kind === 'commodity') await systemMaintenanceService.updateCommodity(id, { is_active: false })
          if (target.kind === 'product')   await systemMaintenanceService.updateProduct(id, { is_active: false })
          appToast.success(`${label} is now inactive.`)
        } else {
          if (target.kind === 'handling')  await systemMaintenanceService.deleteHandlingCode(id)
          if (target.kind === 'commodity') await systemMaintenanceService.deleteCommodity(id)
          if (target.kind === 'product')   await systemMaintenanceService.deleteProduct(id)
          appToast.success(`${label} deleted.`)
        }
        // Commodities also feed the product form's picker.
        if (target.kind === 'commodity') void load(true)
        else refreshTable()
        if (editingHandling?.handling_code_id === id || editingCommodity?.commodity_id === id || editingProduct?.product_id === id) closeSheet()
        setConfirm(null)
      } catch (e: unknown) {
        // e.g. a booking used it a moment ago: the server refuses the delete.
        appToast.error(getApiErrorMessage(e) || `Failed to delete ${label}`)
        setConfirm(null)
        void load(true)
      } finally {
        setDeleting(null)
      }
      return
    }

    const vt = target.item
    // A type still on models can't go; the confirm offers to hide it instead.
    if (vt.model_count > 0 && !vt.is_active) { setConfirm(null); return }
    try {
      setDeleting(vt.vehicle_type_id)
      if (vt.model_count > 0) {
        const updated = await systemMaintenanceService.updateVehicleType(vt.vehicle_type_id, { is_active: false })
        setVehicleTypes(prev => prev.map(t => t.vehicle_type_id === updated.vehicle_type_id ? updated : t))
        refreshTable()
        appToast.success(`${vt.name} is now inactive.`)
      } else {
        await systemMaintenanceService.deleteVehicleType(vt.vehicle_type_id)
        setVehicleTypes(prev => prev.filter(t => t.vehicle_type_id !== vt.vehicle_type_id))
        refreshTable()
        appToast.success(`${vt.name} deleted.`)
      }
      if (editingType?.vehicle_type_id === vt.vehicle_type_id) closeSheet()
      setConfirm(null)
    } catch (e: unknown) {
      appToast.error(getApiErrorMessage(e) || 'Failed to delete vehicle type')
      setConfirm(null)
      void load(true)
    } finally {
      setDeleting(null)
    }
  }

  function startEditLandline(pfx: LandlinePrefix) {
    cancelEdit()
    setEditingPrefix(pfx)
    setLForm({ prefix: pfx.prefix, city: pfx.city })
    setSheetOpen(true)
  }

  function startEditHandling(hc: HandlingCode) {
    cancelEdit()
    setEditingHandling(hc)
    setHForm({ code: hc.code, name: hc.name, description: hc.description ?? '', is_active: hc.is_active })
    setSheetOpen(true)
  }

  function startEditCommodity(c: Commodity) {
    cancelEdit()
    setEditingCommodity(c)
    setCForm({ name: c.name, is_active: c.is_active })
    setSheetOpen(true)
  }

  function startEditProduct(prod: Product) {
    cancelEdit()
    setEditingProduct(prod)
    setPForm({ commodity_id: prod.commodity_id, name: prod.name, is_active: prod.is_active })
    setSheetOpen(true)
  }

  function startEditType(vt: VehicleType) {
    cancelEdit()
    setEditingType(vt)
    setVForm({ name: vt.name, description: vt.description ?? '', is_active: vt.is_active })
    setSheetOpen(true)
  }

  const isEditing = (tab === 'landline' && !!editingPrefix) || (tab === 'vehicle_types' && !!editingType)
    || (tab === 'handling' && !!editingHandling) || (tab === 'commodities' && !!editingCommodity)
    || (tab === 'products' && !!editingProduct)
  const activeTab = TABS.find(t => t.key === tab)!

  function renderForm() {
    if (!isEditing && !canCreate) return (
      <p className="text-sm text-white/40 leading-relaxed">
        {canEdit
          ? 'Your access can change existing entries but not add new ones. Pick an entry in the list to edit it.'
          : 'Your access can view these entries but not add new ones.'}
      </p>
    )

    if (tab === 'handling') return (
      <div className="space-y-4">
        {editingHandling && <RecordLockBanner lock={handlingLock} noun="handling code" />}
        {editingHandling && <EditingChip label={`Editing ${editingHandling.code}`} onCancel={requestCloseSheet} />}
        <fieldset disabled={handlingLock.readOnly || saving} className="space-y-4 min-w-0 border-0 p-0 m-0">
        <Field label="Code *" error={hErr.code} hint={renameHint(editingHandling, !!editingHandling && hForm.code.trim().toUpperCase() !== editingHandling.code)}>
          <input
            value={hForm.code}
            onChange={e => setHForm(p => ({ ...p, code: e.target.value.toUpperCase() }))}
            className={`${inputCls} ${errorBorder(hErr.code)}`}
            aria-invalid={!!hErr.code}
            placeholder="e.g. GEN"
            autoCapitalize="characters"
            autoComplete="off"
          />
        </Field>
        <Field label="Name *" error={hErr.name} hint={renameHint(editingHandling, !!editingHandling && hForm.name.trim() !== editingHandling.name)}>
          <input
            value={hForm.name}
            onChange={e => setHForm(p => ({ ...p, name: e.target.value }))}
            className={`${inputCls} ${errorBorder(hErr.name)}`}
            aria-invalid={!!hErr.name}
            placeholder="e.g. General Cargo"
          />
        </Field>
        <Field label="Description (optional)">
          <textarea
            value={hForm.description}
            onChange={e => setHForm(p => ({ ...p, description: e.target.value }))}
            className={`${inputCls} min-h-[90px] resize-none`}
            placeholder="Optional details"
          />
        </Field>
        <ActiveSwitch
          value={hForm.is_active}
          onChange={v => setHForm(p => ({ ...p, is_active: v }))}
          onText="Offered on the booking form."
          offText="Hidden from the booking form. Bookings that already use it keep it."
        />
        <SubmitBtn
          label={editingHandling ? 'Save changes' : 'Add handling code'}
          icon={!editingHandling}
          busy={saving}
          onClick={() => askSave(() => void submitHandling(), `handling code ${hForm.code.trim() || ''}`.trim(), !!editingHandling, !hasError(hCheck))}
        />
        </fieldset>
      </div>
    )

    if (tab === 'commodities') return (
      <div className="space-y-4">
        {editingCommodity && <RecordLockBanner lock={commodityLock} noun="commodity" />}
        {editingCommodity && <EditingChip label={`Editing ${editingCommodity.name}`} onCancel={requestCloseSheet} />}
        <fieldset disabled={commodityLock.readOnly || saving} className="space-y-4 min-w-0 border-0 p-0 m-0">
        <Field label="Name *" error={cErr.name} hint={renameHint(editingCommodity, !!editingCommodity && cForm.name.trim() !== editingCommodity.name)}>
          <input
            value={cForm.name}
            onChange={e => setCForm(p => ({ ...p, name: e.target.value }))}
            className={`${inputCls} ${errorBorder(cErr.name)}`}
            aria-invalid={!!cErr.name}
            placeholder="e.g. Electronics"
          />
        </Field>
        <ActiveSwitch
          value={cForm.is_active}
          onChange={v => setCForm(p => ({ ...p, is_active: v }))}
          onText="Offered on the booking form and for new products."
          offText="Hidden from the booking form and the product form. Bookings and products that already use it keep it."
        />
        <SubmitBtn
          label={editingCommodity ? 'Save changes' : 'Add commodity'}
          icon={!editingCommodity}
          busy={saving}
          onClick={() => askSave(() => void submitCommodity(), `commodity "${cForm.name.trim()}"`, !!editingCommodity, !hasError(cCheck))}
        />
        </fieldset>
      </div>
    )

    if (tab === 'products') return (
      <div className="space-y-4">
        {editingProduct && <RecordLockBanner lock={productLock} noun="product" />}
        {editingProduct && <EditingChip label={`Editing ${editingProduct.name}`} onCancel={requestCloseSheet} />}
        <fieldset disabled={productLock.readOnly || saving} className="space-y-4 min-w-0 border-0 p-0 m-0">
        <Field label="Commodity *" error={pErr.commodity}>
          <Combobox
            aria-invalid={!!pErr.commodity}
            value={pForm.commodity_id}
            onChange={e => {
              const id = e.target.value
              setPForm(p => ({ ...p, commodity_id: id }))
              if (!editingProduct) setProductFilter(id)
            }}
            className={`${inputCls} ${errorBorder(pErr.commodity)}`}
            style={{ colorScheme: 'dark' }}
          >
            <option value="">Select commodity…</option>
            {/* Inactive commodities aren't offered, except the one the product already has. */}
            {commodities
              .filter(c => c.is_active || c.commodity_id === editingProduct?.commodity_id)
              .map(c => (
                <option key={c.commodity_id} value={c.commodity_id}>
                  {c.name}{c.is_active ? '' : ' (inactive)'}
                </option>
              ))}
          </Combobox>
        </Field>
        <Field label="Product *" error={pErr.name} hint={renameHint(editingProduct, !!editingProduct && pForm.name.trim() !== editingProduct.name)}>
          <input
            value={pForm.name}
            onChange={e => setPForm(p => ({ ...p, name: e.target.value }))}
            className={`${inputCls} ${errorBorder(pErr.name)}`}
            aria-invalid={!!pErr.name}
            placeholder="e.g. LCD Monitor"
          />
        </Field>
        <ActiveSwitch
          value={pForm.is_active}
          onChange={v => setPForm(p => ({ ...p, is_active: v }))}
          onText="Offered on the booking form."
          offText="Hidden from the booking form. Bookings that already use it keep it."
        />
        <SubmitBtn
          label={editingProduct ? 'Save changes' : 'Add product'}
          icon={!editingProduct}
          busy={saving}
          onClick={() => askSave(() => void submitProduct(), `product "${pForm.name.trim()}"`, !!editingProduct, !hasError(pCheck))}
        />
        </fieldset>
      </div>
    )

    if (tab === 'vehicle_types') return (
      <div className="space-y-4">
        {editingType && <RecordLockBanner lock={typeLock} noun="vehicle type" />}
        {editingType && (
          <EditingChip label={`Editing ${editingType.name}`} onCancel={requestCloseSheet} />
        )}
        <fieldset disabled={typeLock.readOnly || saving} className="space-y-4 min-w-0 border-0 p-0 m-0">
          <Field
            label="Name *"
            error={vTouched ? vErrors.name : undefined}
            hint={editingType && editingType.model_count > 0 && cleanName(vForm.name) !== editingType.name
              ? `Renaming also renames it on ${editingType.model_count} truck model${editingType.model_count === 1 ? '' : 's'}. Past bookings keep the old name.`
              : undefined}
          >
            <input
              value={vForm.name}
              onChange={e => setVForm(p => ({ ...p, name: e.target.value }))}
              onBlur={() => { if (vForm.name) setVTouched(true) }}
              className={inputCls}
              placeholder="e.g. Wing Van"
              maxLength={VEHICLE_TYPE_NAME_MAX + 10}
              aria-invalid={vTouched && !!vErrors.name}
            />
          </Field>
          <Field label="Description (optional)" error={vTouched ? vErrors.description : undefined}>
            <textarea
              value={vForm.description}
              onChange={e => setVForm(p => ({ ...p, description: e.target.value }))}
              className={`${inputCls} min-h-[90px] resize-none`}
              placeholder="e.g. Side-opening van for palletised FMCG loads"
              maxLength={VEHICLE_TYPE_DESC_MAX}
            />
            <p className="mt-1 text-right text-[10px] text-white/25 tabular-nums">
              {vForm.description.length}/{VEHICLE_TYPE_DESC_MAX}
            </p>
          </Field>
          <ActiveSwitch
            value={vForm.is_active}
            onChange={v => setVForm(p => ({ ...p, is_active: v }))}
            onText="Shown when picking a type for a model, a vehicle or a vendor vehicle."
            offText="Hidden from the pickers. Models that already use it keep it."
          />
          <SubmitBtn
            label={editingType ? 'Save changes' : 'Add vehicle type'}
            icon={!editingType}
            busy={saving}
            disabled={!vChanged}
            onClick={() => askSave(() => void submitVehicleType(), `vehicle type "${vForm.name.trim()}"`, !!editingType, !vErrors.name && !vErrors.description)}
          />
        </fieldset>
      </div>
    )

    // landline tab
    return (
      <div className="space-y-4">
        {editingPrefix && <RecordLockBanner lock={prefixLock} noun="prefix" />}
        {editingPrefix && (
          <EditingChip label={`Editing (${editingPrefix.prefix}) ${editingPrefix.city}`} onCancel={requestCloseSheet} />
        )}

        <fieldset disabled={prefixLock.readOnly || saving} className="space-y-4 min-w-0 border-0 p-0 m-0">
          <Field label="Prefix *" error={lErr.prefix} hint="Leave out the leading 0: type 2, not 02.">
            <input
              value={lForm.prefix}
              onChange={e => setLForm(p => ({ ...p, prefix: e.target.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, 2) }))}
              className={`${inputCls} ${errorBorder(lErr.prefix)}`}
              aria-invalid={!!lErr.prefix}
              placeholder="e.g. 2, 32, 82"
              maxLength={2}
              inputMode="numeric"
              pattern="[0-9]*"
            />
          </Field>

          <Field label="City *" error={lErr.city}>
            <input
              value={lForm.city}
              onChange={e => setLForm(p => ({ ...p, city: e.target.value }))}
              maxLength={CITY_MAX}
              className={`${inputCls} ${errorBorder(lErr.city)}`}
              aria-invalid={!!lErr.city}
              placeholder="e.g. Metro Manila"
            />
          </Field>

          <SubmitBtn
            label={editingPrefix ? 'Save changes' : 'Add prefix'}
            icon={!editingPrefix}
            busy={saving}
            onClick={() => askSave(() => void submitLandline(), `prefix (${lForm.prefix.trim()}) ${lForm.city.trim()}`, !!editingPrefix, !hasError(lCheck))}
          />
        </fieldset>
      </div>
    )
  }

  // ── list: searched and paged on the server ─────────────────────────────────
  const q = search.trim()

  const rows     = table.rows
  const tabTotal = table.meta?.unfiltered ?? 0
  const tabCount = table.total

  function renderList() {
    if (loading || !tableReady) return (
      <div className="flex items-center justify-center py-12">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-white/10 border-t-[#4DF9ED]" />
      </div>
    )

    if (!rows.length) return (
      <EmptyState
        filtered={tabTotal > 0}
        canAdd={canCreate}
        noun={activeTab.singular.toLowerCase()}
        onAdd={openCreate}
        onClear={() => setSearch('')}
      />
    )

    if (tab === 'handling') return (
      <div className="space-y-2">
        {(rows as HandlingCode[]).map(hc => {
          const lockedBy = handlingLocks.get(hc.handling_code_id)
          return (
            <div key={hc.handling_code_id} className={`${rowCls} ${editingHandling?.handling_code_id === hc.handling_code_id ? '!border-[#4DF9ED]/30' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="font-mono text-sm font-bold text-[#4DF9ED] break-all">{hc.code}</span>
                    <span className="min-w-0 text-sm text-white/70 break-words">{hc.name}</span>
                    <ActiveBadge active={hc.is_active} />
                  </div>
                  <UsageLine item={hc} />
                  {hc.description && <p className="mt-1.5 text-xs text-white/35 break-words">{hc.description}</p>}
                </div>
                <RowButtons
                  lockedBy={lockedBy}
                  busy={deleting === hc.handling_code_id || !!lockedBy}
                  deleting={deleting === hc.handling_code_id}
                  name={hc.code}
                  onEdit={canEdit ? () => startEditHandling(hc) : undefined}
                  onDelete={canDelete ? () => setConfirm({ kind: 'handling', item: hc }) : undefined}
                />
              </div>
            </div>
          )
        })}
      </div>
    )

    if (tab === 'commodities') return (
      <div className="space-y-2">
        {(rows as Commodity[]).map(c => {
          const lockedBy = commodityLocks.get(c.commodity_id)
          return (
            <div key={c.commodity_id} className={`${rowCls} ${editingCommodity?.commodity_id === c.commodity_id ? '!border-[#4DF9ED]/30' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-sm font-semibold text-white break-words">{c.name}</p>
                    <ActiveBadge active={c.is_active} />
                  </div>
                  <UsageLine item={c} />
                </div>
                <RowButtons
                  lockedBy={lockedBy}
                  busy={deleting === c.commodity_id || !!lockedBy}
                  deleting={deleting === c.commodity_id}
                  name={c.name}
                  onEdit={canEdit ? () => startEditCommodity(c) : undefined}
                  onDelete={canDelete ? () => setConfirm({ kind: 'commodity', item: c }) : undefined}
                />
              </div>
            </div>
          )
        })}
      </div>
    )

    if (tab === 'products') return (
      <div className="space-y-2">
        {(rows as Product[]).map(prod => {
          const lockedBy = productLocks.get(prod.product_id)
          return (
            <div key={prod.product_id} className={`${rowCls} ${editingProduct?.product_id === prod.product_id ? '!border-[#4DF9ED]/30' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-sm font-semibold text-white break-words">{prod.name}</p>
                    <ActiveBadge active={prod.is_active} />
                  </div>
                  <p className="text-xs text-white/40 mt-0.5 break-words">
                    {prod.commodities?.name ?? '—'}
                  </p>
                  <UsageLine item={prod} />
                </div>
                <RowButtons
                  lockedBy={lockedBy}
                  busy={deleting === prod.product_id || !!lockedBy}
                  deleting={deleting === prod.product_id}
                  name={prod.name}
                  onEdit={canEdit ? () => startEditProduct(prod) : undefined}
                  onDelete={canDelete ? () => setConfirm({ kind: 'product', item: prod }) : undefined}
                />
              </div>
            </div>
          )
        })}
      </div>
    )

    if (tab === 'vehicle_types') return (
      <div className="space-y-2">
        {(rows as VehicleType[]).map(vt => {
          const lockedBy = typeLocks.get(vt.vehicle_type_id)
          const busy     = deleting === vt.vehicle_type_id || !!lockedBy
          const selected = editingType?.vehicle_type_id === vt.vehicle_type_id
          return (
            <div key={vt.vehicle_type_id} className={`${rowCls} ${selected ? '!border-[#4DF9ED]/30' : ''}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="text-sm font-semibold text-white break-words">{vt.name}</p>
                    <ActiveBadge active={vt.is_active} />
                  </div>
                  <p className="text-xs text-white/40 mt-1">
                    {vt.model_count === 0
                      ? 'Not used by any truck model'
                      : `Used by ${vt.model_count} truck model${vt.model_count === 1 ? '' : 's'}`}
                  </p>
                  {vt.description && <p className="mt-1.5 text-xs text-white/35 break-words">{vt.description}</p>}
                </div>
                <RowButtons
                  lockedBy={lockedBy}
                  busy={busy}
                  deleting={deleting === vt.vehicle_type_id}
                  name={vt.name}
                  onEdit={canEdit ? () => startEditType(vt) : undefined}
                  onDelete={canDelete ? () => setConfirm({ kind: 'vehicle_type', item: vt }) : undefined}
                />
              </div>
            </div>
          )
        })}
      </div>
    )

    // landline tab
    return (
      <div className="space-y-2">
        {(rows as LandlinePrefix[]).map(pfx => {
          const lockedBy = prefixLocks.get(pfx.prefix_id)
          const busy     = deleting === pfx.prefix_id || !!lockedBy
          const selected = editingPrefix?.prefix_id === pfx.prefix_id
          return (
            <div key={pfx.prefix_id} className={`${rowCls} ${selected ? '!border-[#4DF9ED]/30' : ''}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-3">
                  <span className="shrink-0 rounded border border-white/10 px-2 py-0.5 font-mono text-sm font-bold text-[#4DF9ED]">
                    {pfx.prefix}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white break-words">{pfx.city}</p>
                  </div>
                </div>
                <RowButtons
                  lockedBy={lockedBy}
                  busy={busy}
                  deleting={deleting === pfx.prefix_id}
                  name={`prefix ${pfx.prefix}`}
                  onEdit={canEdit ? () => startEditLandline(pfx) : undefined}
                  onDelete={canDelete ? () => setConfirm({ kind: 'prefix', item: pfx }) : undefined}
                />
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  const showFormPanel = canCreate || canEdit
  const formTitle = isEditing ? `Edit ${activeTab.singular}` : `Add ${activeTab.singular}`

  // ── delete confirmation ────────────────────────────────────────────────────
  let confirmTitle = '', confirmDescription = '', confirmLabel = 'Delete'
  if (confirm?.kind === 'prefix') {
    confirmTitle       = `Delete prefix (${confirm.item.prefix})?`
    confirmDescription = `${confirm.item.city} will no longer be offered for landline numbers. Numbers already saved keep their prefix.`
  } else if (confirm?.kind === 'vehicle_type') {
    const vt = confirm.item
    if (vt.model_count === 0) {
      confirmTitle       = `Delete ${vt.name}?`
      confirmDescription = 'No truck model uses this type. Past bookings keep the name they were given.'
    } else if (vt.is_active) {
      confirmTitle       = `${vt.name} can't be deleted`
      confirmDescription = `${vt.model_count} truck model${vt.model_count === 1 ? ' still uses' : 's still use'} it. `
        + 'Make it inactive instead: it disappears from the pickers and those models keep it.'
      confirmLabel       = 'Make inactive'
    } else {
      confirmTitle       = `${vt.name} can't be deleted`
      confirmDescription = `${vt.model_count} truck model${vt.model_count === 1 ? ' still uses' : 's still use'} it. `
        + 'It is already inactive. Change those models to another type first, then delete it.'
      confirmLabel       = 'OK'
    }
  }
  if (confirm?.kind === 'handling' || confirm?.kind === 'commodity' || confirm?.kind === 'product') {
    const item  = confirm.item
    const label = confirm.kind === 'handling' ? confirm.item.code : confirm.item.name
    const uses  = usageText(item)
    if (!uses) {
      confirmTitle       = `Delete ${label}?`
      confirmDescription = 'No booking uses it. It is removed for good.'
    } else if (item.is_active) {
      confirmTitle       = `${label} can't be deleted`
      confirmDescription = `It is used on ${uses}, and they would lose it. `
        + 'Make it inactive instead: it disappears from the booking form and they keep it.'
      confirmLabel       = 'Make inactive'
    } else {
      confirmTitle       = `${label} can't be deleted`
      confirmDescription = `It is used on ${uses}, and they would lose it. `
        + 'It is already inactive, so it no longer shows on the booking form.'
      confirmLabel       = 'OK'
    }
  }
  if (deleting) confirmLabel = 'Working…'

  return (
    <div className="flex flex-col min-h-0 h-[calc(100dvh-70px)] lg:h-[calc(100dvh-60px)] overflow-y-auto overflow-x-hidden lg:overflow-hidden bg-[var(--color-bg,#0d0d0d)]">

      {/* header: phone/tablet only, holds the Add button (desktop has it in the panel) */}
      {canCreate && (
        <header className="lg:hidden shrink-0 border-b border-white/[0.07] px-4 py-3 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-xs font-bold uppercase tracking-wide text-black"
            style={{ background: '#4DF9ED' }}
          >
            <Plus size={15} />
            <span>Add<span className="hidden sm:inline"> {activeTab.singular.toLowerCase()}</span></span>
          </button>
        </header>
      )}

      {/* tab bar: scrolls sideways on a phone */}
      <div role="tablist" aria-label="System Maintenance sections" className="shrink-0 flex gap-1 border-b border-white/[0.07] px-2 sm:px-4 pt-2 overflow-x-auto overscroll-x-contain">
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = tab === key
          return (
            <button
              key={key}
              ref={el => { tabRefs.current[key] = el }}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => switchTab(key)}
              className="inline-flex shrink-0 items-center gap-1.5 px-3 pb-2.5 pt-1.5 min-h-[40px] text-xs font-bold uppercase tracking-widest border-b-2 transition-colors whitespace-nowrap"
              style={{
                borderColor: active ? '#4DF9ED' : 'transparent',
                color:       active ? '#4DF9ED' : 'rgba(255,255,255,0.35)',
              }}
            >
              <Icon size={13} />
              {label}
            </button>
          )
        })}
      </div>

      {/* body */}
      <div className="flex flex-[1_0_auto] lg:flex-1 lg:min-h-0 lg:overflow-hidden">

        {/* form panel (lg and up) — only for users who can create/edit this module */}
        {showFormPanel && (
          <div className="hidden lg:flex w-[340px] xl:w-[380px] shrink-0 border-r border-white/[0.07] flex-col">
            <div className="shrink-0 px-4 pt-4 pb-3 border-b border-white/[0.07]">
              <p className="text-[11px] font-bold uppercase tracking-widest text-white/35">
                {isEditing ? 'Edit entry' : 'New entry'}
              </p>
              <h2 className="mt-0.5 text-base font-bold text-white">{formTitle}</h2>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-4">
              {!compact && renderForm()}
            </div>
          </div>
        )}

        {/* list panel */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="shrink-0 px-4 pt-3 pb-3 border-b border-white/[0.07] space-y-2.5">
            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-widest text-white/35">Existing entries</p>
                <h2 className="mt-0.5 text-base font-bold text-white truncate">{activeTab.label}</h2>
              </div>
              {!loading && (
                <p className="shrink-0 text-xs text-white/30 tabular-nums">
                  {q || (tab === 'products' && productFilter) ? `${tabCount} of ${tabTotal}` : tabTotal}
                </p>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
              <div className="flex items-center gap-2 rounded-[10px] px-3 py-2 flex-1 min-w-0 sm:max-w-md" style={{ background: '#2a2828' }}>
                <Search size={16} className="text-white/40 shrink-0" />
                <input
                  type="search"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder={`Search ${activeTab.label.toLowerCase()}…`}
                  aria-label={`Search ${activeTab.label}`}
                  className="min-w-0 flex-1 bg-transparent border-none outline-none text-base sm:text-sm text-white/80 placeholder:text-white/35"
                />
                {search && (
                  <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="-m-1.5 p-1.5 text-white/40">
                    <X size={14} />
                  </button>
                )}
              </div>
              {tab === 'products' && productFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setProductFilter('')
                    if (!editingProduct) setPForm(p => ({ ...p, commodity_id: '' }))
                  }}
                  className="inline-flex max-w-full items-center gap-1.5 self-start sm:self-auto text-[11px] font-bold uppercase tracking-widest px-2.5 py-1.5 rounded-lg border transition-colors"
                  style={{ borderColor: '#4DF9ED55', color: '#4DF9ED', background: 'rgba(77,249,237,0.08)' }}
                  aria-label="Clear commodity filter"
                >
                  <span className="truncate">{commodities.find(c => c.commodity_id === productFilter)?.name ?? 'Filtered'}</span>
                  <X size={12} className="shrink-0" />
                </button>
              )}
            </div>
          </div>
          <div className="flex-[1_0_auto] lg:flex-1 lg:min-h-0 overflow-x-auto lg:overflow-y-auto lg:overscroll-contain p-3 sm:p-4">
            {renderList()}
          </div>
          {!loading && tableReady && rows.length > 0 && (
            <Pagination page={page} totalPages={totalPages} total={tabCount} pageSize={PAGE_SIZE} onPageChange={setPage} disabled={table.fetching} />
          )}
        </div>
      </div>

      {/* form sheet (below lg) */}
      <AnimatePresence>
        {compact && sheetOpen && showFormPanel && (
          <motion.div
            className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/65 sm:p-4"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={requestCloseSheet}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={formTitle}
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ type: 'spring', damping: 28, stiffness: 300 }}
              className="flex w-full sm:max-w-lg max-h-[90dvh] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-white/10 bg-[var(--color-surface,#111)] shadow-2xl"
              onClick={e => e.stopPropagation()}
            >
              <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.07]">
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-widest text-white/35">
                    {isEditing ? 'Edit entry' : 'New entry'}
                  </p>
                  <h2 className="mt-0.5 text-base font-bold text-white truncate">{formTitle}</h2>
                </div>
                <button
                  type="button"
                  onClick={requestCloseSheet}
                  disabled={saving}
                  className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white/50 disabled:opacity-40"
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>
              <SheetBody>{renderForm()}</SheetBody>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {catalogGuard.modal}
      <ReusableModal
        open={!!confirm}
        title={confirmTitle}
        description={confirmDescription}
        confirmLabel={confirmLabel}
        cancelLabel="Cancel"
        disableBackdropClose={!!deleting}
        onCancel={() => { if (!deleting) setConfirm(null) }}
        onConfirm={() => { if (!deleting) void runConfirm() }}
      />
    </div>
  )
}

const rowCls = 'rounded-lg border border-white/[0.07] bg-black/30 p-3 transition-colors'

function RowButtons({ lockedBy, busy, deleting, name, onEdit, onDelete }: {
  lockedBy: string | undefined
  busy:     boolean
  deleting: boolean
  name:     string
  onEdit?:   () => void
  onDelete?: () => void
}) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <RecordLockBadge holder={lockedBy} />
      {onEdit && (
        <Tip label={lockedBy ? `${lockedBy} is editing this` : undefined}><button
          type="button"
          onClick={onEdit}
          disabled={busy}
          className="flex h-9 w-9 items-center justify-center rounded-md text-white/45 transition-colors hover:bg-white/5 hover:text-white/80 disabled:opacity-30"
          aria-label={`Edit ${name}`}
        >
          <Pencil size={15} />
        </button></Tip>
      )}
      {onDelete && (
        <Tip label={lockedBy ? `${lockedBy} is editing this` : undefined}><button
          type="button"
          onClick={onDelete}
          disabled={busy}
          className="flex h-9 w-9 items-center justify-center rounded-md text-white/45 transition-colors hover:bg-red-500/10 hover:text-red-400 disabled:opacity-30"
          aria-label={`Delete ${name}`}
        >
          {deleting
            ? <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border border-white/20 border-t-white/60" />
            : <Trash2 size={15} />}
        </button></Tip>
      )}
    </div>
  )
}

function EditingChip({ label, onCancel }: { label: string; onCancel: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#4DF9ED]/20 bg-[#4DF9ED]/5 pl-3 pr-1 py-1">
      <p className="min-w-0 truncate text-xs font-bold text-[#4DF9ED]">{label}</p>
      <button
        type="button"
        onClick={onCancel}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/40 transition-colors hover:bg-white/5 hover:text-white/80"
        aria-label="Cancel edit"
      >
        <X size={14} />
      </button>
    </div>
  )
}

/**
 * The phone/tablet sheet: the fields scroll, the Save button sits in a bar
 * below them (SubmitBtn moves itself there), so neither the header nor the
 * button scrolls and the scrollbar stops above the bar.
 */
const SheetFooterCtx = createContext<HTMLElement | null>(null)

function SheetBody({ children }: { children: React.ReactNode }) {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div className="sheet-form flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">
        <SheetFooterCtx.Provider value={footer}>{children}</SheetFooterCtx.Provider>
      </div>
      <div
        ref={setFooter}
        className="shrink-0 border-t border-white/[0.07] px-4 pt-3 empty:hidden"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      />
    </>
  )
}

function SubmitBtn({ label, busy, onClick, disabled = false, icon = true }: {
  label: string; busy: boolean; onClick: () => void; disabled?: boolean; icon?: boolean
}) {
  // In the sheet the button goes to the bar below the fields; inline on
  // desktop it sits after the fields.
  const sheetFooter = useContext(SheetFooterCtx)
  const button = (
    <button
      type="button"
      disabled={busy || disabled}
      onClick={onClick}
      className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-bold transition-colors disabled:opacity-40"
      style={{
        background: 'rgba(77,249,237,0.12)',
        border:     '1px solid rgba(77,249,237,0.30)',
        color:      '#4DF9ED',
      }}
    >
      {icon && <Plus size={15} />}
      {busy ? 'Saving…' : label}
    </button>
  )
  return sheetFooter ? createPortal(button, sheetFooter) : <div>{button}</div>
}

function ActiveSwitch({ value, onChange, onText, offText }: {
  value: boolean; onChange: (v: boolean) => void; onText: string; offText: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="flex w-full min-h-[44px] items-center gap-3 rounded-lg border border-white/10 bg-[#0a0a0a] px-3 py-2 text-left"
    >
      <span
        className="relative h-5 w-9 shrink-0 rounded-full border transition-colors"
        style={{
          background:  value ? '#4DF9ED' : 'rgba(255,255,255,0.08)',
          borderColor: value ? '#4DF9ED' : 'rgba(255,255,255,0.12)',
        }}
      >
        <span
          className="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform"
          style={{ transform: value ? 'translateX(17px)' : 'translateX(2px)' }}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-white">{value ? 'Active' : 'Inactive'}</span>
        <span className="block text-[11px] text-white/40">{value ? onText : offText}</span>
      </span>
    </button>
  )
}

/** "Used on 3 bookings" under a handling code, commodity or product. */
function UsageLine({ item }: { item: { booking_count?: number; product_count?: number } }) {
  // An older server sends no counts: say nothing rather than "not used".
  if (item.booking_count === undefined) return null
  const uses = usageText(item)
  return <p className="text-xs text-white/40 mt-1">{uses ? `Used on ${uses}` : 'Not used on any booking'}</p>
}

function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span
      className={`shrink-0 rounded border px-2 py-0.5 text-[10px] uppercase tracking-widest ${
        active
          ? 'border-[#4DF9ED]/30 text-[#4DF9ED]'
          : 'border-white/10 text-white/30'
      }`}
    >
      {active ? 'Active' : 'Inactive'}
    </span>
  )
}

function EmptyState({ filtered, canAdd, noun, onAdd, onClear }: { filtered: boolean; canAdd: boolean; noun: string; onAdd: () => void; onClear: () => void }) {
  return (
    <TableEmptyState
      icon={Layers}
      filtered={filtered}
      title={filtered ? undefined : 'No entries yet'}
      message={filtered ? 'Nothing matches your search.' : `Add a ${noun} and it appears here.`}
      onClear={onClear}
      action={canAdd && (
        <button type="button" onClick={onAdd} className="lg:hidden text-sm font-bold text-[#4DF9ED]">
          Add the first {noun}
        </button>
      )}
    />
  )
}
