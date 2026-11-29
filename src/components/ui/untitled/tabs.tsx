'use client'

import { useRef, type KeyboardEvent } from 'react'
import { ChevronDown } from '@untitledui/icons'
import { cn } from '@/lib/utils'
import Dropdown from '@/components/ui/Dropdown'

/**
 * Untitled UI's horizontal tab list, type "button-minimal", size "sm"
 * (components/application/tabs/tabs.tsx), without react-aria. Arrow keys move
 * between tabs as theirs do. Palette: bg-secondary_alt → #141414,
 * ring-secondary → #424242, bg-primary_alt → #262626, text-quaternary → #818181,
 * text-secondary → #e5e5e5.
 *
 * Below md it is a dropdown instead, as Untitled UI's tab demos pair the tab
 * list with a NativeSelect on phones: a native select, so iOS and Android show
 * their own picker.
 *
 * More than DROPDOWN_OVER tabs is a dropdown at every width (the user's rule,
 * 2026-10-27): a long row of filter buttons crowds the table's filter bar.
 *
 * Drawn as the table format's Figma (3234:1482, 3234:594): the switch is a
 * #181717 well with the picked item as a #2a2828 block inside it, the others
 * grey; the dropdown is a #2a2828 block with a chevron. Small caps, 44px tall
 * at 1920.
 *
 * One tab (or none) draws nothing: a switch with nothing to switch to is noise
 * (the Operations Manager's Archive holds only Documents, the Fleet Manager's
 * Document Management only Fleet). The page still shows that one view.
 */
const DROPDOWN_OVER = 3

export function TabsMinimal<K extends string>({ items, selectedKey, onSelectionChange, label, className }: {
  items: { id: K; label: string }[]
  selectedKey: K
  onSelectionChange: (key: K) => void
  label: string
  className?: string
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  const onKeyDown = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = (i + step + items.length) % items.length
    refs.current[next]?.focus()
    onSelectionChange(items[next].id)
  }

  if (items.length < 2) return null

  const alwaysDropdown = items.length > DROPDOWN_OVER

  return (
    <>
    <div className={cn('relative w-full', alwaysDropdown ? 'md:w-[210px] 3xl:w-[259px]' : 'md:hidden')}>
      <Dropdown
        value={selectedKey}
        onChange={(e) => onSelectionChange(e.target.value as K)}
        aria-label={label}
        // 16px: iOS Safari zooms into any smaller focused field.
        chevron={false}
        className="ff-sc h-[38px] 3xl:h-[44px] w-full cursor-pointer appearance-none rounded-[10px] border border-[#343434] bg-[#2a2828] pl-4 pr-10 text-[16px] md:text-[15px] 3xl:text-[18px] text-white outline-hidden [color-scheme:dark] focus:border-[#4df9ed]"
      >
        {items.map((t) => <option key={t.id} value={t.id} className="bg-[#1b1b1b] text-white">{t.label}</option>)}
      </Dropdown>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 size-5 -translate-y-1/2 text-white" />
    </div>
    {!alwaysDropdown && <div
      role="tablist"
      aria-label={label}
      // Never scrolls (three options at most): the picked block overlaps the
      // well's 1px border on purpose, and a scroll box turned that into a scrollbar.
      className={cn('flex h-[38px] 3xl:h-[44px] max-w-full max-md:hidden shrink-0 rounded-[10px] border border-[#343434] bg-[#181717]', className)}
    >
      {items.map((t, i) => {
        const selected = t.id === selectedKey
        return (
          <button
            key={t.id}
            ref={(el) => { refs.current[i] = el }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelectionChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'ff-sc z-10 -m-px flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-[10px] border px-2.5 text-[15px] 3xl:text-[18px] outline-[#4df9ed] transition duration-100 ease-linear focus-visible:outline-2 focus-visible:-outline-offset-2',
              selected
                ? 'border-[#343434] bg-[#2a2828] text-white'
                : 'border-transparent text-[#818181] [@media(hover:hover)]:hover:text-white',
            )}
          >
            {t.label}
          </button>
        )
      })}
    </div>}
    </>
  )
}
