'use client'

/**
 * Building blocks of the booking side panel (Figma "booking detail frame"):
 * dark rounded cards, grey small-caps labels and outlined status tags. The
 * panel itself, and everything that acts on the booking, stays in
 * BookingManagementView.
 */

import { useCallback, useEffect, useState, type ReactNode, type RefObject } from 'react'
import {
  Info,
  MapPin,
  Building2,
  Calendar,
  Clock,
  Truck,
  User,
  Weight,
  SquareDashed,
  Ruler,
  FileText,
  Eye,
  ChevronDown,
  LockOpen,
} from 'lucide-react'
import { motion, useReducedMotion } from 'framer-motion'
import Image from 'next/image'

import { PALETTE } from '@/lib/palette'
import { ToggleBox } from '@/components/ui/accordion'
import { FileViewButton } from '@/components/ui/FileViewer'
import { writeAccess } from '@/components/layout/ModuleAccess'
import { Tip, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** Panel surfaces and greys from the design. Not badge colours, so not in the palette. */
export const PANEL_BG    = '#2a2828'
export const CARD_BG     = '#1b1b1b'
export const CARD_BORDER = '#424242'
export const MUTED       = '#818181'

export const CARD_CLASS = 'rounded-[15px] border border-[#424242] bg-[#1b1b1b]'

// ── Tag ──────────────────────────────────────────────────────────────────────

/** Outlined status tag. `color` is a 6-digit hex; null draws the grey "not this one" tag. */
export function Tag({
  color, children, size = 'sm', title,
}: { color: string | null; children: ReactNode; size?: 'sm' | 'md'; title?: string }) {
  const c = color ?? MUTED
  return (
    <Tip label={title}><span
      className={`inline-flex items-center justify-center rounded-[5px] border px-1 whitespace-nowrap leading-none ${
        size === 'md' ? 'text-base py-1' : 'text-sm py-0.5'
      }`}
      style={{ color: c, borderColor: c, background: `${c}${color ? '26' : '1a'}` }}
    >
      {children}
    </span></Tip>
  )
}

// ── Section heading ──────────────────────────────────────────────────────────

export function SectionHeading({
  icon, children, right, tone = 'muted',
}: {
  icon: ReactNode
  children: ReactNode
  right?: ReactNode
  /** 'bright' = white heading and icon (Booking Management, Figma 2026-11-14). */
  tone?: 'muted' | 'bright'
}) {
  const color = tone === 'bright' ? 'text-white' : 'text-[#818181]'
  return (
    <div className="flex items-center gap-1.5 mb-2.5">
      <span className={`shrink-0 flex items-center ${color}`}>{icon}</span>
      <h3 className={`text-sm font-bold uppercase min-w-0 ${color}`}>{children}</h3>
      {right && <div className="ml-auto shrink-0">{right}</div>}
    </div>
  )
}

/** One of the three icons the design draws that Lucide has no match for. */
/** driver / vehicle / lock: the Figma assignment card's own icons (node 3489-4839). */
export function AssetIcon({ name, size = 18 }: {
  name: 'steering-wheel' | 'cargo-summary' | 'delivery-stops' | 'driver' | 'vehicle' | 'lock'
  size?: number
}) {
  // unoptimized: a local SVG is served as it is (the optimizer doesn't take SVGs).
  return <Image src={`/icons/booking-detail/${name}.svg`} alt="" width={size} height={size} unoptimized className="shrink-0" />
}

// ── Booking info card ────────────────────────────────────────────────────────

function InfoRow({ icon, children, strong = false }: { icon: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start gap-[7px]">
      <span className="shrink-0 mt-px flex">{icon}</span>
      <span className={`text-sm font-bold leading-[18px] min-w-0 break-words ${strong ? 'text-white' : 'text-[#818181]'}`}>
        {children}
      </span>
    </div>
  )
}

export function BookingInfoCard({
  reference, extras, origin, company, date, time, vehicleType, driverLine, accentReference = false,
}: {
  reference:   string
  /** Booking number in cyan (Booking Management design). */
  accentReference?: boolean
  /** Submitted time, after-hours and problem badges — under the reference. */
  extras?:     ReactNode
  origin:      string
  company:     string | null | undefined
  date:        string | null | undefined
  time:        string | null | undefined
  vehicleType: string | null | undefined
  /** Shown where no assignment card carries the crew. */
  driverLine?: string | null
}) {
  const iconProps = { size: 18, strokeWidth: 2, className: 'text-[#818181]' }
  return (
    <div className={`${CARD_CLASS} px-3.5 pt-2.5 pb-3.5 space-y-2`}>
      <p className="text-sm font-bold break-all" style={{ color: accentReference ? PALETTE.cyan : MUTED }}>{reference}</p>
      {extras}
      <InfoRow icon={<MapPin size={18} strokeWidth={2} style={{ color: PALETTE.cyan }} />} strong>
        {origin || '—'}
      </InfoRow>
      <InfoRow icon={<Building2 {...iconProps} />}>{company || '—'}</InfoRow>
      <InfoRow icon={<Calendar {...iconProps} />}>{date || '—'}</InfoRow>
      <InfoRow icon={<Clock {...iconProps} />}>{time || '—'}</InfoRow>
      <InfoRow icon={<Truck {...iconProps} />}>{vehicleType || 'Vehicle not assigned yet'}</InfoRow>
      {driverLine && (
        <InfoRow icon={<User {...iconProps} />}>Driver: {driverLine}</InfoRow>
      )}
    </div>
  )
}

// ── Cargo item card ──────────────────────────────────────────────────────────

export function CargoLine({ label, value, accent = false }: { label: ReactNode; value: string | null; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 min-h-[34px] px-[15px] py-1.5 border-b-[0.5px] border-[#818181] last:border-b-0">
      <span className="text-sm font-bold text-[#818181] leading-tight min-w-0">{label}</span>
      <span
        className="text-sm font-bold text-right leading-tight break-words max-w-[55%]"
        style={{ color: value == null ? MUTED : accent ? PALETTE.cyan : '#ffffff' }}
      >
        {value ?? '—'}
      </span>
    </div>
  )
}

export function CargoItemCard({
  index, dropOff, quantity, commodity, product, shc, ashc, weight, volume, dims, notes,
}: {
  index:     number
  /** 1-based drop-off this line goes to, when the booking recorded one. */
  dropOff:   number | null
  quantity:  number | null | undefined
  commodity: string | null
  product:   string | null
  shc:       string | null
  ashc:      string | null
  weight:    string | null
  volume:    string | null
  dims:      string | null
  notes:     string | null | undefined
}) {
  return (
    <div className={`${CARD_CLASS} overflow-hidden`}>
      <div className="flex items-center justify-between gap-3 min-h-[34px] px-[15px] py-1.5 border-b-[0.5px] border-[#818181]">
        <span className="text-sm font-bold" style={{ color: PALETTE.cyan }}>
          Cargo {index}
          {dropOff != null && <span className="text-white"> (drop off {dropOff})</span>}
        </span>
        {quantity != null && quantity > 0 && (
          <span className="text-sm font-bold shrink-0" style={{ color: PALETTE.cyan }}>
            {quantity}x piece{quantity === 1 ? '' : 's'}
          </span>
        )}
      </div>
      <CargoLine label="Commodity" value={commodity} />
      <CargoLine label="Product" value={product} />
      <CargoLine label="Special Handling Code" value={shc} />
      <CargoLine label="Additional Special Handling Code" value={ashc} />
      <CargoLine label="Weight" value={weight} accent />
      <CargoLine label="Volume" value={volume} accent />
      <CargoLine
        label={<>Length <span className="text-[#424242]">x</span> Width <span className="text-[#424242]">x</span> Height</>}
        value={dims}
        accent
      />
      {notes && <CargoLine label="Notes" value={notes} />}
    </div>
  )
}

// ── Cargo summary tiles ──────────────────────────────────────────────────────

function SummaryTile({ icon, label, value, unit }: { icon: ReactNode; label: string; value: string | null; unit: string }) {
  return (
    <div className="rounded-[10px] border border-[#424242] bg-[#1b1b1b] min-h-[85px] px-2.5 pt-1.5 pb-2 flex flex-col min-w-0">
      <span className="flex items-center gap-1.5 text-xs font-bold text-[#818181] min-w-0">
        <span className="shrink-0 flex">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <span className={`mt-auto text-lg font-bold tabular-nums truncate ${value ? 'text-white' : 'text-[#818181]'}`}>
        {value ?? '—'}
      </span>
      <span className="text-xs font-bold text-[#818181]">{unit}</span>
    </div>
  )
}

export function CargoSummaryTiles({
  weightKg, volumeCbm, lengthCm,
}: { weightKg: number | null; volumeCbm: number | null; lengthCm: number | null }) {
  const icon = { size: 12, strokeWidth: 2, className: 'text-[#818181]' }
  return (
    <div className="grid grid-cols-3 gap-2">
      <SummaryTile icon={<Weight {...icon} />} label="Gross Wt." unit="KG"
        value={weightKg ? weightKg.toFixed(2) : null} />
      <SummaryTile icon={<SquareDashed {...icon} />} label="Volume" unit="CBM"
        value={volumeCbm ? volumeCbm.toFixed(volumeCbm < 1 ? 4 : 2) : null} />
      <SummaryTile icon={<Ruler {...icon} />} label="Max Len." unit="CM"
        value={lengthCm ? lengthCm.toFixed(0) : null} />
    </div>
  )
}

// ── Delivery stop card ───────────────────────────────────────────────────────

export const STOP_STATUS_COLOR: Record<string, string> = {
  pending:   PALETTE.yellow,
  delivered: PALETTE.green,
  failed:    PALETTE.red,
}

export function StopCard({
  address, status, statuses, label, children,
}: {
  address:  string
  status:   string
  statuses: readonly string[]
  label:    (s: string) => string
  /** Proof photo, under the tags. */
  children?: ReactNode
}) {
  return (
    <li className={`${CARD_CLASS} px-3.5 pt-2 pb-3 space-y-2.5`}>
      <p className="text-sm font-bold text-[#818181] leading-snug break-words">{address}</p>
      <div className="flex flex-wrap gap-1.5">
        {statuses.map((st) => (
          <Tag key={st} color={status === st ? STOP_STATUS_COLOR[st] ?? null : null}>
            {label(st)}
          </Tag>
        ))}
      </div>
      {children}
    </li>
  )
}

// ── Transaction document row ─────────────────────────────────────────────────

export function DocumentRow({ url, filename }: { url: string; filename: string }) {
  return (
    <FileViewButton
      url={url}
      name={filename}
      className={`${CARD_CLASS} w-full flex items-center gap-3 min-h-[48px] px-4 py-2 group transition-colors hover:border-[#4df9ed]/50`}
    >
      <FileText size={18} strokeWidth={2} className="shrink-0 text-[#818181]" />
      <span className="flex-1 min-w-0 truncate text-lg text-white">{filename}</span>
      <Eye size={18} strokeWidth={2} className="shrink-0 text-[#818181] group-hover:text-white transition-colors" />
    </FileViewButton>
  )
}

// ── Booking Management panel pieces (Figma "booking_management_panels", 2026-11-14) ──

/** The big teal action button: "Choose vehicle and driver", "Set Call Time", "Save Plan"… */
export const TEAL_BUTTON_CLASS =
  'w-full min-h-[46px] px-4 py-2 rounded-[10px] border text-base font-bold transition-colors ' +
  'disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-center'
export const TEAL_BUTTON_STYLE = { background: '#244543', borderColor: PALETTE.cyan, color: PALETTE.cyan } as const
/** Its outlined grey partner ("Cancel"). */
export const GREY_BUTTON_STYLE = { background: 'transparent', borderColor: MUTED, color: MUTED } as const

/** Dashed rule between groups of the panel. */
export function DashedDivider() {
  return <div aria-hidden className="border-t border-dashed border-[#818181]/70 my-1" />
}

/** "(i)" next to a card title: the explanation shows on hover, focus or tap. */
export function InfoTip({ text, color }: { text: string; color?: string }) {
  const [open, setOpen] = useState(false)
  // Hover/focus open it through onOpenChange; a tap toggles it (touch never
  // fires a Radix tooltip on its own).
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="About this"
          onClick={(e) => { e.preventDefault(); setOpen((v) => !v) }}
          className="flex shrink-0 p-0.5 rounded-full text-[#818181] [@media(hover:hover)]:hover:text-white"
          style={color ? { color } : undefined}
        >
          <Info size={18} strokeWidth={1.75} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="end" className="max-w-[min(260px,70vw)] text-xs font-normal normal-case">
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

/** The design's card: icon + title (+ grey subtitle) and an (i) explanation. */
export function DesignCard({
  icon, title, subtitle, info, children, className = '',
}: {
  icon: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  info?: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`rounded-[15px] border border-[#424242] bg-[#1b1b1b] px-3.5 sm:px-4 pt-3 pb-4 space-y-3 ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <span className="shrink-0 flex mt-px" style={{ color: PALETTE.cyan }}>{icon}</span>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white leading-tight">{title}</h3>
            {subtitle && <div className="text-xs leading-tight mt-0.5">{subtitle}</div>}
          </div>
        </div>
        {info && <InfoTip text={info} />}
      </div>
      {children}
    </div>
  )
}

/** A cyan heading that opens and closes its section (Trips, Stop Times, Changes after Rejection). */
export function CollapsibleSection({
  title, children, defaultOpen = false, badge, lazy = false,
}: {
  title: string; children: ReactNode; defaultOpen?: boolean; badge?: ReactNode
  /** Mount the content only once it is first opened (its reads wait until then). */
  lazy?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [opened, setOpened] = useState(defaultOpen)
  return (
    // shadcn Accordion with its usual underline (user 2026-11-16: these sections keep the
    // underline; the full outline is for the smaller toggles). Kept mounted while closed so
    // live updates and an unsaved trip plan survive closing it.
    <ToggleBox
      open={open}
      onOpenChange={(v) => { setOpen(v); if (v) setOpened(true) }}
      keepMounted
      className="rounded-none border-0 border-b border-[#424242]"
      triggerClassName="rounded-none px-0 py-3"
      chevronClassName="size-[18px]"
      chevronStyle={{ color: PALETTE.cyan }}
      contentClassName="px-0 pb-4"
      title={
        <span className="flex items-center gap-2 min-w-0">
          <span className="text-lg font-bold uppercase leading-tight" style={{ color: PALETTE.cyan }}>{title}</span>
          {badge}
        </span>
      }
    >
      {lazy && !opened ? null : children}
    </ToggleBox>
  )
}

// ── Jump to the next card ────────────────────────────────────────────────────

/**
 * A floating "<next card's name> ⌄" with a bouncing orange chevron at the
 * bottom of the panel (user 2026-11-18, like a portfolio's "Recent Projects ⌄"
 * scroll cue). Tapping it scrolls the next card to the top of the panel, so the
 * reader moves card by card instead of facing everything at once. Cards opt in
 * with a `data-jump="<name>"` attribute anywhere inside the scroll area.
 * Hidden once the last card is reached or everything fits.
 */
/** Space left above a card once jumped to. */
const JUMP_GAP = 12

export function NextCardJumper({ scrollRef }: { scrollRef: RefObject<HTMLElement | null> }) {
  const reduceMotion = useReducedMotion()
  const [next, setNext] = useState<{ el: HTMLElement; name: string } | null>(null)

  const measure = useCallback(() => {
    const box = scrollRef.current
    if (!box) { setNext(null); return }
    // At (or near) the bottom, or nothing to scroll: no cue.
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 8) { setNext(null); return }
    const boxTop = box.getBoundingClientRect().top
    // The first card that starts completely below the panel's visible bottom
    // edge. A card with any part on screen, even peeking under the arrow, is
    // never offered (user 2026-11-18: naming a card already shown felt wrong).
    const fold = box.clientHeight - 4
    const maxScroll = box.scrollHeight - box.clientHeight
    const targets = Array.from(box.querySelectorAll<HTMLElement>('[data-jump]'))
      .filter((el) => el.offsetParent !== null)
    const found = targets.find((el) => el.getBoundingClientRect().top - boxTop > fold)
    // Near the end the panel can't scroll a short last card to the top;
    // only offer it if the jump still moves the view.
    if (found && box.scrollTop < maxScroll - 8) setNext({ el: found, name: found.dataset.jump ?? '' })
    else setNext(null)
  }, [scrollRef])

  useEffect(() => {
    const box = scrollRef.current
    if (!box) return
    let frame = 0
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure) }
    schedule()
    box.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    // Cards load, open and close: re-measure when the content changes.
    const mo = new MutationObserver(schedule)
    mo.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state', 'hidden', 'class'] })
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(schedule)
      ro.observe(box)
    }
    return () => {
      cancelAnimationFrame(frame)
      box.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      mo.disconnect()
      ro?.disconnect()
    }
  }, [scrollRef, measure])

  if (!next) return null

  const jump = () => {
    const box = scrollRef.current
    const el = next.el
    if (!box) return
    const targetTop = () => el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - JUMP_GAP
    const go = (smooth: boolean) => {
      const top = Math.min(targetTop(), box.scrollHeight - box.clientHeight)
      try {
        box.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' })
      } catch {
        box.scrollTop = top // older Safari without scroll options
      }
    }
    go(!reduceMotion)
    // Cards above can still grow while it scrolls (maps, files loading):
    // once it settles, put the card back at the top if it moved.
    window.setTimeout(() => {
      if (!el.isConnected) return
      const off = el.getBoundingClientRect().top - box.getBoundingClientRect().top - JUMP_GAP
      const canMove = off > 0 ? box.scrollTop < box.scrollHeight - box.clientHeight - 1 : box.scrollTop > 0
      if (Math.abs(off) > 4 && canMove) go(false)
    }, reduceMotion ? 50 : 700)
  }

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center pt-8"
      style={{
        paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
        background: `linear-gradient(to bottom, transparent, ${PANEL_BG} 70%)`,
      }}
    >
      <button
        type="button"
        onClick={jump}
        aria-label={`Go to ${next.name}`}
        className="pointer-events-auto flex flex-col items-center gap-0.5 px-4 py-1.5 rounded-lg text-white/85 hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <span className="text-sm font-bold leading-tight whitespace-nowrap">{next.name}</span>
        <motion.span
          aria-hidden
          className="flex"
          style={{ color: PALETTE.orange }}
          animate={reduceMotion ? { y: 0 } : { y: [0, 5, 0] }}
          transition={reduceMotion ? { duration: 0 } : { duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
        >
          <ChevronDown size={26} strokeWidth={2.5} />
        </motion.span>
      </button>
    </div>
  )
}

// ── Driver and Vehicle Assignment card (Figma 2026-11-14) ────────────────────

/**
 * Who and what is on the booking NOW, as the assignment card lists it. Every
 * change of driver or vehicle, and the driver's BLOWBAGETS Self answer, is in
 * History → Transaction / Transit Activities (user 2026-12-01).
 */
export interface CrewSummary {
  vendor:        boolean
  driver:        string | null
  /** Licence or driver number, shown once the card is unlocked for a change. */
  driverDetail?: string | null
  secondDriver?: string | null
  helper?:       string | null
  vehicle:       string | null
  vendorName?:   string | null
}

/**
 * Steering wheel + "Driver and Vehicle Assignment", "company fleet" (green) or
 * "vendor supplied" (orange) under it, the driver and the vehicle, then
 * whatever the stage puts under them (Edit, Change, Replace, nothing).
 */
export function CrewCard({ crew, showDetail = false, children, extra, headerAction }: {
  crew: CrewSummary
  showDetail?: boolean
  children?: ReactNode
  /** Notices under the vehicle (number coding…). */
  extra?: ReactNode
  /** Top right of the card, e.g. the Lock / Unlock button (Figma 2026-12-01). */
  headerAction?: ReactNode
}) {
  // Figma "Driver and Vehicle Assignment [ASSIGNED]" (node 3489-4839, 2026-12-01):
  // 14px title and rows, 18px icons, 5px icon gap, 14px side padding.
  const row = 'flex items-start gap-[5px] text-[14px] font-bold text-[#818181] leading-[18px]'
  const personIcon = <AssetIcon name="driver" />
  return (
    <div className={`${CARD_CLASS} px-[14px] pt-2 pb-3 flex flex-col gap-[14px]`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-[5px] min-w-0">
          <AssetIcon name="steering-wheel" />
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold text-white leading-[18px]">Driver and Vehicle Assignment</h3>
            <p className="text-[10px] font-bold leading-tight lowercase"
              style={{ color: crew.vendor ? PALETTE.orange : PALETTE.green }}>
              {crew.vendor ? 'Vendor supplied' : 'Company fleet'}
            </p>
          </div>
        </div>
        {headerAction}
      </div>
      <div className={row}>
        {personIcon}
        <span className="min-w-0 break-words">
          {crew.driver ?? '—'}{showDetail && crew.driverDetail ? `, ${crew.driverDetail}` : ''}
        </span>
      </div>
      {crew.secondDriver && (
        <div className={row}>
          {personIcon}
          <span className="min-w-0 break-words">{crew.secondDriver} <span className="text-xs">· second driver</span></span>
        </div>
      )}
      {crew.helper && (
        <div className={row}>
          {personIcon}
          <span className="min-w-0 break-words">{crew.helper} <span className="text-xs">· helper</span></span>
        </div>
      )}
      <div className={row}>
        <AssetIcon name="vehicle" />
        <span className="min-w-0 break-words">{crew.vehicle ?? '—'}</span>
      </div>
      {crew.vendor && crew.vendorName && (
        <p className="text-xs font-bold text-[#818181]">Vendor: {crew.vendorName}</p>
      )}
      {extra}
      {children}
    </div>
  )
}

/**
 * The small Lock / Unlock button at the top right of a card (Figma
 * booking_panel_updated2, 2026-12-01). The icon shows the card's state now
 * (closed lock = locked); the word is what a press does.
 */
export function LockToggle({ unlocked, onToggle, disabled = false, allowed = true }: {
  unlocked: boolean
  onToggle: () => void
  disabled?: boolean
  /** The module tier allows it; Read Only sees it disabled. */
  allowed?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={unlocked}
      {...writeAccess(allowed)}
      // Figma: 20px tall. The invisible ::before widens the tap area to ~40px on phones.
      className="relative shrink-0 h-5 min-w-16 px-[7px] rounded-[4px] border-[0.5px] text-[12px] leading-none font-bold flex items-center justify-center gap-0.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed before:absolute before:-inset-2.5 before:content-['']"
      style={SMALL_TEAL_STYLE}
    >
      {unlocked
        ? <LockOpen size={10} strokeWidth={1.5} aria-hidden className="shrink-0" />
        : <AssetIcon name="lock" size={10} />}
      {unlocked ? 'Lock' : 'Unlock'}
    </button>
  )
}

/** Figma's small cyan controls (Unlock, the unlocked bottom bar): 11% cyan fill. */
export const SMALL_TEAL_STYLE = { background: 'rgba(77,249,237,0.11)', borderColor: PALETTE.cyan, color: PALETTE.cyan } as const

/**
 * The card's full-width 24px bottom bar (Figma "Change vehicle and Driver"):
 * grey while the card is locked, cyan once unlocked.
 */
export function CardBarButton({ active, children, onClick, disabled = false, allowed = true }: {
  active:    boolean
  children:  ReactNode
  onClick:   () => void
  disabled?: boolean
  allowed?:  boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!active || disabled}
      aria-haspopup="dialog"
      {...writeAccess(allowed)}
      className="relative w-full h-6 px-[7px] rounded-[4px] border-[0.5px] text-[12px] leading-none font-bold flex items-center justify-center transition-colors disabled:cursor-not-allowed before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-['']"
      style={active
        ? { ...SMALL_TEAL_STYLE, opacity: disabled ? 0.5 : 1 }
        : { background: '#2a2a2a', borderColor: '#818181', color: '#818181' }}
    >
      {children}
    </button>
  )
}

/** The slim full-width "Edit" / "Unlock" bar under a card (pencil or lock icon). */
export const SLIM_TEAL_BUTTON_CLASS =
  'w-full min-h-[40px] px-3 rounded-[5px] border text-base font-bold transition-colors ' +
  'disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5'
