'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, KeyRound, LockKeyhole, LockKeyholeOpen } from 'lucide-react'
import ReusableModal, { BodyPortal } from '@/components/layout/ReusableModal'
import { FieldError, errorBorder } from '@/components/ui/FieldError'
import type { RowAction } from '@/components/ui/RowActionMenu'
import type { AnyUser } from '@/app/types/admin/user-management.types'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { accountSecurityService, type IdentityVerification, type TemporaryPassword } from '@/lib/services/admin/account-security.service'
import { appToast } from '@/lib/toast'
import { extractApiError, getApiErrorMessage } from '@/lib/api-error'

/**
 * The IT Administrator's account security actions (2026-12-02), on every
 * account but their own:
 *
 * - Reset Password: a temporary password shown ONCE here, to hand over in
 *   person or by phone. The user must set their own at the next sign-in and is
 *   emailed that it happened (never the password). Microsoft 365 / Google
 *   Workspace admin reset pattern.
 * - Lock for Investigation: deactivated, signed out everywhere, records kept,
 *   reason recorded. Only Lift Investigation Lock reopens it. The investigation
 *   reads the logs; nobody signs in as the user.
 *
 * A page calls useAccountSecurity(onDone), adds actionsFor(user) to each row
 * menu and renders `dialogs` once.
 */

const SC   = "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif"
const FIELD =
  'w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white/85 outline-none ' +
  'placeholder:text-white/30 transition-colors focus:border-[#4df9ed]/50 disabled:opacity-50'

/** Accounts a temporary password can be issued to (the server checks the same). */
const RESETTABLE = new Set(['active', 'permanently_locked'])

function nameOf(u: AnyUser): string {
  return [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email
}

export function isInvestigationLocked(u: Pick<AnyUser, 'investigation_locked_at'>): boolean {
  return !!u.investigation_locked_at
}

/** Shown in the Status column in place of the status while the lock is on. */
export function InvestigationBadge() {
  return (
    <span className="t-badge min-w-[62px] 3xl:min-w-[70px] bg-[#8a38f5]/[0.12] text-[#8a38f5] border-[#8a38f5]">
      Under Investigation
    </span>
  )
}

function formatManila(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })
}

// ── Temporary password, shown once ─────────────────────────────────────────

function TemporaryPasswordModal({ result, name, onClose }: {
  result:  TemporaryPassword | null
  name:    string
  onClose: () => void
}) {
  const [copied,   setCopied]   = useState(false)
  const [askClose, setAskClose] = useState(false)
  const textRef = useRef<HTMLSpanElement>(null)

  // Shown once: closing loses it for good, so Done asks first (the AWS / GitHub
  // "you won't see this secret again" pattern).
  function done() {
    setAskClose(false)
    setCopied(false)
    onClose()
  }

  async function copy() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.password)
      setCopied(true)
    } catch {
      // Older iOS / no clipboard permission: select it so a long-press copies it.
      const el = textRef.current
      const sel = typeof window !== 'undefined' ? window.getSelection() : null
      if (el && sel) {
        const range = document.createRange()
        range.selectNodeContents(el)
        sel.removeAllRanges()
        sel.addRange(range)
      }
      appToast.error('Could not copy. The password is selected: copy it from there.')
    }
  }

  return (
    <>
    <ReusableModal
      open={!!result}
      title={`Temporary password for ${name}`}
      description={'Give this to them in person or by phone. It is shown only this once and is not saved anywhere you can open again.'}
      confirmLabel="Done"
      hideCancel
      disableBackdropClose
      onConfirm={() => setAskClose(true)}
    >
      {result && (
        <div className="mt-4 space-y-3">
          <div className="flex items-center gap-2 rounded-lg border border-[#4df9ed]/40 bg-black/30 px-3 py-3">
            <span
              ref={textRef}
              data-private
              className="min-w-0 flex-1 select-all break-all font-mono text-[clamp(18px,5vw,24px)] tracking-[0.12em] text-[#4df9ed]"
            >
              {result.password}
            </span>
            <button
              type="button"
              onClick={() => void copy()}
              aria-label={copied ? 'Copied' : 'Copy password'}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-md border border-white/15 px-3 text-sm text-white/85 transition-colors [@media(hover:hover)]:hover:bg-white/10"
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <ul className="m-0 list-disc space-y-1 pl-5 text-[13px] leading-relaxed text-white/70">
            <li>It works until {formatManila(result.expires_at)}. They must set their own password when they sign in with it.</li>
            <li>They were signed out on every device and emailed that their password was reset. The email does not contain the password.</li>
            <li>Never send it by email, text or chat, and never use it to sign in to their account yourself.</li>
          </ul>
        </div>
      )}
    </ReusableModal>
    <ReusableModal
      open={!!result && askClose}
      zClassName="z-[95]"
      title="Close the temporary password?"
      description={`It will not be shown again. If you have not given it to ${name} yet${copied ? '' : ' or copied it'}, go back. Once closed, the only way to get one is to reset their password again.`}
      confirmLabel="Yes, Close"
      cancelLabel="Go Back"
      onConfirm={done}
      onCancel={() => setAskClose(false)}
    />
    </>
  )
}

// ── Lock for investigation ─────────────────────────────────────────────────

function LockModal({ user, onClose, onDone }: {
  user:    AnyUser | null
  onClose: () => void
  onDone:  () => void
}) {
  const open = !!user
  const [reason,     setReason]     = useState('')
  const [tried,      setTried]      = useState(false)
  const [busy,       setBusy]       = useState(false)
  const [boxError,   setBoxError]   = useState<string | null>(null)
  const [askDiscard, setAskDiscard] = useState(false)

  useBodyScrollLock(open)

  const reasonError = tried && reason.trim().length < 10
    ? 'Give a reason of at least 10 characters. It goes on the audit record.'
    : undefined

  function reset() {
    setReason(''); setTried(false); setBoxError(null); setAskDiscard(false)
  }
  const close = useCallback(() => {
    if (busy) return
    if (reason.trim()) { setAskDiscard(true); return }
    reset(); onClose()
  }, [busy, reason, onClose])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !askDiscard) close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, askDiscard, close])

  async function submit() {
    if (!user) return
    setTried(true); setBoxError(null)
    if (reason.trim().length < 10) return
    setBusy(true)
    try {
      await accountSecurityService.lock(user.user_id, reason.trim())
      appToast.success(`${nameOf(user)} is locked for investigation.`)
      reset(); onClose(); onDone()
    } catch (err) {
      setBoxError(extractApiError(err).message || 'Could not lock the account. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!user) return null
  return (
    <>
      <BodyPortal>
        <div role="dialog" aria-modal="true" aria-labelledby="investigation-lock-title"
          onClick={close}
          className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.55)' }}>
          <div onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90dvh] w-full max-w-full flex-col overflow-hidden rounded-t-[18px] sm:max-w-[480px] sm:rounded-[20px]"
            style={{ backgroundColor: '#424242' }}>
            <div className="shrink-0 px-5 pt-4 sm:px-7 sm:pt-5">
              <h2 id="investigation-lock-title" className="m-0 break-words text-white"
                style={{ fontFamily: SC, fontWeight: 700, fontSize: 'clamp(15px, 3.5vw, 20px)', lineHeight: 1.25 }}>
                Lock {nameOf(user)} for investigation?
              </h2>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-3 pt-3 sm:px-7">
              <p className="m-0 break-words text-white/75" style={{ fontSize: 'clamp(12px, 2.8vw, 15px)', lineHeight: 1.55 }}>
                They are signed out everywhere at once and cannot sign in. Their records, messages and logs stay exactly
                as they are, so look into it from Audit Logs and System Logs. They are not emailed; if they try to sign
                in they see that the account is deactivated. Only you can lift the lock; Activate and Restore are
                refused until then.
              </p>

              <div className="space-y-1">
                <label htmlFor="investigation-reason" className="block text-[11px] font-bold uppercase tracking-wider text-white/50">
                  Reason <span className="text-red-400">*</span>
                </label>
                <textarea id="investigation-reason" rows={3} value={reason} disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  placeholder="e.g. Bookings were cancelled from this account that the client says they did not cancel."
                  aria-invalid={!!reasonError}
                  className={`${FIELD} resize-none ${errorBorder(reasonError)}`} />
                <FieldError>{reasonError}</FieldError>
              </div>

              {boxError && (
                <p role="alert" className="rounded-lg border border-[#f62626]/40 bg-[#f62626]/[0.07] px-3 py-2 text-[13px] text-[#f62626]">
                  {boxError}
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 px-5 pb-7 pt-2 sm:flex-row sm:justify-end sm:px-7 sm:pb-5 sm:pt-1">
              <button type="button" disabled={busy} onClick={close}
                className="flex h-[44px] w-full items-center justify-center rounded-[8px] border border-[#818181] text-white disabled:opacity-40 sm:h-[40px] sm:w-auto sm:px-5"
                style={{ fontFamily: SC, fontSize: 'clamp(13px, 2.5vw, 15px)' }}>
                Back
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}
                className="flex h-[44px] w-full items-center justify-center rounded-[8px] border border-[#f62626]/35 bg-[#f62626]/15 text-[#f62626] transition-colors disabled:opacity-40 sm:h-[40px] sm:w-auto sm:px-5 [@media(hover:hover)]:hover:bg-[#f62626]/25"
                style={{ fontFamily: SC, fontSize: 'clamp(13px, 2.5vw, 15px)' }}>
                {busy ? 'Locking…' : 'Lock Account'}
              </button>
            </div>
          </div>
        </div>
      </BodyPortal>
      <ReusableModal
        open={askDiscard}
        zClassName="z-[95]"
        title="Discard what you typed?"
        description="Nothing has been locked. If you close now, the reason is lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => { reset(); onClose() }}
        onCancel={() => setAskDiscard(false)}
      />
    </>
  )
}

// ── Identity check before a temporary password is handed over ──────────────

/**
 * How the IT Administrator confirmed it is really the person (help-desk
 * verification: call back the number on file, or see them with an ID). CISA and
 * the FBI warn of callers posing as staff to get a reset; the choice goes on the
 * audit record.
 */
function VerificationChoice({ user, value, onChange, error }: {
  user:     AnyUser
  value:    IdentityVerification | null
  onChange: (v: IdentityVerification) => void
  error?:   string
}) {
  const phone = user.phone?.trim() || null
  const options: { value: IdentityVerification; title: string; hint: string; disabled?: boolean }[] = [
    {
      value: 'callback',
      title: phone ? `I called them back on ${phone}` : 'Call them back on the number on file',
      hint:  phone
        ? 'The number already on their account. Never a number the caller gives you: if they called from another number, hang up and call this one.'
        : 'This account has no phone number, so confirm in person instead.',
      disabled: !phone,
    },
    {
      value: 'in_person',
      title: 'I saw them in person with an ID',
      hint:  'Their company ID or a government ID matching the name on the account.',
    },
  ]
  return (
    <fieldset className="mt-4 space-y-2">
      <legend className="mb-1 text-[11px] font-bold uppercase tracking-wider text-white/50">
        How did you confirm it is really them? <span className="text-red-400">*</span>
      </legend>
      {options.map((o) => (
        <label
          key={o.value}
          className={`flex items-start gap-3 rounded-lg border bg-black/20 px-3 py-3 ${o.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${value === o.value ? 'border-[#4df9ed]/60' : 'border-white/10'} ${errorBorder(error)}`}
        >
          <input
            type="radio"
            name="identity-verification"
            value={o.value}
            checked={value === o.value}
            disabled={o.disabled}
            onChange={() => onChange(o.value)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#4df9ed]"
          />
          <span className="text-[13px] leading-relaxed text-white/80">
            <span className="font-semibold text-white">{o.title}</span>
            <br />
            {o.hint}
          </span>
        </label>
      ))}
      <FieldError>{error}</FieldError>
    </fieldset>
  )
}

const VERIFY_ERROR = 'Say how you confirmed it is really them.'

/** The chosen identity check in words, repeated on the final confirmation. */
function verificationText(user: AnyUser, v: IdentityVerification): string {
  return v === 'callback'
    ? `You called them back on ${user.phone?.trim() || 'the number on file'}.`
    : 'You saw them in person with an ID.'
}

// ── The hook a page uses ───────────────────────────────────────────────────

export function useAccountSecurity(onDone: () => unknown): {
  /** Row menu items for this account (empty for an archived one without a lock). */
  actionsFor: (user: AnyUser) => RowAction[]
  dialogs:    ReactNode
} {
  const [lockUser, setLockUser] = useState<AnyUser | null>(null)
  const [shown,    setShown]    = useState<{ result: TemporaryPassword; name: string } | null>(null)

  // Reset Password and Lift Lock (with reset) share the identity check.
  const [resetUser,   setResetUser]   = useState<AnyUser | null>(null)
  const [liftUser,    setLiftUser]    = useState<AnyUser | null>(null)
  const [liftReset,   setLiftReset]   = useState(false)
  const [verified,    setVerified]    = useState<IdentityVerification | null>(null)
  const [verifyTried, setVerifyTried] = useState(false)
  const verifyError = verifyTried && !verified ? VERIFY_ERROR : undefined
  // Last check before the reset is sent: the current password stops working at once.
  const [confirmReset, setConfirmReset] = useState<
    { user: AnyUser; verification: IdentityVerification; from: 'reset' | 'lift' } | null
  >(null)

  const refresh = useCallback(() => { void onDone() }, [onDone])

  const askReset = useCallback((user: AnyUser) => {
    setVerified(null); setVerifyTried(false)
    setResetUser(user)
  }, [])

  const runReset = useCallback(async (user: AnyUser, verification: IdentityVerification) => {
    try {
      const result = await appToast.promise(
        accountSecurityService.resetPassword(user.user_id, verification),
        {
          loading: 'Resetting password…',
          success: 'Password reset.',
          error:   (e) => getApiErrorMessage(e, 'Could not reset the password.'),
        },
        { action: 'it-reset-password', entityId: user.user_id },
      )
      setShown({ result, name: nameOf(user) })
      refresh()
    } catch { /* handled by toast */ }
  }, [refresh])

  const askLift = useCallback((user: AnyUser) => {
    setLiftReset(false); setVerified(null); setVerifyTried(false)
    setLiftUser(user)
  }, [])

  const runLift = useCallback(async (user: AnyUser, resetPassword: boolean, verification: IdentityVerification | null) => {
    try {
      const res = await appToast.promise(
        accountSecurityService.lift(user.user_id, { resetPassword, verification }),
        {
          loading: 'Lifting the lock…',
          success: `Investigation lock lifted for ${nameOf(user)}.`,
          error:   (e) => getApiErrorMessage(e, 'Could not lift the lock.'),
        },
        { action: 'it-lift-lock', entityId: user.user_id },
      )
      if (res.temporary) setShown({ result: res.temporary, name: nameOf(user) })
      refresh()
    } catch { /* handled by toast */ }
  }, [refresh])

  const actionsFor = useCallback((user: AnyUser): RowAction[] => {
    if (isInvestigationLocked(user)) {
      return [{
        label: 'Lift Investigation Lock', icon: <LockKeyholeOpen size={15} />, tone: 'accent',
        section: 'Security', description: 'End the lock; the account goes back to how it was',
        onSelect: () => askLift(user),
      }]
    }
    if (user.status === 'archived') return []
    return [
      ...(RESETTABLE.has(user.status)
        ? [{
            label: 'Reset Password', icon: <KeyRound size={15} />, section: 'Security',
            description: 'Get a temporary password to give them',
            onSelect: () => askReset(user),
          } satisfies RowAction]
        : []),
      {
        label: 'Lock for Investigation', icon: <LockKeyhole size={15} />, tone: 'danger',
        section: 'Security', description: 'Sign them out and block sign-in; records kept',
        onSelect: () => setLockUser(user),
      },
    ]
  }, [askLift, askReset])

  const dialogs = (
    <>
      <ReusableModal
        open={!!resetUser}
        title={resetUser ? `Reset ${nameOf(resetUser)}'s password?` : ''}
        description="Their current password stops working and they are signed out on every device. You get a temporary password to give them. When they sign in with it we also email them a code, so the temporary password alone is not enough; then they set their own. They are emailed that it was reset, without the password."
        confirmLabel="Reset Password"
        cancelLabel="Cancel"
        onCancel={() => { if (!confirmReset) setResetUser(null) }}
        onConfirm={() => {
          setVerifyTried(true)
          const user = resetUser
          if (!user || !verified) return
          setConfirmReset({ user, verification: verified, from: 'reset' })
        }}
      >
        {resetUser && (
          <VerificationChoice user={resetUser} value={verified} onChange={setVerified} error={verifyError} />
        )}
      </ReusableModal>
      <ReusableModal
        open={!!liftUser}
        title={liftUser ? `Lift the investigation lock on ${nameOf(liftUser)}?` : ''}
        description={liftUser ? [
          liftUser.investigation_reason ? `Locked because: ${liftUser.investigation_reason}` : null,
          liftUser.status === 'archived'
            ? 'The account stays archived; it can be restored afterwards.'
            : 'The account goes back to how it was before the lock. The lock did not change their password, so their old password works again unless you reset it below.',
        ].filter(Boolean).join('\n\n') : undefined}
        confirmLabel="Lift Lock"
        cancelLabel="Cancel"
        onCancel={() => { if (!confirmReset) setLiftUser(null) }}
        onConfirm={() => {
          const user = liftUser
          if (!user) return
          if (liftReset) {
            setVerifyTried(true)
            if (!verified) return
            setConfirmReset({ user, verification: verified, from: 'lift' })
            return
          }
          setLiftUser(null)
          void runLift(user, liftReset, liftReset ? verified : null)
        }}
      >
        {liftUser && liftUser.status !== 'archived' && (
          <>
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-3">
              <input
                type="checkbox"
                checked={liftReset}
                onChange={(e) => { setLiftReset(e.target.checked); setVerifyTried(false) }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#4df9ed]"
              />
              <span className="text-[13px] leading-relaxed text-white/80">
                <span className="font-semibold text-white">Also reset their password</span>
                <br />
                Recommended if the password may have been stolen. The old password stops working before sign-in is
                turned back on, and you get a temporary password to give them.
              </span>
            </label>
            {liftReset && (
              <VerificationChoice user={liftUser} value={verified} onChange={setVerified} error={verifyError} />
            )}
          </>
        )}
      </ReusableModal>
      <ReusableModal
        open={!!confirmReset}
        zClassName="z-[95]"
        title={confirmReset ? `Reset ${nameOf(confirmReset.user)}'s password now?` : ''}
        description={confirmReset ? [
          verificationText(confirmReset.user, confirmReset.verification),
          confirmReset.from === 'lift'
            ? 'The lock is lifted and their current password stops working right away. This cannot be undone.'
            : 'Their current password stops working right away and they are signed out on every device. This cannot be undone.',
          'The temporary password is shown only once, on the next screen, so be ready to give it to them.',
        ].join('\n\n') : undefined}
        confirmLabel="Yes, Reset"
        cancelLabel="Go Back"
        onCancel={() => setConfirmReset(null)}
        onConfirm={() => {
          const c = confirmReset
          if (!c) return
          setConfirmReset(null)
          if (c.from === 'lift') {
            setLiftUser(null)
            void runLift(c.user, true, c.verification)
          } else {
            setResetUser(null)
            void runReset(c.user, c.verification)
          }
        }}
      />
      <LockModal user={lockUser} onClose={() => setLockUser(null)} onDone={refresh} />
      <TemporaryPasswordModal
        result={shown?.result ?? null}
        name={shown?.name ?? ''}
        onClose={() => setShown(null)}
      />
    </>
  )

  return { actionsFor, dialogs }
}
