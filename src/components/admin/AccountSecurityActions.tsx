'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, KeyRound } from 'lucide-react'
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
 * - Deactivate asks for a reason (it goes on the audit record). This is also
 *   how an account is put on hold while something is looked into: only the IT
 *   Administrator can activate or deactivate, so no separate lock is needed
 *   (Lock for Investigation was removed 2026-12-04). Nobody signs in as the
 *   user; the investigation reads the logs. "Email them" (ticked by default,
 *   2026-12-05) tells the person their account was deactivated, never the
 *   reason; untick it for an investigation so they are not warned.
 * - Activate can also reset the password, set before sign-in reopens, for an
 *   account whose password may be known to someone else.
 *
 * A page calls useAccountSecurity(onDone), adds actionsFor(user) to each row
 * menu, sends Activate / Deactivate through confirmStatus, and renders
 * `dialogs` once.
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

// ── Deactivate, with a reason ──────────────────────────────────────────────

/** What a status pop-up says; the page builds it (statusConfirmCopy). */
export interface StatusCopy {
  title:        string
  description:  string
  confirmLabel: string
}

interface DeactivateRequest {
  user:    AnyUser
  copy:    StatusCopy
  perform: (reason: string, notify: boolean) => Promise<unknown>
}

function DeactivateModal({ request, onClose, onDone }: {
  request: DeactivateRequest | null
  onClose: () => void
  onDone:  () => void
}) {
  const open = !!request
  const [reason,     setReason]     = useState('')
  const [notify,     setNotify]     = useState(true)
  const [tried,      setTried]      = useState(false)
  const [busy,       setBusy]       = useState(false)
  const [boxError,   setBoxError]   = useState<string | null>(null)
  const [askDiscard, setAskDiscard] = useState(false)

  useBodyScrollLock(open)

  const reasonError = tried && reason.trim().length < 10
    ? 'Give a reason of at least 10 characters. It goes on the audit record.'
    : undefined

  function reset() {
    setReason(''); setNotify(true); setTried(false); setBoxError(null); setAskDiscard(false)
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
    if (!request) return
    setTried(true); setBoxError(null)
    if (reason.trim().length < 10) return
    setBusy(true)
    try {
      await request.perform(reason.trim(), notify)
      appToast.success(notify
        ? `${nameOf(request.user)} is deactivated and was emailed.`
        : `${nameOf(request.user)} is deactivated.`)
      reset(); onClose(); onDone()
    } catch (err) {
      setBoxError(extractApiError(err).message || 'Could not deactivate the account. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!request) return null
  return (
    <>
      <BodyPortal>
        <div role="dialog" aria-modal="true" aria-labelledby="deactivate-title"
          onClick={close}
          className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.55)' }}>
          <div onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90dvh] w-full max-w-full flex-col overflow-hidden rounded-t-[18px] sm:max-w-[480px] sm:rounded-[20px]"
            style={{ backgroundColor: '#424242' }}>
            <div className="shrink-0 px-5 pt-4 sm:px-7 sm:pt-5">
              <h2 id="deactivate-title" className="m-0 break-words text-white"
                style={{ fontFamily: SC, fontWeight: 700, fontSize: 'clamp(15px, 3.5vw, 20px)', lineHeight: 1.25 }}>
                {request.copy.title}
              </h2>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-3 pt-3 sm:px-7">
              <p className="m-0 break-words text-white/75" style={{ fontSize: 'clamp(12px, 2.8vw, 15px)', lineHeight: 1.55 }}>
                {request.copy.description}
              </p>

              <div className="space-y-1">
                <label htmlFor="deactivate-reason" className="block text-[11px] font-bold uppercase tracking-wider text-white/50">
                  Reason <span className="text-red-400">*</span>
                </label>
                <textarea id="deactivate-reason" rows={3} value={reason} disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  placeholder="e.g. Resigned effective today. Or: bookings were cancelled from this account that the client says they did not cancel."
                  aria-invalid={!!reasonError}
                  className={`${FIELD} resize-none ${errorBorder(reasonError)}`} />
                <FieldError>{reasonError}</FieldError>
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-3">
                <input
                  type="checkbox"
                  checked={notify}
                  disabled={busy}
                  onChange={(e) => setNotify(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#4df9ed]"
                />
                <span className="text-[13px] leading-relaxed text-white/80">
                  <span className="font-semibold text-white">Email them that their account was deactivated</span>
                  <br />
                  The email does not include the reason. Untick this if the account is on hold while something is
                  looked into, so they are not warned; they then only see that the account is deactivated when they
                  try to sign in.
                </span>
              </label>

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
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={() => void submit()}
                className="flex h-[44px] w-full items-center justify-center rounded-[8px] border border-[#f62626]/35 bg-[#f62626]/15 text-[#f62626] transition-colors disabled:opacity-40 sm:h-[40px] sm:w-auto sm:px-5 [@media(hover:hover)]:hover:bg-[#f62626]/25"
                style={{ fontFamily: SC, fontSize: 'clamp(13px, 2.5vw, 15px)' }}>
                {busy ? 'Deactivating…' : request.copy.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      </BodyPortal>
      <ReusableModal
        open={askDiscard}
        zClassName="z-[95]"
        title="Discard what you typed?"
        description="Nothing has been deactivated. If you close now, the reason is lost."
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

interface ActivateRequest {
  user:    AnyUser
  copy:    StatusCopy
  perform: () => Promise<unknown>
}

export function useAccountSecurity(onDone: () => unknown): {
  /** Row menu items for this account (empty for an archived one). */
  actionsFor:    (user: AnyUser) => RowAction[]
  /**
   * Activate or Deactivate, through these pop-ups instead of the plain confirm:
   * Deactivate asks for a reason (perform gets it), Activate can reset the
   * password first.
   */
  confirmStatus: (
    user:    AnyUser,
    status:  'active' | 'deactivated',
    copy:    StatusCopy,
    perform: (reason?: string, notify?: boolean) => Promise<unknown>,
  ) => void
  dialogs:       ReactNode
} {
  const [deactivateReq, setDeactivateReq] = useState<DeactivateRequest | null>(null)
  const [activateReq,   setActivateReq]   = useState<ActivateRequest | null>(null)
  const [activateReset, setActivateReset] = useState(false)
  const [shown,         setShown]         = useState<{ result: TemporaryPassword; name: string } | null>(null)

  // Reset Password and Activate (with reset) share the identity check.
  const [resetUser,   setResetUser]   = useState<AnyUser | null>(null)
  const [verified,    setVerified]    = useState<IdentityVerification | null>(null)
  const [verifyTried, setVerifyTried] = useState(false)
  const verifyError = verifyTried && !verified ? VERIFY_ERROR : undefined
  // Last check before the reset is sent: the current password stops working at once.
  const [confirmReset, setConfirmReset] = useState<
    { user: AnyUser; verification: IdentityVerification; from: 'reset' | 'activate' } | null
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

  const runActivate = useCallback(async (req: ActivateRequest) => {
    try {
      await appToast.promise(
        req.perform(),
        {
          loading: 'Activating…',
          success: `${nameOf(req.user)} is active.`,
          error:   (e) => getApiErrorMessage(e, 'Could not activate the account.'),
        },
        { action: 'update-status', entityId: req.user.user_id },
      )
      refresh()
    } catch { /* handled by toast */ }
  }, [refresh])

  const runActivateWithReset = useCallback(async (user: AnyUser, verification: IdentityVerification) => {
    try {
      const res = await appToast.promise(
        accountSecurityService.activateWithReset(user.user_id, verification),
        {
          loading: 'Activating with a new password…',
          success: `${nameOf(user)} is active with a new password.`,
          error:   (e) => getApiErrorMessage(e, 'Could not activate the account.'),
        },
        { action: 'it-activate-reset', entityId: user.user_id },
      )
      setShown({ result: res.temporary, name: nameOf(user) })
      refresh()
    } catch { /* handled by toast */ }
  }, [refresh])

  const confirmStatus = useCallback((
    user:    AnyUser,
    status:  'active' | 'deactivated',
    copy:    StatusCopy,
    perform: (reason?: string, notify?: boolean) => Promise<unknown>,
  ) => {
    if (status === 'deactivated') {
      setDeactivateReq({ user, copy, perform: (reason, notify) => perform(reason, notify) })
      return
    }
    setActivateReset(false); setVerified(null); setVerifyTried(false)
    setActivateReq({ user, copy, perform: () => perform() })
  }, [])

  const actionsFor = useCallback((user: AnyUser): RowAction[] => {
    if (!RESETTABLE.has(user.status)) return []
    return [{
      label: 'Reset Password', icon: <KeyRound size={15} />, section: 'Security',
      description: 'Get a temporary password to give them',
      onSelect: () => askReset(user),
    }]
  }, [askReset])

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
        open={!!activateReq}
        title={activateReq?.copy.title ?? ''}
        description={activateReq?.copy.description}
        confirmLabel={activateReq?.copy.confirmLabel ?? 'Activate'}
        cancelLabel="Cancel"
        onCancel={() => { if (!confirmReset) setActivateReq(null) }}
        onConfirm={() => {
          const req = activateReq
          if (!req) return
          if (activateReset) {
            setVerifyTried(true)
            if (!verified) return
            setConfirmReset({ user: req.user, verification: verified, from: 'activate' })
            return
          }
          setActivateReq(null)
          void runActivate(req)
        }}
      >
        {activateReq && (
          <>
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-3">
              <input
                type="checkbox"
                checked={activateReset}
                onChange={(e) => { setActivateReset(e.target.checked); setVerifyTried(false) }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#4df9ed]"
              />
              <span className="text-[13px] leading-relaxed text-white/80">
                <span className="font-semibold text-white">Also reset their password</span>
                <br />
                Recommended if the account was deactivated because the password may be known to someone else. The old
                password stops working before sign-in is turned back on, and you get a temporary password to give them.
              </span>
            </label>
            {activateReset && (
              <VerificationChoice user={activateReq.user} value={verified} onChange={setVerified} error={verifyError} />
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
          confirmReset.from === 'activate'
            ? 'The account is activated with a new password; their old password never works again. This cannot be undone.'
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
          if (c.from === 'activate') {
            setActivateReq(null)
            void runActivateWithReset(c.user, c.verification)
          } else {
            setResetUser(null)
            void runReset(c.user, c.verification)
          }
        }}
      />
      <DeactivateModal request={deactivateReq} onClose={() => setDeactivateReq(null)} onDone={refresh} />
      <TemporaryPasswordModal
        result={shown?.result ?? null}
        name={shown?.name ?? ''}
        onClose={() => setShown(null)}
      />
    </>
  )

  return { actionsFor, confirmStatus, dialogs }
}
