'use client'

import { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { RotateCcw, ShieldAlert, X } from 'lucide-react'
import PasswordConfirmModal from '@/components/admin/PasswordConfirmModal'
import { itAdminService, type SuccessorCheck } from '@/lib/services/admin/user-management.service'
import { useFormGuard } from '@/lib/hooks/useFormGuard'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { validateForm } from '@/lib/validation/user-management.validation'
import { appToast } from '@/lib/toast'
import PhoneInputRow, { attachCountryCode, toLocalDigits } from '@/components/ui/PhoneInputRow'
import { blockPaste, confirmEmailError } from '@/lib/validation/fields'

/**
 * The IT Admin's handover form, two modes (2026-10-25):
 *
 *   start — begin the 30-day render. The replacement's details are optional:
 *           "I already have my replacement" adds them in the same step.
 *   add   — add the replacement later, once one is found.
 *
 * The replacement gets an emailed temporary password; the handover ends when
 * they sign in and set their own. Until then the person filling this in stays
 * the IT Administrator, even past 30 days; after it they keep their access
 * until the render date (2026-12-06), or Finish Handover to leave sooner.
 *
 * Every submit goes through a confirm pop-up that asks for the person's own
 * password (2026-12-03); starting also asks for a reason for the audit record.
 */

interface FormState {
  first_name:  string
  last_name:   string
  middle_name: string
  suffix:      string
  email:       string
  /** Typed a second time; never sent. */
  confirm_email: string
  phone:       string
}

const EMPTY: FormState = {
  first_name: '', last_name: '', middle_name: '', suffix: '', email: '', confirm_email: '', phone: '',
}

const inputBase =
  'w-full rounded-[10px] border border-[#424242] bg-[#2a2a2a99] px-3 py-2 text-[13px] text-white placeholder-[#555] outline-none transition-colors duration-150 focus:border-[#4df9ed] hover:border-[#4df9ed50]'

function Field({
  label, required, error, hint, children,
}: {
  label: string; required?: boolean; error?: string; hint?: string; children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-[10px] font-bold tracking-[0.12em] uppercase text-[#818181]">
        {label}
        {hint && <span className="ml-1 normal-case font-normal text-[#555]">({hint})</span>}
        {required && <span className="ml-0.5 text-[#4df9ed]">*</span>}
      </label>
      {children}
      {error && <p className="text-[11px] leading-tight text-red-400">{error}</p>}
    </div>
  )
}

export default function ItAdminTransitionModal({
  open,
  mode,
  renderDays = 30,
  onClose,
  onDone,
  forGm = false,
}: {
  open:        boolean
  /** 'seat': the General Manager adds an IT Administrator when there is none at all (2026-11-27). */
  mode:        'start' | 'add' | 'seat'
  /** The render target in days, from the API. */
  renderDays?: number
  onClose:     () => void
  onDone:      () => void | Promise<void>
  /** The General Manager adding the new IT Administrator (2026-11-27): their wording. */
  forGm?:      boolean
}) {
  const [form,       setForm]       = useState<FormState>(EMPTY)
  const [errors,     setErrors]     = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState(false)
  // Start mode only: the replacement is already known, so add them now.
  const [withSuccessor, setWithSuccessor] = useState(false)
  // Continue checks the email and mobile on the server first (2026-12-06), so a
  // taken one shows under its field before the password step, not after it.
  const [checking, setChecking] = useState(false)
  // The email is an archived IT Administrator's: offered, then chosen, to bring
  // that same account back instead of a new one.
  const [archived, setArchived] = useState<SuccessorCheck['archived']>(null)
  const [reuse,    setReuse]    = useState(false)
  const needsSuccessor = mode !== 'start' || withSuccessor
  // Closing with anything typed asks first (user 2026-11-27); the steps below
  // already ask before they save.
  const guard = useFormGuard(open && (withSuccessor || Object.values(form).some((v) => !!String(v).trim())))
  const requestClose = () => guard.requestClose(onClose)

  useBodyScrollLock(open || confirming)

  // Closing clears the form (state adjusted during render when `open` changes,
  // React's pattern for resetting state on a prop change).
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (!open) { setForm(EMPTY); setErrors({}); setConfirming(false); setWithSuccessor(false); setArchived(null); setReuse(false) }
  }

  const set = (key: keyof FormState, value: string) => {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: '' }))
    // A different email is a different person: the bring-back offer no longer applies.
    if (key === 'email') { setArchived(null); setReuse(false) }
  }

  /** Bring the archived IT Administrator back: their details on record fill the empty fields. */
  const bringBack = () => {
    if (!archived) return
    setForm((f) => ({
      ...f,
      first_name:  f.first_name  || archived.first_name  || '',
      last_name:   f.last_name   || archived.last_name   || '',
      middle_name: f.middle_name || archived.middle_name || '',
      suffix:      f.suffix      || archived.suffix      || '',
      phone:       f.phone       || (archived.phone ? toLocalDigits(archived.phone) : ''),
    }))
    setReuse(true)
    setErrors((e) => ({ ...e, email: '', first_name: '', last_name: '', phone: '' }))
  }

  // Blank optionals are omitted rather than sent as null: the API's schema treats
  // an absent field and an empty one the same way, and `undefined` is what the
  // create payload type already expects.
  const payload = () => ({
    first_name:  form.first_name.trim(),
    last_name:   form.last_name.trim(),
    middle_name: form.middle_name.trim() || undefined,
    suffix:      form.suffix.trim() || undefined,
    email:       form.email.trim().toLowerCase(),
    phone:       form.phone ? attachCountryCode(form.phone) : '',
    ...(reuse && { reuse_archived: true }),
  })

  /**
   * Validate the replacement's details (when given), check on the server that
   * the email and mobile are free, then ask for confirmation.
   */
  const handleReview = async () => {
    if (needsSuccessor) {
      // Same schema as any IT Admin account.
      const found = validateForm('it-admins', false, payload())
      const confirmError = confirmEmailError(form.email, form.confirm_email)
      if (confirmError) found.confirm_email = confirmError
      setErrors(found)
      if (Object.keys(found).length > 0) return

      setChecking(true)
      let check: SuccessorCheck
      try {
        check = await itAdminService.checkSuccessor({ email: payload().email, phone: payload().phone || undefined })
      } catch {
        appToast.error('Could not check the email and mobile number. Check your connection and try again.')
        return
      } finally {
        setChecking(false)
      }
      const taken: Record<string, string> = {}
      if (check.email === 'taken') taken.email = check.email_message ?? 'This email is already used by another account.'
      if (check.email === 'archived_it_admin' && !reuse) {
        setArchived(check.archived)
        taken.email = check.email_message ?? 'This email belongs to an archived IT Administrator account.'
      }
      if (check.phone === 'taken') taken.phone = check.phone_message ?? 'This mobile number is already used by another account.'
      if (Object.keys(taken).length > 0) { setErrors(taken); return }
    }
    setConfirming(true)
  }

  /** Runs inside the password pop-up: a refusal (wrong password, a rule) shows there. */
  const submit = async (password: string, reason: string) => {
    await (mode === 'start'
      ? itAdminService.startHandover({ reason, successor: needsSuccessor ? payload() : null }, password)
      : mode === 'seat' ? itAdminService.addToEmptySeat(payload(), password)
      : itAdminService.addSuccessor(payload(), password))
  }

  const done = async () => {
    appToast.success(mode === 'start' ? 'Handover started. Your render time has begun.' : forGm ? 'New IT Administrator added.' : 'Replacement added.')
    if (needsSuccessor) {
      // Said separately: the replacement must act on this, and it is what ends the handover.
      appToast.info(
        `${payload().email} was emailed a temporary password. The handover ends when they sign in and set their own.`,
      )
    }
    setConfirming(false)
    await onDone()
    onClose()
  }

  const successorName = `${form.first_name.trim()} ${form.last_name.trim()}`.trim()

  return (
    <>
      <AnimatePresence>
        {open && !confirming && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4"
            onClick={requestClose}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#2a2a2a] bg-[#1b1b1b]"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-4 border-b border-[#2a2a2a] px-6 py-4">
                <div>
                  <h2 className="text-lg font-bold text-white">
                    {mode === 'start' ? 'Start the Handover' : forGm ? 'Add the New IT Administrator' : 'Add Your Replacement'}
                  </h2>
                  <p className="mt-0.5 text-[13px] text-[#818181]">
                    {mode === 'start'
                      ? 'Begin your render time. Add your replacement now or once you have one.'
                      : forGm ? 'Create the account of the person taking over the IT Administrator role.' : 'Create the account of the person taking over from you.'}
                  </p>
                </div>
                <button
                  onClick={requestClose}
                  className="rounded-lg p-1.5 text-[#818181] transition hover:bg-[#2a2a2a] hover:text-white"
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Body */}
              <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
                <div className="flex gap-3 rounded-xl border border-yellow-500/25 bg-yellow-500/[0.07] px-4 py-3">
                  <ShieldAlert size={16} className="mt-0.5 shrink-0 text-yellow-400" />
                  <div className="text-[13px] leading-relaxed text-yellow-200/80">
                    {mode === 'seat' ? (
                      <>
                        There is no IT Administrator right now. The new one is emailed a temporary password (valid 7
                        days) and has the IT Administrator pages once they sign in and set their own.
                      </>
                    ) : forGm ? (
                      <>
                        The new IT Administrator is emailed a temporary password. The handover ends when they sign in
                        and set their own; then the IT Administrator pages go to them. The outgoing IT Administrator
                        keeps access until their render date, unless their account was already closed or deactivated.
                      </>
                    ) : (
                      <>
                        Your <span className="font-semibold">{renderDays}-day render time</span> starts
                        {mode === 'start' ? ' now' : ' (already running)'}. You stay the IT Administrator until your
                        replacement signs in and sets their own password; after that you keep your access until the
                        end of your render time to help them settle in, and your account closes then. While you are
                        away the General Manager can handle the handover, and if nobody
                        has set their password by day {renderDays}, the General Manager takes over and your account
                        is archived then.
                      </>
                    )}
                  </div>
                </div>

                {mode === 'start' && (
                  <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-white">
                    <input type="checkbox" checked={withSuccessor} onChange={(e) => setWithSuccessor(e.target.checked)}
                      className="h-4 w-4 accent-[#4df9ed]" />
                    I already have my replacement
                  </label>
                )}

                {needsSuccessor && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="First Name" required error={errors.first_name}>
                    <input className={inputBase} value={form.first_name}
                      onChange={(e) => set('first_name', e.target.value)} placeholder="Juan" />
                  </Field>
                  <Field label="Last Name" required error={errors.last_name}>
                    <input className={inputBase} value={form.last_name}
                      onChange={(e) => set('last_name', e.target.value)} placeholder="Dela Cruz" />
                  </Field>
                  <Field label="Middle Name" error={errors.middle_name}>
                    <input className={inputBase} value={form.middle_name}
                      onChange={(e) => set('middle_name', e.target.value)} placeholder="Optional" />
                  </Field>
                  <Field label="Suffix" error={errors.suffix}>
                    <input className={inputBase} value={form.suffix}
                      onChange={(e) => set('suffix', e.target.value)} placeholder="Optional" />
                  </Field>
                  <Field label="Email" required error={errors.email}
                    hint="the temporary password goes here">
                    <input className={inputBase} type="email" value={form.email}
                      onChange={(e) => set('email', e.target.value)} placeholder="name@company.com" />
                    {archived && !reuse && (
                      <button type="button" onClick={bringBack}
                        className="mt-1 flex w-fit items-center gap-1.5 rounded-lg border border-[#4df9ed] px-3 py-1.5 text-[12px] font-medium text-[#4df9ed] transition-colors [@media(hover:hover)]:hover:bg-[#4df9ed]/10">
                        <RotateCcw size={13} /> Bring Back This Account
                      </button>
                    )}
                    {reuse && (
                      <p className="text-[11px] leading-tight text-[#4df9ed]">
                        The archived account comes back with a new temporary password; their history stays with it.
                      </p>
                    )}
                  </Field>
                  <Field label="Confirm Email" required error={errors.confirm_email}>
                    <input className={inputBase} type="email" value={form.confirm_email} autoComplete="off"
                      onChange={(e) => set('confirm_email', e.target.value)} onPaste={blockPaste} onDrop={blockPaste}
                      placeholder="Type the email again" />
                  </Field>
                  <Field label="Mobile" required error={errors.phone}>
                    <PhoneInputRow value={form.phone} onChange={(digits) => set('phone', digits)}
                      error={errors.phone} />
                  </Field>
                </div>
                )}

              </div>

              {/* Footer */}
              <div className="flex shrink-0 items-center justify-end gap-3 border-t border-[#2a2a2a] px-6 py-4">
                <button
                  onClick={requestClose}
                  className="rounded-xl border border-[#424242] px-4 py-2 text-sm text-[#818181] transition hover:bg-[#2a2a2a] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  onClick={() => void handleReview()}
                  disabled={checking}
                  className="flex items-center gap-2 rounded-xl bg-[#4df9ed] px-5 py-2 text-sm font-semibold text-[#0a0a0a] transition hover:bg-[#7bfbf5] active:scale-95 disabled:opacity-40"
                >
                  {checking ? 'Checking…' : 'Continue'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Confirm with your own password first. Starting also asks for a reason for the record. */}
      <PasswordConfirmModal
        open={confirming}
        title={mode === 'start' ? 'Start the handover?'
          : forGm ? `Add ${successorName || 'this person'} as the new IT Administrator?`
          : `Add ${successorName || 'this person'} as your replacement?`}
        description={mode === 'start'
          ? `Your ${renderDays}-day render time starts now. ` +
            (needsSuccessor
              ? `${successorName} (${form.email.trim().toLowerCase()}) is emailed a temporary password; once they sign in and set their own, they take over and you keep your access until your render time ends.`
              : 'Add your replacement when you have one; you stay the IT Administrator until they sign in and set their password.')
          : forGm
            ? `${form.email.trim().toLowerCase()} is emailed a temporary password. When they sign in and set their own, the handover ends.`
            : `${form.email.trim().toLowerCase()} is emailed a temporary password. When they sign in and set their own, they take over; you keep your access until your render time ends.`}
        reason={mode === 'start' ? {
          label:       'Reason for the handover',
          placeholder: 'e.g. Resignation effective 30 November.',
          tooShort:    'Give a reason of at least 10 characters. It goes on the audit record.',
        } : undefined}
        confirmLabel={mode === 'start' ? 'Start Handover' : forGm ? 'Add IT Administrator' : 'Add Replacement'}
        busyLabel={mode === 'start' ? 'Starting…' : 'Adding…'}
        run={submit}
        onClose={() => setConfirming(false)}
        onDone={() => void done()}
      />
      {guard.modal}
    </>
  )
}
