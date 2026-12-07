'use client'

import { useState, useCallback, useEffect, useRef, Suspense, Fragment } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { Check, XCircle } from 'lucide-react'
import StepBookingDetails from './BookingDetails'
import StepReview from './ReviewBooking'
import { useBookingStore } from '@/lib/store/booking.store'
import { setStep, resetBooking, loadResubmitDraft, isBookingDraftDirty } from '@/lib/store/booking.store'
import { bookingService } from '@/lib/services/client/booking.service'
import type { BookingWithRelations } from '@/lib/types/booking-relations'
import { bookingToResubmitDraft, isAwaitingResubmit, isEditablePending, isFinalRejection, MAX_RESUBMISSIONS } from '@/lib/booking-resubmit'
import { rejectionFieldList } from '@/lib/booking-rejection-fields'
import { getApiErrorMessage } from '@/lib/api-error'
import { appToast } from '@/lib/toast'
import { loadDraftFiles, saveDraftFiles, forgetBookingDraftNow } from '@/lib/store/booking-draft'
import { useResolvedBookingKey } from '@/lib/booking-url'
import ReusableModal from '@/components/layout/ReusableModal'
import './BookingDetails.css'

const STEPS = [
  { id: 1, label: 'Booking Details' },
  { id: 2, label: 'Review'          },
]

const slideVariants = {
  enter:  (dir: number) => ({ x: dir > 0 ?  56 : -56, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit:   (dir: number) => ({ x: dir > 0 ? -56 :  56, opacity: 0 }),
}

/**
 * Reads `?resubmit=<bookingId>` (the Edit & Resubmit button on a rejected
 * booking) and loads that booking into the wizard for the client to correct.
 * Leaving the parameter off while a correction is loaded drops back to a blank
 * new booking. Isolated so useSearchParams sits under its own Suspense boundary.
 */
function ResubmitLoader({ onLoaded, onLoading }: {
  onLoaded:  () => void
  onLoading: (loading: boolean) => void
}) {
  const router       = useRouter()
  // ?resubmit=<code> (older links: the number or the id) corrects a rejected booking;
  // ?edit=<code> changes one still waiting for approval (2026-11-27).
  // undefined = still looking it up.
  const params       = useSearchParams()
  const editKey      = params.get('edit')
  const mode: 'resubmit' | 'edit' = editKey ? 'edit' : 'resubmit'
  const key          = editKey ?? params.get('resubmit')
  const resolved     = useResolvedBookingKey(key, mode, false)
  const refusal      = mode === 'edit'
    ? 'This booking has already been reviewed and can no longer be changed.'
    : 'This booking can no longer be edited and resubmitted.'
  const id           = resolved ?? null
  const loadedId     = useBookingStore((s) => s.resubmit?.bookingId ?? null)
  const loadedIdRef  = useRef(loadedId)
  loadedIdRef.current = loadedId

  useEffect(() => {
    // Wait for the lookup, so a correction already loaded isn't dropped meanwhile.
    if (key && resolved === undefined) return
    if (key && resolved === null) {
      appToast.error(refusal)
      router.replace('/client/booking')
      return
    }
    if (!id) {
      if (loadedIdRef.current) {
        resetBooking()
        onLoaded()
      }
      return
    }
    // Already loaded — keep the client's edits (e.g. coming back to this page).
    if (loadedIdRef.current === id) return

    let cancelled = false
    onLoading(true)
    ;(async () => {
      try {
        const booking = await bookingService.getBookingById(id) as BookingWithRelations
        if (cancelled) return
        if (booking && mode === 'resubmit' && isFinalRejection(booking)) {
          appToast.error(`This booking was already resubmitted ${MAX_RESUBMISSIONS} times, the most allowed, so the rejection is final. Make a new booking if you still need the delivery.`)
          router.replace('/client/booking')
          return
        }
        if (!booking || !(mode === 'edit' ? isEditablePending(booking) : isAwaitingResubmit(booking))) {
          appToast.error(refusal)
          router.replace('/client/booking')
          return
        }
        loadResubmitDraft(bookingToResubmitDraft(booking, mode))
        onLoaded()
      } catch (err) {
        if (cancelled) return
        appToast.error(getApiErrorMessage(err, 'Could not load the booking.'))
        router.replace('/client/booking')
      } finally {
        if (!cancelled) onLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [key, resolved, id, mode, refusal, router, onLoaded, onLoading])

  return null
}

export default function BookingWizard() {
  const router   = useRouter()
  const step     = useBookingStore((s) => s.step)
  const service  = useBookingStore((s) => s.service)
  const resubmit = useBookingStore((s) => s.resubmit)
  // The form is restored from this tab's draft before anything reads it, so a
  // reload neither flashes an empty form nor lets ResubmitLoader refetch over
  // the client's edits.
  const rehydrated = useBookingStore((s) => s.hydrated)
  const [loadingDraft, setLoadingDraft] = useState(false)

  const [dir,          setDir]          = useState(1)
  const [wizardKey,    setWizardKey]    = useState(0)
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [filesRestored, setFilesRestored] = useState(false)

  // Attached documents survive the reload too (kept in IndexedDB, not Redux).
  useEffect(() => {
    let cancelled = false
    loadDraftFiles().then((files) => {
      if (cancelled) return
      if (files.length) setPendingFiles(files)
      setFilesRestored(true)
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (filesRestored) void saveDraftFiles(pendingFiles)
  }, [pendingFiles, filesRestored])

  const goNext = () => {
    setDir(1)
    setStep(step + 1)
  }
  const goBack = () => {
    setDir(-1)
    setStep(step - 1)
  }

  const handleNewBooking = useCallback(() => {
    setPendingFiles([])
    resetBooking()
    setWizardKey(k => k + 1)
    // Drop a ?resubmit= / ?edit= left over from changing a booking.
    router.replace('/client/booking')
  }, [router])

  // A booking loaded for correction starts the wizard over, without any files
  // queued for the previous one.
  const handleDraftLoaded = useCallback(() => {
    setPendingFiles([])
    setDir(1)
    setWizardKey(k => k + 1)
  }, [])

  // ── Leaving or reloading with details entered: Discard or Stay (2026-12-07)
  const dirty = useBookingStore((s) => isBookingDraftDirty(s, pendingFiles.length))
  const ready = rehydrated && filesRestored
  // Where the client was going when asked: another page, or a reload.
  const [pending, setPending] = useState<null | { kind: 'leave'; to: string } | { kind: 'reload' }>(null)
  // Set once the client has answered, so the browser's own prompt below
  // doesn't ask a second time on the way out.
  const answered = useRef(false)

  // Leaving the module through any link (sidebar, header, notification):
  // ask Discard / Stay first (user 2026-12-07: the same two choices
  // everywhere: lose the details or stay).
  useEffect(() => {
    if (!ready || !dirty) return
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.hasAttribute('download') || (a.target && a.target !== '_self')) return
      let url: URL
      try { url = new URL(a.href, window.location.href) } catch { return }
      if (url.origin !== window.location.origin) return
      if (url.pathname === '/client/booking' || url.pathname.startsWith('/client/booking/')) return
      e.preventDefault()
      e.stopPropagation()
      setPending({ kind: 'leave', to: url.pathname + url.search + url.hash })
    }
    // Capture on the document runs before React's own listener, so the
    // Next.js Link never starts the navigation.
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [ready, dirty])

  // Reloading with the keyboard (F5, Ctrl+R, Cmd+R, with or without Shift):
  // stopped before it happens and asked the same way.
  useEffect(() => {
    if (!ready || !dirty) return
    const onKey = (e: KeyboardEvent) => {
      const reloadKey = e.key === 'F5' || ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'r')
      if (!reloadKey) return
      e.preventDefault()
      setPending({ kind: 'reload' })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ready, dirty])

  // The browser's reload button, closing the tab or typing another address:
  // a page may not show its own pop-up while it unloads, only the browser's
  // "Reload site? / Leave site?" box (what Gmail and Google Docs use), whose
  // Cancel is our Stay. Going ahead loses the details, as Discard does:
  // pagehide fires only once the page really goes, never on Cancel.
  useEffect(() => {
    if (!ready || !dirty) return
    const onUnload = (e: BeforeUnloadEvent) => {
      if (answered.current) return
      e.preventDefault()
      e.returnValue = ''
    }
    const onHide = () => forgetBookingDraftNow()
    window.addEventListener('beforeunload', onUnload)
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      window.removeEventListener('pagehide', onHide)
    }
  }, [ready, dirty])

  const discard = async () => {
    const to = pending
    setPending(null)
    if (!to) return
    setPendingFiles([])
    resetBooking()
    // Wait for the files to be gone, or the reload brings them back.
    await saveDraftFiles([])
    if (to.kind === 'leave') {
      router.push(to.to)
    } else {
      answered.current = true
      window.location.reload()
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">

      <div className="sticky top-0 z-10 shrink-0 border-b border-white/[0.07] bg-[var(--color-bg)]
                      px-4 lg:px-6 h-auto py-3 lg:py-0 lg:h-[62px]
                      grid grid-cols-[1fr_auto_1fr] items-center gap-4">

        <h1 className="font-[family-name:var(--font-alegreya-sc)] text-[17px] 3xl:text-[20px] font-bold text-white whitespace-nowrap">
          {resubmit ? (resubmit.mode === 'edit' ? 'Edit Booking' : 'Edit & Resubmit') : 'New Booking'}
          {resubmit?.reference ? (
            <>
              <span className="text-white/30 mx-1.5">/</span>
              <span>{resubmit.reference}</span>
            </>
          ) : service && (
            <>
              <span className="text-white/30 mx-1.5">/</span>
              <span className="uppercase">{service}</span>
            </>
          )}
        </h1>

        {/* Step, line, step: the line is its own piece with the same space on
            both sides, so it joins the two steps instead of trailing off the
            first one (user 2026-11-17: "looks odd"). */}
        <div className="hidden sm:flex items-center gap-3 lg:gap-4 justify-self-center">
          {STEPS.map((s, i) => (
            <Fragment key={s.id}>
              <StepPip
                step={s}
                isActive={step === s.id}
                isDone={step > s.id}
                onClick={() => {
                  if (s.id < step) {
                    setDir(-1)
                    setStep(s.id)
                  }
                }}
              />
              {i < STEPS.length - 1 && (
                <div aria-hidden className={`w-16 lg:w-24 h-px transition-colors duration-500
                  ${step > s.id ? 'bg-[var(--color-cyan)]' : 'bg-white/20'}`}
                />
              )}
            </Fragment>
          ))}
        </div>

        <span className="sm:hidden justify-self-end ff-regular text-sm whitespace-nowrap text-white">
          {STEPS.find((s) => s.id === step)?.label}
        </span>

        <div className="hidden sm:block" />
      </div>

      {rehydrated && (
        <Suspense fallback={null}>
          <ResubmitLoader onLoaded={handleDraftLoaded} onLoading={setLoadingDraft} />
        </Suspense>
      )}

      {/* Why the booking being corrected was turned down, kept in view while editing. */}
      {resubmit && resubmit.mode !== 'edit' && (
        <div className="shrink-0 flex items-start gap-2 px-4 lg:px-6 py-2.5 border-b border-white/[0.07]"
          style={{ background: 'rgba(246,38,38,0.08)' }}>
          <XCircle size={15} className="shrink-0 mt-0.5" style={{ color: '#f62626' }} />
          <div className="min-w-0 flex flex-col gap-1">
            <p className="ff-sc booking-text text-xs lg:text-sm text-white/85">
              {resubmit.rejectionReason?.trim()
                ? 'This booking was not approved due to the following reason:'
                : 'This booking was not approved.'}
            </p>
            {resubmit.rejectionReason?.trim() && (
              <p className="booking-text text-xs lg:text-sm text-white whitespace-pre-wrap break-words">
                {resubmit.rejectionReason.trim()}
              </p>
            )}
            {(resubmit.rejectionFields?.length ?? 0) > 0 && (
              <p className="booking-text text-xs lg:text-sm text-white/85">
                Please correct: <span className="font-bold text-white">{rejectionFieldList(resubmit.rejectionFields)}</span>.
                {' '}The other details are locked and copied as they are.
                {resubmit.scheduleReopened && ' The original pickup date and time can no longer be booked, so they are open too.'}
              </p>
            )}
            <p className="booking-text text-[11px] lg:text-xs text-white/60">
              Resubmitting sends this as a new booking with a new number; {resubmit.reference ?? 'the rejected one'} stays cancelled.
            </p>
          </div>
        </div>
      )}

      {/* Editing a booking still waiting for approval: say what it does. */}
      {resubmit?.mode === 'edit' && (
        <div className="shrink-0 px-4 lg:px-6 py-2.5 border-b border-white/[0.07]" style={{ background: 'rgba(77,249,237,0.06)' }}>
          <p className="ff-sc booking-text text-xs lg:text-sm text-white/85">
            This booking is still waiting for approval, so you can change any detail. Saving keeps the same booking number and its place in the queue.
          </p>
        </div>
      )}

      {/* Step content — key forces full remount on new booking */}
      <div key={wizardKey} className="flex-1 min-h-0 relative overflow-hidden">
        {loadingDraft && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--color-bg)]/80">
            <span className="ff-sc booking-text text-sm text-white/70">Loading booking…</span>
          </div>
        )}
        {rehydrated && filesRestored && <AnimatePresence mode="wait" custom={dir}>
          <motion.div
            key={step}
            custom={dir}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.38, ease: [0.4, 0, 0.2, 1] as [number, number, number, number] }}
            className="absolute inset-0 overflow-y-auto"
          >
            {step === 1 && (
              <StepBookingDetails
                onNext={goNext}
                files={pendingFiles}
                onFilesChange={setPendingFiles}
              />
            )}
            {step === 2 && (
              <StepReview
                selectedService={service}
                onBack={goBack}
                onNewBooking={handleNewBooking}
                onClearFiles={() => setPendingFiles([])}
                pendingFiles={pendingFiles}
              />
            )}
          </motion.div>
        </AnimatePresence>}
      </div>

      <ReusableModal
        open={!!pending && dirty}
        title={pending?.kind === 'reload'
          ? 'Reload the booking form?'
          : resubmit ? 'Leave this booking?' : 'Leave the booking form?'}
        description="You have not submitted this booking yet. If you continue, the details you entered will be lost."
        confirmLabel="Discard"
        cancelLabel="Stay"
        onConfirm={() => { void discard() }}
        onCancel={() => setPending(null)}
      />
    </div>
  )
}

function StepPip({
  step, isActive, isDone, onClick,
}: {
  step: { id: number; label: string }
  isActive: boolean
  isDone: boolean
  onClick: () => void
}) {
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 group">
      <motion.div
        animate={{
          backgroundColor: isDone
            ? '#3AF626'
            : isActive
            ? '#4DF9ED'
            : 'rgba(255,255,255,0.08)',
          scale: isActive ? 1.1 : 1,
        }}
        transition={{ duration: 0.3 }}
        className="w-[18px] h-[18px] rounded-full flex items-center justify-center shrink-0"
      >
        {isDone ? (
          <Check size={11} strokeWidth={3} className="text-[var(--color-bg)]" />
        ) : (
          <span className={`text-[9px] font-bold leading-none
            ${isActive ? 'text-[var(--color-bg)]' : 'text-[var(--color-muted)]'}`}>
            {step.id}
          </span>
        )}
      </motion.div>
      <span className={`ff-regular booking-text text-xs lg:text-sm transition-colors whitespace-nowrap
        ${isActive ? 'text-white' : isDone ? 'text-[var(--color-cyan)]' : 'text-[var(--color-muted)]'}`}>
        {step.label}
      </span>
    </button>
  )
}