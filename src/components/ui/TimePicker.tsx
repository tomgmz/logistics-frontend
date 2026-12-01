'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Clock3 } from 'lucide-react'
import TimeColumnsPanel, { formatDisplayTime } from './TimeColumnsPanel'

/**
 * A time field with the client booking form's picker (TimeColumnsPanel), for
 * fields outside that form. Like DatePicker, the picker is portalled to <body>
 * with fixed position, so a scrolling side panel or modal never clips it, and it
 * flips above the field when there is no room below. Value is "HH:MM" or "".
 */

const POPUP_W = 240
const GAP = 6
const EDGE = 8

export default function TimePicker({
  value, onChange, disabled, placeholder = '--:-- --', className, 'aria-label': ariaLabel,
}: {
  value:     string
  onChange:  (value: string) => void
  disabled?: boolean
  placeholder?: string
  /** Classes of the closed box, so it matches the fields around it. */
  className?: string
  'aria-label'?: string
}) {
  const [openState, setOpen] = useState(false)
  const open = openState && !disabled
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)

  const close = useCallback((refocus = false) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }, [])

  const place = useCallback(() => {
    const t = triggerRef.current
    if (!t) return
    const r = t.getBoundingClientRect()
    const h = popupRef.current?.offsetHeight ?? 260
    const vw = window.innerWidth
    const vh = window.innerHeight
    const below = r.bottom + GAP
    const top = below + h > vh - EDGE && r.top - GAP - h >= EDGE ? r.top - GAP - h : below
    // Lined up with the field's right edge (it sits in the right column), kept on screen.
    const left = Math.max(EDGE, Math.min(r.right - POPUP_W, vw - POPUP_W - EDGE))
    setPos({ top, left })
  }, [])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node
      if (triggerRef.current?.contains(n) || popupRef.current?.contains(n)) return
      close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(true) } }
    const onMove = () => place()
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', onMove)
      window.removeEventListener('scroll', onMove, true)
    }
  }, [open, close, place])

  const box = className ??
    'h-9 w-full rounded-[10px] border border-[#818181] bg-[#2A2828] px-3 text-sm text-white outline-none'

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { if (open) close(); else { setPos(null); setOpen(true) } }}
        className={`${box} flex items-center gap-2 text-left cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${open ? 'border-[#4DF9ED66]!' : ''}`}
      >
        <span className={`flex-1 min-w-0 truncate ${value ? 'text-white' : 'text-[#818181]'}`}>
          {value ? formatDisplayTime(value) : placeholder}
        </span>
        <Clock3 aria-hidden size={12} strokeWidth={2} className="shrink-0 text-[#c4c4c4]" />
      </button>

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={(el) => { popupRef.current = el; if (el && !pos) place() }}
              role="dialog"
              aria-label={ariaLabel ?? 'Choose a time'}
              initial={{ opacity: 0, y: -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.97 }}
              transition={{ duration: 0.15 }}
              className="fixed z-[1000] rounded-xl shadow-2xl overflow-hidden"
              style={{
                width: POPUP_W,
                top: pos?.top ?? -9999,
                left: pos?.left ?? -9999,
                visibility: pos ? 'visible' : 'hidden',
                background: '#1E1C1C',
                border: '1px solid #818181',
              }}
            >
              <TimeColumnsPanel value={value} onChange={onChange} onDone={() => close(true)} />
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}
