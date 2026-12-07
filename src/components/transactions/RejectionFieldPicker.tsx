'use client'

import { Check } from 'lucide-react'
import {
  REJECTION_FIELDS, REJECTION_FIELD_HINTS, REJECTION_FIELD_LABELS, type RejectionField,
} from '@/lib/booking-rejection-fields'

/**
 * The tick boxes in the reject pop-up: which parts of the booking are wrong.
 * The client can change only these when resubmitting (user 2026-12-07). Plain
 * buttons with role="checkbox", so a tap works the same as a click.
 */
export default function RejectionFieldPicker({ value, onChange, disabled }: {
  value:     RejectionField[]
  onChange:  (next: RejectionField[]) => void
  disabled?: boolean
}) {
  const toggle = (f: RejectionField) => {
    const next = value.includes(f) ? value.filter((x) => x !== f) : [...value, f]
    onChange(REJECTION_FIELDS.filter((x) => next.includes(x)))
  }
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0 space-y-1.5">
      <legend className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-white/50">
        What needs correcting <span className="text-red-400">*</span>
      </legend>
      <p className="m-0 mb-1 text-xs text-white/55">
        The client can change only the parts you tick; everything else stays as it is.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {REJECTION_FIELDS.map((f) => {
          const on = value.includes(f)
          return (
            <button
              key={f}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={disabled}
              onClick={() => toggle(f)}
              className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer
                          disabled:opacity-50 disabled:cursor-not-allowed
                          ${on ? 'border-red-400/60 bg-red-500/10' : 'border-white/10 bg-black/20'}`}
            >
              <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border
                               ${on ? 'border-red-400 bg-red-400 text-black' : 'border-white/40'}`}>
                {on && <Check size={12} strokeWidth={3} />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm text-white">{REJECTION_FIELD_LABELS[f]}</span>
                <span className="block text-[11px] leading-snug text-white/50">{REJECTION_FIELD_HINTS[f]}</span>
              </span>
            </button>
          )
        })}
      </div>
      {value.length === 0 && <p className="m-0 text-[11px] text-white/45">Tick at least one to reject.</p>}
    </fieldset>
  )
}
