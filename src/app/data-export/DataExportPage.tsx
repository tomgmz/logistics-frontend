'use client'

import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { useSearchParams } from 'next/navigation'
import Image from 'next/image'
import { ASSETS } from '@/lib/data'
import { getApiUrl } from '@/lib/api/api-url'
import { Skeleton } from '@/components/ui/Skeleton'
import SiteFooter from '@/components/layout/SiteFooter'

/**
 * Where a client's data export email lands (backend
 * services/admin/client-data-export.service.ts). Sent when sign-in closes, 7
 * days after the contract ends, so whoever opens this has no session: the token
 * in the address is the only credential, as with a password reset link, and
 * '/data-export' is in PUBLIC_PATHS in src/proxy.ts. Google Takeout's pattern:
 * the email opens a page about the archive, and the page starts the download.
 *
 * The zip is streamed by the API itself (it can be hundreds of MB, far past what
 * the Vercel proxy carries), so the button sends the browser straight to the
 * API's download address, which answers with Content-Disposition: attachment.
 */

interface ExportInfo {
  company_name:         string | null
  contract_valid_until: string
  bytes:                number
  expires_at:           string
}

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; info: ExportInfo }
  | { kind: 'expired' }
  | { kind: 'invalid' }
  | { kind: 'error'; message: string }

function readableSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3)   return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** A plain date (YYYY-MM-DD) read as UTC, so no zone shifts the day (Safari-safe: ISO with T and Z). */
function readableDay(day: string): string {
  return new Intl.DateTimeFormat('en-PH', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
}

function readableAt(iso: string): string {
  return new Intl.DateTimeFormat('en-PH', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(iso))
}

function exportUrl(token: string): string {
  return `${getApiUrl()}/data-export/${encodeURIComponent(token)}`
}

function IconDownload() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#4df9ed" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3v12" />
      <path d="M7 10l5 5 5-5" />
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  )
}

export default function DataExportPage() {
  const params = useSearchParams()
  const token  = params.get('token') ?? ''
  const [state, setState] = useState<State>(token ? { kind: 'loading' } : { kind: 'invalid' })
  const [started, setStarted] = useState(false)

  useEffect(() => {
    if (!token) return
    let cancelled = false
    ;(async () => {
      try {
        const res  = await fetch(exportUrl(token), { cache: 'no-store' })
        const body = await res.json().catch(() => null)
        if (cancelled) return
        if (res.ok && body?.data) setState({ kind: 'ready', info: body.data as ExportInfo })
        else if (res.status === 410) setState({ kind: 'expired' })
        else if (res.status === 404) setState({ kind: 'invalid' })
        else setState({ kind: 'error', message: body?.message ?? 'Could not open the download. Please try again.' })
      } catch {
        if (!cancelled) setState({ kind: 'error', message: 'Could not reach 8338 Logistics. Check your connection and try again.' })
      }
    })()
    return () => { cancelled = true }
  }, [token])

  const download = () => {
    setStarted(true)
    // Same tab: the API answers with an attachment, so the page stays and the file downloads.
    window.location.assign(`${exportUrl(token)}/download`)
  }

  return (
    <div className="bg-[#0a0a0a] flex flex-col" style={{ minHeight: '100dvh' }}>
      <div className="flex-1 flex flex-col items-center justify-center px-5 py-10">
        <div className="mb-8">
          <Image src={ASSETS.logo} alt="8338 Logistics" width={140} height={40} priority />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="w-full max-w-[400px] sm:max-w-[460px] mx-auto"
        >
          <div
            className="glass rounded-3xl px-6 sm:px-9 py-8 flex flex-col items-center gap-5 text-center"
            style={{ boxShadow: '0 24px 48px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.06)' }}
          >
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center"
              style={{ background: 'rgba(77,249,237,0.1)', border: '1px solid rgba(77,249,237,0.2)' }}
            >
              <IconDownload />
            </div>

            <div className="flex flex-col gap-2">
              <h1 className="font-spartan text-white text-lg sm:text-xl tracking-[0.15em] uppercase">
                Download your data
              </h1>
              <p className="text-white/40 text-[0.8rem] leading-relaxed">
                A copy of everything your company had in 8338 Logistics: spreadsheets of your
                bookings, drop-offs, cargo, stop times, support conversations and messages, plus your delivery
                documents and proof photos.
              </p>
            </div>

            {state.kind === 'loading' && (
              <div className="w-full flex flex-col gap-3" aria-busy="true">
                <Skeleton className="h-[88px] w-full rounded-xl" />
                <Skeleton className="h-11 w-full rounded-xl" />
              </div>
            )}

            {state.kind === 'ready' && (
              <>
                <dl className="w-full rounded-xl border border-white/8 bg-white/[0.03] px-4 py-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-left text-[0.78rem]">
                  <dt className="text-white/35">Company</dt>
                  <dd className="text-white/80 break-words">{state.info.company_name || 'Your company'}</dd>
                  <dt className="text-white/35">Contract ended</dt>
                  <dd className="text-white/80">{readableDay(state.info.contract_valid_until)}</dd>
                  <dt className="text-white/35">Size</dt>
                  <dd className="text-white/80">{readableSize(state.info.bytes)} (zip)</dd>
                  <dt className="text-white/35">Link works until</dt>
                  <dd className="text-white/80">{readableAt(state.info.expires_at)}</dd>
                </dl>
                <button
                  type="button"
                  onClick={download}
                  className="w-full rounded-xl py-3 font-spartan text-[0.8rem] tracking-[0.12em] uppercase text-[#062b28] transition-opacity [@media(hover:hover)]:hover:opacity-85"
                  style={{ background: '#4df9ed' }}
                >
                  {started ? 'Download again' : 'Download'}
                </button>
                {started && (
                  <p className="text-white/40 text-[0.74rem] leading-relaxed">
                    Your download should start in a moment. On an iPhone or iPad it is saved
                    in the Files app, under Downloads.
                  </p>
                )}
              </>
            )}

            {state.kind === 'expired' && (
              <p className="text-[#f62626]/80 text-[0.78rem] leading-relaxed">
                This download link has expired and the copy was deleted. Contact 8338 Logistics
                and we will send you a new one.
              </p>
            )}

            {state.kind === 'invalid' && (
              <p className="text-[#f62626]/80 text-[0.78rem] leading-relaxed">
                This download link is not valid. Open the whole link from the most recent email,
                or contact 8338 Logistics for a new one.
              </p>
            )}

            {state.kind === 'error' && (
              <p className="text-[#f62626]/80 text-[0.78rem] leading-relaxed">{state.message}</p>
            )}

            <div className="w-full pt-4 mt-1 border-t border-white/8 text-left">
              <p className="text-white/25 text-[0.7rem] leading-relaxed">
                Keep this link private: anyone who has it can download your data until it
                expires. The .csv files open in Excel, Google Sheets or Numbers.
              </p>
            </div>
          </div>
        </motion.div>
      </div>

      <SiteFooter variant="compact" />
    </div>
  )
}
