'use client'

import { createPortal } from 'react-dom'
import { Lock, PauseCircle } from 'lucide-react'
import type { RecordLock } from '@/lib/hooks/useRecordLock'
import { Tip } from '@/components/ui/tooltip'

/**
 * The strip a locked record shows above its fields.
 *
 * `locked`: someone else is editing — say who, and that it unlocks by itself.
 * `paused`: this screen let go of the lock after inactivity — offer it back.
 * Nothing for any other state.
 */
export default function RecordLockBanner({
  lock,
  noun = 'record',
  className = '',
}: {
  lock:       RecordLock
  noun?:      string
  className?: string
}) {
  if (lock.status === 'locked') {
    return (
      <div
        role="status"
        className={`flex items-start gap-2.5 rounded-lg border border-amber-400/30 bg-amber-400/[0.08] px-3 py-2.5 text-xs text-amber-200 ${className}`}
      >
        <Lock size={15} className="mt-0.5 shrink-0" />
        <div>
          <p className="font-bold">
            {lock.holderName ?? 'Another user'} is updating this {noun}.
          </p>
          <p className="text-amber-200/70 mt-0.5">
            Editing is locked until they finish. This view refreshes and unlocks by itself.
          </p>
        </div>
      </div>
    )
  }

  if (lock.status === 'paused') {
    // Drawn in a portal on top of everything (modals go up to z-[100]; the
    // signing-out overlay at z-[200] stays above). Inline, it sat behind an
    // open modal's backdrop and the frozen modal had no way out. Any click or
    // key press also resumes by itself (useRecordLock).
    if (typeof document === 'undefined') return null
    const stop = (e: React.SyntheticEvent) => e.stopPropagation()
    return createPortal(
      <div
        role="alertdialog"
        aria-live="assertive"
        aria-label="Editing paused"
        // Portal events still bubble through the React tree: keep a click here
        // from reaching a modal backdrop's close handler.
        // That also hides this press from the hook's window listener, so resume
        // here directly ("Click anywhere" includes the bar itself).
        onClick={stop}
        onMouseDown={stop}
        onPointerDown={(e) => { e.stopPropagation(); lock.resume() }}
        style={{ pointerEvents: 'auto', WebkitBackdropFilter: 'blur(8px)', backdropFilter: 'blur(8px)' }}
        className="fixed z-[150] inset-x-4 top-[max(1rem,env(safe-area-inset-top))] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[min(560px,calc(100vw-2rem))] flex flex-col sm:flex-row sm:items-center gap-2.5 rounded-lg border border-[var(--color-cyan)]/30 bg-[#0b1220]/95 px-3 py-2.5 text-xs text-white/80 shadow-2xl"
      >
        <div className="flex items-start gap-2.5 flex-1 min-w-0">
          <PauseCircle size={15} className="mt-0.5 shrink-0 text-[var(--color-cyan)]" />
          <p>
            Editing paused after inactivity so others can work on this {noun}.{' '}
            <span className="text-white/60">Click anywhere to continue.</span>
          </p>
        </div>
        <button
          type="button"
          onClick={lock.resume}
          className="shrink-0 self-end sm:self-auto rounded-md border border-[var(--color-cyan)]/40 px-2.5 py-1 font-bold text-[var(--color-cyan)] [@media(hover:hover)]:hover:bg-[var(--color-cyan)]/10"
        >
          Resume editing
        </button>
      </div>,
      document.body,
    )
  }

  return null
}

/**
 * Small lock pill for list rows — icon only. Who holds it is shown by the
 * banner once the record is opened; the name stays in the tooltip and for
 * screen readers.
 */
export function RecordLockBadge({ holder }: { holder: string | undefined }) {
  if (!holder) return null
  return (
    <Tip label={`${holder} is updating this`}><span
      role="img"
      aria-label={`${holder} is updating this`}
      className="inline-flex items-center justify-center rounded-md border border-amber-400/30 bg-amber-400/[0.08] p-1 text-amber-200 shrink-0"
    >
      <Lock size={12} className="shrink-0" />
    </span></Tip>
  )
}
