'use client'

import { useEffect, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import ReusableModal, { BodyPortal } from '@/components/layout/ReusableModal'
import { FieldError, errorBorder } from '@/components/ui/FieldError'
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock'
import { itAdminService } from '@/lib/services/admin/user-management.service'
import { extractApiError } from '@/lib/api-error'

/**
 * The General Manager deactivates the IT Administrator at once (2026-12-01): for a
 * dismissal or a suspected compromised account, where the emergency takeover's
 * waiting period would leave them in. A reason (audit record + their email)
 * and the General Manager's own password, so a stolen session alone can't do it
 * (Google / Microsoft / GitHub ask for the password again before a sensitive
 * admin action).
 */

const SC = "var(--font-alegreya-sc), 'Alegreya Sans SC', sans-serif"
const FIELD =
  'w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-white/85 outline-none ' +
  'placeholder:text-white/30 transition-colors focus:border-red-400/50 disabled:opacity-50'

function codeOf(err: unknown): string | undefined {
  const data = (err as { response?: { data?: { code?: unknown } } })?.response?.data
  return typeof data?.code === 'string' ? data.code : undefined
}

export default function RevokeItAdminModal({
  open, itAdminName, onClose, onDone,
}: {
  open:        boolean
  itAdminName: string
  onClose:     () => void
  onDone:      () => void
}) {
  const [reason,   setReason]   = useState('')
  const [password, setPassword] = useState('')
  const [show,     setShow]     = useState(false)
  const [tried,    setTried]    = useState(false)
  const [busy,     setBusy]     = useState(false)
  const [pwError,  setPwError]  = useState<string | null>(null)
  const [boxError, setBoxError] = useState<string | null>(null)
  const [askDiscard, setAskDiscard] = useState(false)

  useBodyScrollLock(open)

  const reasonError = tried && reason.trim().length < 10
    ? 'Give a reason of at least 10 characters. It goes on the audit record and in their email.'
    : undefined
  const passwordError = pwError ?? (tried && !password ? 'Enter your password.' : undefined)

  function reset() {
    setReason(''); setPassword(''); setShow(false); setTried(false)
    setPwError(null); setBoxError(null); setAskDiscard(false)
  }
  function close() {
    if (busy) return
    if (reason.trim() || password) { setAskDiscard(true); return }
    reset(); onClose()
  }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !askDiscard) close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  async function submit() {
    setTried(true); setPwError(null); setBoxError(null)
    if (reason.trim().length < 10 || !password) return
    setBusy(true)
    try {
      await itAdminService.revokeNow(reason.trim(), password)
      reset(); onDone(); onClose()
    } catch (err) {
      // The password is wiped either way: never left sitting in the form.
      setPassword('')
      if (codeOf(err) === 'WRONG_PASSWORD') setPwError('That password is not correct.')
      else setBoxError(extractApiError(err).message || 'Could not deactivate the IT Administrator. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null
  return (
    <>
      <BodyPortal>
        <div role="dialog" aria-modal="true" aria-labelledby="revoke-it-title"
          onClick={close}
          className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.55)' }}>
          <div onClick={(e) => e.stopPropagation()}
            className="relative flex max-h-[90dvh] w-full max-w-full flex-col overflow-hidden rounded-t-[18px] sm:max-w-[480px] sm:rounded-[20px]"
            style={{ backgroundColor: '#424242' }}>
            <div className="shrink-0 px-5 pt-4 sm:px-7 sm:pt-5">
              <h2 id="revoke-it-title" className="m-0 break-words text-white"
                style={{ fontFamily: SC, fontWeight: 700, fontSize: 'clamp(15px, 3.5vw, 20px)', lineHeight: 1.25 }}>
                Deactivate {itAdminName} now?
              </h2>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pb-3 pt-3 sm:px-7">
              <p className="m-0 break-words text-white/75" style={{ fontFamily: SC, fontSize: 'clamp(12px, 2.8vw, 15px)', lineHeight: 1.55 }}>
                For a dismissal or a suspected stolen account. They are signed out everywhere at once, can no longer
                sign in. You get the IT Administrator pages until the new IT
                Administrator sets their password. They are emailed, and every Company Administrator is told. You can
                activate them until a new IT Administrator confirms.
              </p>

              <div className="space-y-1">
                <label htmlFor="revoke-reason" className="block text-[11px] font-bold uppercase tracking-wider text-white/50">
                  Reason <span className="text-red-400">*</span>
                </label>
                <textarea id="revoke-reason" rows={3} value={reason} disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Employment ended today; account access must stop now."
                  aria-invalid={!!reasonError}
                  className={`${FIELD} resize-none ${errorBorder(reasonError)}`} />
                <FieldError>{reasonError}</FieldError>
              </div>

              <div className="space-y-1">
                <label htmlFor="revoke-password" className="block text-[11px] font-bold uppercase tracking-wider text-white/50">
                  Your password <span className="text-red-400">*</span>
                </label>
                <div className="relative">
                  <input id="revoke-password" type={show ? 'text' : 'password'} value={password} disabled={busy}
                    autoComplete="current-password"
                    onChange={(e) => { setPassword(e.target.value); setPwError(null) }}
                    onKeyDown={(e) => { if (e.key === 'Enter') void submit() }}
                    aria-invalid={!!passwordError}
                    className={`${FIELD} pr-10 ${errorBorder(passwordError)}`} />
                  <button type="button" onClick={() => setShow((v) => !v)}
                    aria-label={show ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-white/50">
                    {show ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <FieldError>{passwordError}</FieldError>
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
                {busy ? 'Deactivating…' : 'Deactivate'}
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
