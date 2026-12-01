'use client'

import { useCallback } from 'react'
import { Check } from 'lucide-react'

/**
 * The client booking form's time picker (Hour | Minute | AM/PM columns), shared
 * so every time field on the web looks and works the same (user 2026-12-01).
 * Hour and minute keep it open; AM/PM is the last column, so picking it
 * completes the time and calls onDone. Until AM/PM is chosen the hour leans to
 * office hours (7–11 → AM, 12 and 1–6 → PM). Minutes in 5-minute steps. The
 * value stays 24-hour "HH:MM".
 */

const CYAN = '#4DF9ED'

export const TIME_HOURS   = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
export const TIME_MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'))
const PERIODS = ['AM', 'PM'] as const
type Period = typeof PERIODS[number]

function to24(h12: number, period: Period) {
  return String((h12 % 12) + (period === 'PM' ? 12 : 0)).padStart(2, '0')
}

/** "7:05 AM" from "07:05"; "" for "". */
export function formatDisplayTime(s: string) {
  if (!s) return ''
  const [hStr, mStr] = s.split(':')
  const h = parseInt(hStr, 10)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12  = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${mStr} ${ampm}`
}

export default function TimeColumnsPanel({ value, onChange, onDone }: {
  value:    string
  onChange: (value: string) => void
  /** AM/PM picked: the time is complete. */
  onDone:   () => void
}) {
  const [selHour, selMinute] = value ? value.split(':') : ['', '']
  const sel24     = selHour ? Number(selHour) : null
  const selH12    = sel24 === null ? null : (sel24 % 12 === 0 ? 12 : sel24 % 12)
  const selPeriod: Period | null = sel24 === null ? null : (sel24 < 12 ? 'AM' : 'PM')

  // Bring the current pick into view once, when the panel mounts (it mounts on
  // every open). Reads the DOM, so it needs no props.
  const showPicked = useCallback((list: HTMLDivElement | null) => {
    list?.querySelector<HTMLElement>('[data-picked="true"]')?.scrollIntoView({ block: 'center' })
  }, [])

  const minuteOr00 = TIME_MINUTES.includes(selMinute) ? selMinute : '00'
  const pickHour   = (h: number) => {
    const period = selPeriod ?? (h >= 7 && h <= 11 ? 'AM' : 'PM')
    onChange(`${to24(h, period)}:${minuteOr00}`)
  }
  const pickMinute = (m: string) => onChange(`${selHour || '08'}:${m}`)
  const pickPeriod = (p: Period) => {
    onChange(`${to24(selH12 ?? 8, p)}:${minuteOr00}`)
    onDone()
  }

  const columnBtn = (selected: boolean) => ({
    background: selected ? `${CYAN}1A` : 'transparent',
    color:      selected ? CYAN : '#fff',
    fontWeight: selected ? 700 : 400,
  })
  const btnClass = 'flex items-center justify-between px-3 py-2 text-sm ff-sc transition-colors cursor-pointer text-left'
  const headClass = 'px-3 py-2 ff-sc text-[10px] text-white/40 uppercase tracking-widest'

  return (
    <>
      <div className="grid grid-cols-3 border-b border-white/[0.07]">
        <span className={headClass}>Hour</span>
        <span className={`${headClass} border-l border-white/[0.07]`}>Minute</span>
        <span className={`${headClass} border-l border-white/[0.07]`}>AM/PM</span>
      </div>
      <div className="grid grid-cols-3">
        <div ref={showPicked} className="overflow-y-auto flex flex-col" style={{ maxHeight: 220 }}>
          {TIME_HOURS.map((h) => {
            const selected = h === selH12
            return (
              <button key={h} type="button" data-picked={selected} onClick={() => pickHour(h)}
                className={btnClass} style={columnBtn(selected)}>
                <span>{h}</span>
                {selected && <Check size={11} style={{ color: CYAN }} />}
              </button>
            )
          })}
        </div>
        <div ref={showPicked} className="overflow-y-auto flex flex-col border-l border-white/[0.07]" style={{ maxHeight: 220 }}>
          {TIME_MINUTES.map((m) => {
            const selected = m === selMinute
            return (
              <button key={m} type="button" data-picked={selected} onClick={() => pickMinute(m)}
                className={btnClass} style={columnBtn(selected)}>
                <span>:{m}</span>
                {selected && <Check size={11} style={{ color: CYAN }} />}
              </button>
            )
          })}
        </div>
        <div className="flex flex-col border-l border-white/[0.07]">
          {PERIODS.map((p) => {
            const selected = p === selPeriod
            return (
              <button key={p} type="button" onClick={() => pickPeriod(p)}
                className={btnClass} style={columnBtn(selected)}>
                <span>{p}</span>
                {selected && <Check size={11} style={{ color: CYAN }} />}
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}
