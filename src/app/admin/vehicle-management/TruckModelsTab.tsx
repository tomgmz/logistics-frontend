'use client'

import TableEmptyState from '@/components/ui/TableEmptyState'
import { useRef, useState, type ReactNode } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, Upload, Truck as TruckIcon, Pencil, Archive, ArchiveRestore, Eye } from 'lucide-react'
import type { CreateTruckModelInput, UpdateTruckModelInput } from '@/app/types/truck.types'
import { TruckModel } from '@/app/types/truck-model'
import {
  adminFetchTruckModelsPage,
  adminCreateTruckModel,
  adminUpdateTruckModel,
  adminArchiveTruckModel,
  adminRestoreTruckModel,
  adminUploadTruckModelImage,
} from '@/lib/services/admin/trucks.service'
import ReusableModal from '@/components/layout/ReusableModal'
import { useFormGuard } from '@/lib/hooks/useFormGuard'
import { appToast } from '@/lib/toast'
import { getApiErrorMessage } from '@/lib/api-error'
import { createTruckModelSchema } from '@/lib/validation/truck-model.validation'
import { useRecordLock, useRecordLocks } from '@/lib/hooks/useRecordLock'
import { useLiveTable } from '@/lib/hooks/useLiveTable'
import RecordLockBanner, { RecordLockBadge } from '@/components/ui/RecordLockBanner'
import RowActionMenu, { type RowAction } from '@/components/ui/RowActionMenu'
import { ModelThumb, fmtDimensions, kgToTons } from './vehicle-ui'

import FilterBar from '@/components/ui/FilterBar'
import { TableCard } from '@/components/ui/untitled/table-card'
import { Button } from '@/components/ui/untitled/button'
import { Plus as PlusIcon } from '@untitledui/icons'
import Pagination from '@/components/ui/Pagination'
import { useVehicleTypeOptions } from '@/lib/hooks/useVehicleTypes'
import { useServerTable } from '@/lib/hooks/useServerTable'
import { useDebouncedValue } from '@/lib/hooks/useDebouncedValue'
import { ProtectedImg } from '@/components/ui/FileViewer'
import Dropdown from '@/components/ui/Dropdown'
import { TruncatedText } from '@/components/ui/TruncatedText'
import { ORDER_LABELS, isReversed, orderField, orderRules, reverseParam, withoutOrder } from '@/lib/table-order'
import { Tip } from '@/components/ui/tooltip'


interface ModelFormState {
  name:               string
  vehicle_type:       string
  length_mm:          string
  width_mm:           string
  height_mm:          string
  suitable_for:       string
  stackable_friendly: boolean
  max_volume_cbm:     string
  max_weight_kg:      string
  max_length_cm:      string
  image_url:          string
}

function emptyModelForm(): ModelFormState {
  return {
    name:               '',
    vehicle_type:       '',
    length_mm:          '',
    width_mm:           '',
    height_mm:          '',
    suitable_for:       '',
    stackable_friendly: false,
    max_volume_cbm:     '',
    max_weight_kg:      '',
    max_length_cm:      '',
    image_url:          '',
  }
}

function modelToForm(m: TruckModel): ModelFormState {
  return {
    name:               m.name               ?? '',
    vehicle_type:       m.vehicle_type        ?? '',
    length_mm:          m.length_mm != null ? String(m.length_mm) : '',
    width_mm:           m.width_mm  != null ? String(m.width_mm)  : '',
    height_mm:          m.height_mm != null ? String(m.height_mm) : '',
    suitable_for:       m.suitable_for        ?? '',
    stackable_friendly: m.stackable_friendly  ?? false,
    max_volume_cbm:     m.max_volume_cbm != null ? String(m.max_volume_cbm) : '',
    max_weight_kg:      m.max_weight_kg  != null ? String(m.max_weight_kg)  : '',
    max_length_cm:      m.max_length_cm  != null ? String(m.max_length_cm)  : '',
    image_url:          m.image_url           ?? '',
  }
}

/** Vehicle-management tier, passed down from the page. */
interface Props {
  canCreate: boolean
  canEdit:   boolean
  canDelete: boolean
  /**
   * The Archive module's tab switcher. When given, this is the archived models
   * list only (no Add Model); otherwise current models only.
   */
  archive?:  ReactNode
}

type FormMode    = 'create' | 'edit' | null
type ConfirmKind = 'save' | 'archive' | 'restore' | null

type FieldErrors = Partial<Record<keyof ModelFormState | 'image', string>>

/**
 * Vehicle Management → Models: the truck model catalog as a table. Vehicles
 * pick their model (type, capacity, image) from here. Models are archived,
 * never deleted, so past bookings keep their details.
 */
export default function TruckModelsTab({ canCreate, canEdit, canDelete, archive }: Props) {
  const [search,      setSearch]      = useState('')
  const debouncedSearch = useDebouncedValue(search.trim())
  // Archived models are listed only in the Archive module (2026-11-11).
  const view: 'models' | 'archived' = archive ? 'archived' : 'models'
  const archivedView = view === 'archived'

  // Server-side pages, searched on the server (10 rows on phones, 20 from tablet up).
  const [reverse, setReverse] = useState(false)
  const table = useServerTable(
    async (q) => {
      const res = await adminFetchTruckModelsPage({
        ...q,
        ...reverseParam(reverse),
        ...(debouncedSearch && { search: debouncedSearch }),
        ...(archivedView && { archived: 'only' as const }),
      })
      return { ...res, meta: { ...res.meta, view } }
    },
    `${view}|${debouncedSearch}|${reverse}`,
    { errorMessage: 'Request failed. Please try again.', cacheKey: 'vehicle-models' },
  )
  const { loading, error: listError, page, setPage, pageSize: PAGE_SIZE, total, totalPages } = table
  // Rows from the other tab (a reply still on its way) never show under this one.
  const viewReady   = table.meta?.view === view
  const listLoading = loading || !viewReady
  const models      = viewReady ? table.rows : []
  const modelCount = table.meta?.unfiltered ?? 0

  const [formMode,     setFormMode]    = useState<FormMode>(null)
  const [editingId,    setEditingId]   = useState<string | null>(null)
  const [form,         setForm]        = useState<ModelFormState>(emptyModelForm())
  const [fieldErrors,  setFieldErrors] = useState<FieldErrors>({})
  const [touched,      setTouched]     = useState(false)

  const [imageFile,    setImageFile]    = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [uploadBusy,   setUploadBusy]   = useState(false)

  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null)
  const [archiveTarget, setArchiveTarget] = useState<TruckModel | null>(null)
  const [viewModel,     setViewModel]     = useState<TruckModel | null>(null)
  const [actionBusy,  setActionBusy]  = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)
  // The model being edited, kept even if a live re-read moves it off this page.
  const editingRef   = useRef<TruckModel | null>(null)
  const editingModel = (editingId && (models.find((m) => m.model_id === editingId)
    ?? (editingRef.current?.model_id === editingId ? editingRef.current : null))) || null
  editingRef.current = editingModel
  // Managed in System Maintenance → Vehicle Types. An edited model keeps its
  // type even if that type has since been made inactive.
  const vehicleTypes = useVehicleTypeOptions(formMode === 'edit' ? editingModel?.vehicle_type : null, !!formMode)
  const initialForm  = useRef<ModelFormState | null>(null)

  const hasChanges = formMode === 'create' || !!imageFile || (
    initialForm.current !== null &&
    (Object.keys(form) as (keyof ModelFormState)[]).some(
      (k) => form[k] !== initialForm.current![k]
    )
  )

  const loadModels = table.reload

  useLiveTable(['live:truck_models'], () => { void loadModels(true) })

  const openCreate = () => {
    setEditingId(null)
    setForm(emptyModelForm())
    setImageFile(null)
    setImagePreview(null)
    setFieldErrors({})
    setTouched(false)
    setFormMode('create')
    initialForm.current = null
  }

  const openEdit = (m: TruckModel) => {
    const formState = modelToForm(m)
    setEditingId(m.model_id)
    setForm(formState)
    setImageFile(null)
    setImagePreview(m.image_url ?? null)
    setFieldErrors({})
    setTouched(false)
    setFormMode('edit')
    initialForm.current = formState
  }

  // One person edits a model at a time. A form that waited on someone else's
  // edit is stale, so it is closed rather than saved over theirs.
  const modelLock = useRecordLock({
    type:    'truck_model',
    id:      formMode === 'edit' ? editingId : null,
    onStale: () => {
      appToast.info('This model was just changed by someone else. Reopen it to edit the latest.', {
        action: 'truck-model-stale', entityId: editingId ?? undefined,
      })
      closeForm()
      void loadModels()
    },
  })
  const modelLocks = useRecordLocks('truck_model', canEdit || canDelete)

  const closeForm = () => {
    setFormMode(null)
    setEditingId(null)
    setImageFile(null)
    setImagePreview(null)
    setFieldErrors({})
    setTouched(false)
    initialForm.current = null
  }

  // Closing the model form with changes asks first (user 2026-11-27).
  const closeDirty = !!formMode && (!!imageFile || (Object.keys(form) as (keyof ModelFormState)[])
    .some((k) => form[k] !== (initialForm.current ?? emptyModelForm())[k]))
  const formGuard = useFormGuard(closeDirty)
  const requestCloseForm = () => formGuard.requestClose(closeForm)

  const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp']
  const MAX_SIZE_BYTES = 5 * 1024 * 1024 // 5 MB

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (!ALLOWED_TYPES.includes(file.type)) {
      setFieldErrors((prev) => ({ ...prev, image: 'Only PNG, JPG, and WEBP images are allowed.' }))
      return
    }

    if (file.size > MAX_SIZE_BYTES) {
      setFieldErrors((prev) => ({ ...prev, image: 'Image must be 5 MB or smaller.' }))
      return
    }

    setImageFile(file)
    setImagePreview(URL.createObjectURL(file))
    setForm((f) => ({ ...f, image_url: '' }))
    setFieldErrors((prev) => ({ ...prev, image: undefined }))
  }

  const handleVehicleTypeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setForm((f) => ({ ...f, vehicle_type: e.target.value }))
    setFieldErrors((prev) => ({ ...prev, vehicle_type: undefined }))
  }

  function validate(): boolean {
    const hasImage = !!(imagePreview || form.image_url)

    const result = createTruckModelSchema.safeParse({
      name:               form.name.trim(),
      vehicle_type:       form.vehicle_type,
      length_mm:          form.length_mm,
      width_mm:           form.width_mm,
      height_mm:          form.height_mm,
      suitable_for:       form.suitable_for.trim(),
      stackable_friendly: form.stackable_friendly,
      max_volume_cbm:     form.max_volume_cbm,
      max_weight_kg:      form.max_weight_kg,
      max_length_cm:      form.max_length_cm,
      image_url:          hasImage ? 'https://placeholder.com' : '',
    })

    const errs: FieldErrors = {}

    if (!result.success) {
      for (const issue of result.error.issues) {
        const key = issue.path[0] as keyof FieldErrors
        if (!errs[key]) errs[key] = issue.message
      }
    }

    if (!hasImage) {
      errs.image = 'An image is required.'
    }

    setFieldErrors(errs)
    return Object.keys(errs).length === 0
  }

  const handleSaveClick = () => {
    setTouched(true)
    if (!validate()) return
    setConfirmKind('save')
  }

  const handleArchiveClick = (m: TruckModel) => {
    setArchiveTarget(m)
    setConfirmKind('archive')
  }

  // The row's 3-dot menu. Viewing stays open while someone else is editing
  // the model; the writes wait for them.
  function rowActions(m: TruckModel): RowAction[] {
    const lockedBy = modelLocks.get(m.model_id)
    const lockedTitle = lockedBy ? `${lockedBy} is editing this model` : undefined
    const actions: RowAction[] = [
      { label: 'View Details', icon: <Eye size={13} />, onSelect: () => setViewModel(m) },
    ]
    // An archived model can only be viewed or restored (2026-11-18).
    if (m.archived_at) {
      if (canDelete) {
        actions.push({
          label: 'Restore', icon: <ArchiveRestore size={13} />, separated: true,
          onSelect: () => { setArchiveTarget(m); setConfirmKind('restore') },
          disabled: !!lockedBy, title: lockedTitle,
        })
      }
      return actions
    }
    if (canEdit) {
      actions.push({
        label: 'Update Details', icon: <Pencil size={13} />, onSelect: () => openEdit(m),
        disabled: !!lockedBy, title: lockedTitle,
      })
    }
    if (canDelete) {
      actions.push({
        label: 'Archive', icon: <Archive size={13} />, tone: 'warning', separated: true,
        onSelect: () => handleArchiveClick(m),
        disabled: !!lockedBy, title: lockedTitle,
      })
    }
    return actions
  }

  const executeSave = async () => {
    setActionBusy(true)
    try {
      let finalUrl = form.image_url

      if (imageFile) {
        setUploadBusy(true)
        finalUrl = await adminUploadTruckModelImage(imageFile)
        setUploadBusy(false)
      }

      const payload = {
        name:               form.name.trim(),
        vehicle_type:       form.vehicle_type,
        length_mm:          parseInt(form.length_mm, 10),
        width_mm:           parseInt(form.width_mm, 10),
        height_mm:          parseInt(form.height_mm, 10),
        suitable_for:       form.suitable_for.trim(),
        stackable_friendly: form.stackable_friendly,
        max_volume_cbm:     parseFloat(form.max_volume_cbm),
        max_weight_kg:      parseFloat(form.max_weight_kg),
        max_length_cm:      parseFloat(form.max_length_cm),
        image_url:          finalUrl,
      }

      if (formMode === 'create') {
        await adminCreateTruckModel(payload as CreateTruckModelInput)
        appToast.success('Truck model created.', { action: 'truck-model-save' })
      } else if (formMode === 'edit' && editingId) {
        await adminUpdateTruckModel(editingId, payload as UpdateTruckModelInput)
        appToast.success('Truck model updated.', { action: 'truck-model-save', entityId: editingId })
      }

      setConfirmKind(null)
      closeForm()
      await loadModels()
    } catch (e) {
      setConfirmKind(null)
      setUploadBusy(false)
      setFieldErrors({ name: getApiErrorMessage(e, 'Request failed. Please try again.') })
    } finally {
      setActionBusy(false)
    }
  }

  const executeArchive = async () => {
    if (!archiveTarget) return
    const id = archiveTarget.model_id
    setActionBusy(true)
    try {
      await adminArchiveTruckModel(id)
      appToast.success(`${archiveTarget.name} archived.`, { action: 'truck-model-archive', entityId: id })
      if (editingId === id) closeForm()
      if (viewModel?.model_id === id) setViewModel(null)
      setArchiveTarget(null)
      setConfirmKind(null)
      await loadModels()
    } catch (e) {
      // Most often: vehicles still use this model. The server names them.
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action: 'truck-model-archive', entityId: id })
      setConfirmKind(null)
    } finally {
      setActionBusy(false)
    }
  }

  const executeRestore = async () => {
    if (!archiveTarget) return
    const id = archiveTarget.model_id
    setActionBusy(true)
    try {
      await adminRestoreTruckModel(id)
      appToast.success(`${archiveTarget.name} restored. It is back in the catalog.`, { action: 'truck-model-restore', entityId: id })
      if (viewModel?.model_id === id) setViewModel(null)
      setArchiveTarget(null)
      setConfirmKind(null)
      await loadModels()
    } catch (e) {
      appToast.error(getApiErrorMessage(e, 'Request failed. Please try again.'), { action: 'truck-model-restore', entityId: id })
      setConfirmKind(null)
    } finally {
      setActionBusy(false)
    }
  }

  const confirmTitle = confirmKind === 'restore'
    ? 'Restore model?'
    : confirmKind === 'archive'
    ? 'Archive model?'
    : formMode === 'create' ? 'Create model?' : 'Save changes?'

  const confirmDescription = confirmKind === 'restore'
    ? `"${archiveTarget?.name ?? 'This model'}" goes back in the catalog and can be picked for vehicles again. `
      + 'Vehicles archived with it stay archived until restored one by one.'
    : confirmKind === 'archive'
    ? `"${archiveTarget?.name ?? 'This model'}" will be hidden from the catalog and can no longer be picked for vehicles. `
      + 'Past bookings keep their details. A model still used by an active vehicle cannot be archived.'
    : formMode === 'create'
      ? `Add "${form.name.trim() || 'this model'}" to the catalog?`
      : `Save updates to "${form.name.trim() || 'this model'}"?`

  const confirmLabel = actionBusy
    ? (uploadBusy ? 'Uploading…' : confirmKind === 'restore' ? 'Restoring…' : 'Saving…')
    : confirmKind === 'restore'
      ? 'Restore'
    : confirmKind === 'archive'
      ? 'Archive'
      : formMode === 'create' ? 'Create' : 'Save'

  const inputCls = (hasErr: boolean) =>
    `w-full rounded-lg border bg-[#111] px-3 py-2.5 text-base sm:text-sm text-white outline-none transition-colors
     ${hasErr
       ? 'border-red-400/60 focus:border-red-400'
       : 'border-white/10 focus:border-[var(--color-cyan)]/40'}`

  return (
    <>
      <div className={`flex flex-1 min-h-0 flex-col gap-3 overflow-y-auto overflow-x-hidden lg:overflow-hidden ${archive ? '' : 'p-3 lg:p-4'}`}>
        <TableCard.Root className="flex flex-col flex-[1_0_auto] lg:flex-1 lg:min-h-0">
          <FilterBar
            layout="split"
            // Names exactly what the server searches (truck-model.controller.ts).
            search={{ value: search, onChange: setSearch, placeholder: 'Search model, type or use' }}
            leading={archive}
            fields={[orderField(archivedView ? ORDER_LABELS.newest : ORDER_LABELS.name)]}
            values={orderRules(reverse)}
            onChange={(v) => setReverse(isReversed(v))}
            trailing={canCreate && !archivedView && (
              <Button size="toolbar" color="accent" iconLeading={PlusIcon} onClick={openCreate}>
                Add Model
              </Button>
            )}
          />

          {listLoading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 py-16">
              <div
                className="w-9 h-9 border-2 border-t-transparent rounded-full animate-spin"
                style={{ borderColor: 'var(--color-cyan)' }}
              />
              <p className="text-sm text-white/45">Loading models…</p>
            </div>
          ) : listError ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6">
              <p className="text-red-400 text-sm text-center">{listError}</p>
              <button type="button" onClick={() => void loadModels()} className="text-[var(--color-cyan)] text-sm font-semibold">
                Try again
              </button>
            </div>
          ) : (
            <>
            <div className="flex flex-col overflow-x-auto lg:overflow-auto flex-[1_0_auto] lg:flex-1 lg:min-h-0">
              <table className="data-table min-w-[700px]">
                <thead className="sticky top-0 z-10">
                  <tr className="[&>th]:whitespace-nowrap">
                    <th className="w-14 3xl:w-[100px]">image</th>
                    <th>model</th>
                    <th>vehicle type</th>
                    <th className="hidden md:table-cell">cargo bed (mm)</th>
                    <th>max weight</th>
                    <th className="hidden md:table-cell">max volume</th>
                    <th className="hidden lg:table-cell">stackable</th>
                    {archivedView && <th className="whitespace-nowrap">archived on</th>}
                    <th className="text-right">actions</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => (
                    <tr key={m.model_id} className="transition-colors [@media(hover:hover)]:hover:bg-[#2a2a2a]/40">
                      <td>
                        <ModelThumb imageUrl={m.image_url ?? null} label={m.name} size={40} />
                      </td>
                      <td className="t-name max-w-[240px] truncate"><TruncatedText>{m.name}</TruncatedText></td>
                      <td>{m.vehicle_type ?? '—'}</td>
                      <td className="hidden md:table-cell tabular-nums">{fmtDimensions(m)}</td>
                      <td className="tabular-nums whitespace-nowrap">
                        {m.max_weight_kg != null ? `${m.max_weight_kg.toLocaleString()} kg · ${kgToTons(m.max_weight_kg)} t` : '—'}
                      </td>
                      <td className="hidden md:table-cell tabular-nums">
                        {m.max_volume_cbm != null ? `${m.max_volume_cbm} cbm` : '—'}
                      </td>
                      <td className="hidden lg:table-cell">
                        {m.stackable_friendly
                          ? <span className="text-[#3af626]">Yes</span>
                          : <span className="text-[#818181]">No</span>}
                      </td>
                      {archivedView && (
                        <td className="whitespace-nowrap">
                          {m.archived_at
                            ? new Date(m.archived_at).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' })
                            : '—'}
                        </td>
                      )}
                      <td>
                        <div className="flex items-center justify-end gap-1.5">
                          <RecordLockBadge holder={modelLocks.get(m.model_id)} />
                          <RowActionMenu brightText label={`Actions for ${m.name}`} heading={m.name} actions={rowActions(m)} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {models.length === 0 && (
                <TableEmptyState
                  icon={TruckIcon}
                  filtered={modelCount > 0}
                  title={modelCount === 0 ? (archivedView ? 'No archived models' : 'No truck models yet') : undefined}
                  message={modelCount > 0
                    ? 'No models match your search.'
                    : archivedView ? 'Archived models appear here.' : 'Add a model before adding vehicles of that kind.'}
                  onClear={() => { setSearch(''); setReverse(false) }}
                  action={modelCount === 0 && canCreate && !archivedView && (
                    <button type="button" onClick={openCreate} className="text-[var(--color-cyan)] text-sm font-bold">
                      Add the first model
                    </button>
                  )}
                />
              )}
            </div>
            <Pagination page={page} totalPages={totalPages} total={total} pageSize={PAGE_SIZE} onPageChange={setPage} disabled={table.fetching} />
            </>
          )}
        </TableCard.Root>
      </div>

      {/* Create / Edit form modal */}
      <AnimatePresence>
        {formMode && (
          <motion.div
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/65"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={requestCloseForm}
          >
            <motion.div
              initial={{ y: 12, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 12, opacity: 0 }}
              transition={{ type: 'spring', damping: 26, stiffness: 280 }}
              className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--color-surface)] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header stays put; only the body below it scrolls. */}
              <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
                <h2 className="text-sm font-bold text-white uppercase tracking-widest">
                  {formMode === 'create' ? 'New truck model' : 'Edit truck model'}
                </h2>
                <button type="button" onClick={requestCloseForm} className="p-2 rounded-lg hover:bg-white/5 text-white/50">
                  <X size={18} />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
              <RecordLockBanner lock={modelLock} noun="truck model" className="mx-4 mt-4" />
              <fieldset
                disabled={modelLock.readOnly}
                className={`p-4 space-y-4 min-w-0 border-0 m-0 ${modelLock.readOnly ? 'pointer-events-none opacity-70' : ''}`}
              >

                {/* Image upload */}
                <div className="flex flex-col gap-1">
                  <div
                    className="relative flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed cursor-pointer transition-colors overflow-hidden"
                    style={{
                      borderColor: fieldErrors.image
                        ? 'rgba(246,38,38,0.6)'
                        : imagePreview ? 'transparent' : 'rgba(255,255,255,0.12)',
                      minHeight: 140,
                    }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {imagePreview ? (
                      <>
                        <ProtectedImg src={imagePreview} alt="Preview" className="w-full h-40 object-cover rounded-xl" />
                        <div className="absolute inset-0 bg-black/50 opacity-0 hover:opacity-100 transition-opacity flex items-center justify-center gap-2 rounded-xl">
                          <Upload size={18} className="text-white" />
                          <span className="text-sm font-semibold text-white">Change image</span>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col items-center gap-2 py-6 text-white/30 hover:text-white/50 transition-colors">
                        <Upload size={28} />
                        <span className="text-xs font-semibold">Click to upload image</span>
                        <span className="text-[10px]">PNG, JPG, WEBP · max 5 MB</span>
                      </div>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={handleFileChange}
                    />
                  </div>
                  {fieldErrors.image && (
                    <p className="text-[11px] text-red-400 mt-0.5">{fieldErrors.image}</p>
                  )}
                </div>

                {/* Model name */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold uppercase text-white/40">
                    Model name <span className="text-red-400">*</span>
                  </label>
                  <input
                    value={form.name}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, name: e.target.value }))
                      if (touched) setFieldErrors((prev) => ({ ...prev, name: undefined }))
                    }}
                    className={inputCls(!!fieldErrors.name)}
                    placeholder="e.g. Isuzu NQR 4HK1"
                  />
                  {fieldErrors.name && <p className="text-[11px] text-red-400">{fieldErrors.name}</p>}
                </div>

                {/* Vehicle type */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold uppercase text-white/40">
                    Vehicle type <span className="text-red-400">*</span>
                  </label>
                  <Dropdown
                    value={form.vehicle_type}
                    onChange={handleVehicleTypeChange}
                    className={inputCls(!!fieldErrors.vehicle_type)}
                    style={{ colorScheme: 'dark' }}
                    disabled={vehicleTypes.loading}
                  >
                    <option value="">{vehicleTypes.loading ? 'Loading types…' : 'Select type'}</option>
                    {vehicleTypes.options.map((vt) => (
                      <option key={vt} value={vt}>{vt}</option>
                    ))}
                  </Dropdown>
                  {!vehicleTypes.loading && (vehicleTypes.error || vehicleTypes.options.length === 0) && (
                    <p className="text-[11px] text-amber-200/90">
                      {vehicleTypes.error
                        ? "Couldn't load the vehicle types. Close and reopen the form to try again."
                        : 'No vehicle types yet. An administrator adds them in System Maintenance → Vehicle Types.'}
                    </p>
                  )}
                  {fieldErrors.vehicle_type && (
                    <p className="text-[11px] text-red-400">{fieldErrors.vehicle_type}</p>
                  )}
                </div>

                {/* Dimensions */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold uppercase text-white/40">
                    Dimensions (mm) <span className="text-red-400">*</span>
                  </label>
                  <div className="flex items-start gap-2">
                    {(
                      [
                        { key: 'length_mm', sub: 'L', placeholder: 'Length' },
                        { key: 'width_mm',  sub: 'W', placeholder: 'Width'  },
                        { key: 'height_mm', sub: 'H', placeholder: 'Height' },
                      ] as const
                    ).map(({ key, sub, placeholder }, i) => (
                      <div key={key} className="flex items-center gap-2 flex-1 min-w-0">
                        <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={form[key]}
                            onChange={(e) => {
                              setForm((f) => ({ ...f, [key]: e.target.value }))
                              if (touched) setFieldErrors((prev) => ({ ...prev, [key]: undefined }))
                            }}
                            className={inputCls(!!fieldErrors[key])}
                            placeholder={placeholder}
                          />
                          <p className="text-[10px] text-white/25 text-center">{sub}</p>
                          {fieldErrors[key] && (
                            <p className="text-[11px] text-red-400">{fieldErrors[key]}</p>
                          )}
                        </div>
                        {i < 2 && (
                          <span className="text-white/30 font-bold text-base pb-5">×</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Max weight / volume / length */}
                <div className="grid grid-cols-3 gap-3">
                  {(
                    [
                      { key: 'max_weight_kg',  label: 'Max weight (kg)',  placeholder: 'E.g. 4000',  step: '0.01' },
                      { key: 'max_volume_cbm', label: 'Max volume (cbm)', placeholder: 'E.g. 34.56', step: '0.01' },
                      { key: 'max_length_cm',  label: 'Max length (cm)',  placeholder: 'E.g. 600',   step: '0.1'  },
                    ] as const
                  ).map(({ key, label, placeholder, step }) => (
                    <div key={key} className="flex flex-col gap-1">
                      <label className="text-[11px] font-bold uppercase text-white/40">
                        {label} <span className="text-red-400">*</span>
                      </label>
                      <input
                        type="number"
                        step={step}
                        min="0"
                        value={form[key]}
                        onChange={(e) => {
                          setForm((f) => ({ ...f, [key]: e.target.value }))
                          if (touched) setFieldErrors((prev) => ({ ...prev, [key]: undefined }))
                        }}
                        className={inputCls(!!fieldErrors[key])}
                        placeholder={placeholder}
                      />
                      {fieldErrors[key] && (
                        <p className="text-[11px] text-red-400">{fieldErrors[key]}</p>
                      )}
                    </div>
                  ))}
                </div>

                {/* Suitable for */}
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-bold uppercase text-white/40">
                    Suitable for <span className="text-red-400">*</span>
                  </label>
                  <input
                    value={form.suitable_for}
                    onChange={(e) => {
                      setForm((f) => ({ ...f, suitable_for: e.target.value }))
                      if (touched) setFieldErrors((prev) => ({ ...prev, suitable_for: undefined }))
                    }}
                    className={inputCls(!!fieldErrors.suitable_for)}
                    placeholder="e.g. Medium cargo, FMCG deliveries"
                  />
                  {fieldErrors.suitable_for && (
                    <p className="text-[11px] text-red-400">{fieldErrors.suitable_for}</p>
                  )}
                </div>

                {/* Stackable toggle */}
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <div
                    className="w-9 h-5 rounded-full border transition-colors relative shrink-0"
                    style={{
                      background:  form.stackable_friendly ? 'var(--color-cyan)' : 'rgba(255,255,255,0.08)',
                      borderColor: form.stackable_friendly ? 'var(--color-cyan)' : 'rgba(255,255,255,0.12)',
                    }}
                    onClick={() => setForm((f) => ({ ...f, stackable_friendly: !f.stackable_friendly }))}
                  >
                    <div
                      className="absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform shadow"
                      style={{ transform: form.stackable_friendly ? 'translateX(18px)' : 'translateX(2px)' }}
                    />
                  </div>
                  <span className="text-sm text-white/70">Stackable friendly</span>
                </label>

                {/* API / server error */}
                {touched && fieldErrors.name && actionBusy === false && (
                  <p className="text-xs text-red-400 border border-red-500/25 rounded-lg px-3 py-2 bg-red-500/10">
                    {fieldErrors.name}
                  </p>
                )}

              </fieldset>

              </div>

              {/* Footer: stays below the scrolling form, so the scrollbar stops above it. */}
              <div className="shrink-0 bg-[var(--color-surface)] flex items-center justify-between gap-2 px-4 py-3 border-t border-white/[0.07]">
                {formMode === 'edit' && editingModel && canDelete && (
                  <button
                    type="button"
                    onClick={() => handleArchiveClick(editingModel)}
                    disabled={modelLock.readOnly}
                    className="text-xs font-semibold text-yellow-400 hover:underline disabled:opacity-40 disabled:no-underline"
                  >
                    Archive model…
                  </button>
                )}
                <div className="flex gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={requestCloseForm}
                    className="px-4 py-2 rounded-lg border border-white/15 text-sm text-white/80 hover:bg-white/5"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveClick}
                    disabled={actionBusy || !hasChanges || modelLock.readOnly}
                    className="px-4 py-2 rounded-lg text-sm font-bold text-black disabled:opacity-50"
                    style={{ background: 'var(--color-cyan)' }}
                  >
                    {formMode === 'create' ? 'Create' : 'Save'}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Read-only model details */}
      <AnimatePresence>
        {viewModel && (
          <motion.div
            className="fixed inset-0 z-[66] flex items-center justify-center p-4 bg-black/65"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setViewModel(null)}
          >
            <motion.div
              initial={{ y: 12, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 12, opacity: 0 }}
              transition={{ type: 'spring', damping: 26, stiffness: 280 }}
              role="dialog"
              aria-modal="true"
              aria-label={`Details for ${viewModel.name}`}
              className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[var(--color-surface)] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header stays put; only the body below it scrolls. */}
              <div className="shrink-0 flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
                <h2 className="text-sm font-bold text-white uppercase tracking-widest">Truck model details</h2>
                <button type="button" onClick={() => setViewModel(null)} className="p-2 rounded-lg hover:bg-white/5 text-white/50" aria-label="Close">
                  <X size={18} />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
              <div className="p-4 space-y-4">
                {viewModel.image_url ? (
                  <ProtectedImg src={viewModel.image_url} alt={viewModel.name} className="w-full h-44 object-cover rounded-xl border border-white/10 bg-black/30" />
                ) : (
                  <div className="w-full h-44 rounded-xl border border-white/10 bg-white/[0.04] flex items-center justify-center">
                    <TruckIcon size={40} className="text-white/20" />
                  </div>
                )}

                <div>
                  <p className="text-base font-semibold text-white">{viewModel.name}</p>
                  {viewModel.vehicle_type && (
                    <span
                      className="inline-flex mt-1 text-[10px] font-bold px-2 py-0.5 rounded-md border"
                      style={{ background: 'rgba(77,249,237,0.08)', borderColor: 'rgba(77,249,237,0.25)', color: 'var(--color-cyan)' }}
                    >
                      {viewModel.vehicle_type}
                    </span>
                  )}
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-black/20 px-3">
                  {([
                    ['Dimensions (mm)', fmtDimensions(viewModel)],
                    ['Max weight',      viewModel.max_weight_kg  != null ? `${viewModel.max_weight_kg.toLocaleString()} kg` : '—'],
                    ['Max volume',      viewModel.max_volume_cbm != null ? `${viewModel.max_volume_cbm} cbm` : '—'],
                    ['Max length',      viewModel.max_length_cm  != null ? `${viewModel.max_length_cm} cm` : '—'],
                    ['Suitable for',    viewModel.suitable_for || '—'],
                    ['Stackable',       viewModel.stackable_friendly ? 'Yes' : 'No'],
                    ['Added',           viewModel.created_at ? new Date(viewModel.created_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'],
                    ...(viewModel.archived_at ? [['Archived', new Date(viewModel.archived_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })] as const] : []),
                  ] as const).map(([label, value]) => (
                    <div key={label} className="flex items-start justify-between gap-4 py-2 border-b border-white/[0.05] last:border-0">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-white/40 shrink-0">{label}</span>
                      <span className="text-sm text-white/80 text-right min-w-0 break-words">{value}</span>
                    </div>
                  ))}
                </div>
              </div>
              </div>

              {/* Buttons stay below the scrolling details. */}
              <div className="shrink-0 flex justify-end gap-2 px-4 py-3 border-t border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setViewModel(null)}
                  className="px-4 py-2 rounded-lg border border-white/15 text-sm text-white/80 hover:bg-white/5"
                >
                  Close
                </button>
                {canEdit && !viewModel.archived_at && (
                <Tip label={modelLocks.has(viewModel.model_id) ? `${modelLocks.get(viewModel.model_id)} is editing this model` : undefined}><button
                  type="button"
                  disabled={modelLocks.has(viewModel.model_id)}
                  onClick={() => { const m = viewModel; setViewModel(null); openEdit(m) }}
                  className="px-4 py-2 rounded-lg text-sm font-bold text-black disabled:opacity-40"
                  style={{ background: 'var(--color-cyan)' }}
                >
                  Update Details
                </button></Tip>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {formGuard.modal}

      <ReusableModal
        open={!!confirmKind}
        title={confirmTitle}
        description={confirmDescription}
        confirmLabel={confirmLabel}
        cancelLabel="Cancel"
        disableBackdropClose={actionBusy}
        onCancel={() => {
          if (actionBusy) return
          setConfirmKind(null)
          if (confirmKind === 'archive' || confirmKind === 'restore') setArchiveTarget(null)
        }}
        onConfirm={() => {
          if (confirmKind === 'restore') void executeRestore()
          else if (confirmKind === 'archive') void executeArchive()
          else void executeSave()
        }}
      />
    </>
  )
}