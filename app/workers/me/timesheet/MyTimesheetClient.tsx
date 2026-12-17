'use client'

import { validateShiftCorrection } from '@/lib/shiftCorrection'

import { useState, useEffect, useRef } from 'react'
import { useDialogFocus } from '@/app/components/useDialogFocus'
import Link from 'next/link'
import AppShell from '@/app/components/AppShell'
import { ChevronLeftIcon, ClockIcon, ArrowDownTrayIcon, ShareIcon, PencilSquareIcon, XMarkIcon } from '@heroicons/react/24/solid'
import { formatDuration } from '@/lib/format'
import { formatDateInTz, formatTimeInTz, toDateTimeLocalString, fromDateTimeLocalString, localDateKey } from '@/lib/timezone'
import { haptic } from '@/lib/haptic'
import type { Session } from '@/lib/session'

type Shift = {
  id: string
  status: string
  startedAt: string
  endedAt: string | null
  hours: number
  hasPendingCorrection?: boolean
}

// Get the Monday of the week containing the given date, anchored to org timezone.
function mondayOfWeek(date: Date, timezone = 'America/New_York'): Date {
  const d = new Date(`${localDateKey(date, timezone)}T12:00:00Z`)
  const day = d.getUTCDay()
  d.setUTCDate(d.getUTCDate() + (day === 0 ? -6 : 1 - day))
  return d
}

function sanitizeFilename(s: string): string {
  return s.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '')
}

export default function MyTimesheetClient({ session, organizationName }: { session: Session; organizationName: string }) {
  const [shifts, setShifts] = useState<Shift[]>([])
  const timezone = session.timezone
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [weekStart, setWeekStart] = useState<Date>(() => mondayOfWeek(new Date(), timezone))
  const [sharing, setSharing] = useState(false)
  const [shareMsg, setShareMsg] = useState<string | null>(null)
  const shareCardRef = useRef<HTMLDivElement>(null)
  // Correction request modal
  const [correctionShift, setCorrectionShift] = useState<Shift | null>(null)
  const [corrStart, setCorrStart] = useState('')
  const [corrEnd, setCorrEnd] = useState('')
  const [corrReason, setCorrReason] = useState('')
  const [corrSubmitting, setCorrSubmitting] = useState(false)
  const [corrMsg, setCorrMsg] = useState<string | null>(null)

  const correctionRef = useRef<HTMLDivElement>(null)
  useDialogFocus(correctionRef, !!correctionShift, () => setCorrectionShift(null), corrSubmitting)

  const weekEnd = new Date(weekStart)
  weekEnd.setUTCDate(weekStart.getUTCDate() + 7)

  const hoursRequest = useRef(0)
  const fetchShifts = async () => {
    const requestId = ++hoursRequest.current
    setLoading(true)
    setShifts([])
    setLoadError('')
    try {
      const from = fromDateTimeLocalString(`${weekStart.toISOString().slice(0, 10)}T00:00`, timezone).toISOString()
      const to = fromDateTimeLocalString(`${weekEnd.toISOString().slice(0, 10)}T00:00`, timezone).toISOString()
      const [shiftsRes, corrRes] = await Promise.all([
        fetch(`/api/shifts/my?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { cache: 'no-store' }),
        fetch('/api/shifts/corrections', { cache: 'no-store' }),
      ])
      if (!shiftsRes.ok) throw new Error('Unable to load hours')
      if (shiftsRes.ok) {
        const data = await shiftsRes.json()
        const corrData = corrRes.ok ? await corrRes.json() : { requests: [] }
        const pendingShiftIds = new Set(
          (corrData.requests || []).filter((r: any) => r.status === 'PENDING').map((r: any) => r.shiftId)
        )
        const allShifts: Shift[] = (data.shifts || []).map((s: Shift) => ({
          ...s,
          hasPendingCorrection: pendingShiftIds.has(s.id),
        }))
        if (requestId === hoursRequest.current) setShifts(allShifts)
      }
    } catch {
      if (requestId === hoursRequest.current) setLoadError('Unable to load hours.')
    } finally {
      if (requestId === hoursRequest.current) setLoading(false)
    }
  }

  const openCorrectionModal = (shift: Shift) => {
    haptic('light')
    const toLocalInput = (iso: string) => toDateTimeLocalString(iso, timezone)
    setCorrectionShift(shift)
    setCorrStart(toLocalInput(shift.startedAt))
    setCorrEnd('')
    setCorrReason('')
    setCorrMsg(null)
  }

  const submitCorrection = async () => {
    if (!correctionShift || !corrStart) return
    const start = fromDateTimeLocalString(corrStart, timezone)
    const end = corrEnd ? fromDateTimeLocalString(corrEnd, timezone) : null
    const interval = validateShiftCorrection(start, end, correctionShift.endedAt ? new Date(correctionShift.endedAt) : null)
    if (interval.error) { setCorrMsg(interval.error); return }
    setCorrSubmitting(true)
    setCorrMsg(null)
    try {
      const res = await fetch('/api/shifts/corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shiftId: correctionShift.id,
          requestedStart: start.toISOString(),
          requestedEnd: end?.toISOString() ?? null,
          reason: corrReason || null,
        }),
      })
      if (res.ok) {
        haptic('medium')
        setCorrMsg('✓ Request submitted — your owner/manager will review it.')
        setShifts((prev) =>
          prev.map((s) => (s.id === correctionShift.id ? { ...s, hasPendingCorrection: true } : s))
        )
        setTimeout(() => setCorrectionShift(null), 2000)
      } else {
        const data = await res.json()
        haptic('heavy')
        setCorrMsg(data.error || 'Failed to submit. Try again.')
      }
    } catch {
      haptic('heavy')
      setCorrMsg('Invalid or ambiguous local time, or connection error. Check times and try again.')
    } finally {
      setCorrSubmitting(false)
    }
  }

  useEffect(() => {
    fetchShifts()
  }, [weekStart, timezone])

  const shiftHours = shifts.filter((s) => s.endedAt).reduce((sum, s) => sum + s.hours, 0)
  const completedCount = shifts.filter((s) => s.endedAt).length
  const inProgressCount = shifts.filter((s) => !s.endedAt).length

  // Group shifts by local date so each day gets its own card
  const byDay: Record<string, Shift[]> = {}
  for (const s of shifts) {
    const key = formatDateInTz(s.startedAt, timezone)
    if (!byDay[key]) byDay[key] = []
    byDay[key].push(s)
  }
  const dayKeys = Object.keys(byDay)

  const prevWeek = () => {
    const d = new Date(weekStart)
    d.setUTCDate(d.getUTCDate() - 7)
    setWeekStart(d)
  }
  const nextWeek = () => {
    const d = new Date(weekStart)
    d.setUTCDate(d.getUTCDate() + 7)
    setWeekStart(d)
  }
  const isThisWeek = mondayOfWeek(new Date(), timezone).getTime() === weekStart.getTime()

  const weekRangeLabel = (() => {
    const endInclusive = new Date(weekStart)
    endInclusive.setUTCDate(weekStart.getUTCDate() + 6)
    const start = weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    const end = endInclusive.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
      year: endInclusive.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
    })
    return `${start} – ${end}`
  })()

  // --- Share / download handlers ---

  const buildCsv = (): string => {
    const lines: string[] = []
    lines.push('Worker,Week Start,Day,Date,Start,End,Hours,Status')
    const escape = (v: string) => {
      if (v.includes(',') || v.includes('"') || v.includes('\n')) {
        return '"' + v.replace(/"/g, '""') + '"'
      }
      return v
    }
    const workerName = session.name || 'Worker'
    const wkStart = weekStart.toISOString().slice(0, 10)
    for (const s of [...shifts].reverse()) {
      const sample = new Date(s.startedAt)
      const weekday = sample.toLocaleDateString('en-US', { weekday: 'long', timeZone: timezone })
      const dateStr = formatDateInTz(s.startedAt, timezone)
      const startStr = formatTimeInTz(s.startedAt, timezone)
      const endStr = s.endedAt ? formatTimeInTz(s.endedAt, timezone) : 'In progress'
      const hoursStr = s.endedAt ? s.hours.toFixed(2) : ''
      const status = s.endedAt ? 'Completed' : 'In progress'
      lines.push([workerName, wkStart, weekday, dateStr, startStr, endStr, hoursStr, status].map(v => escape(String(v))).join(','))
    }
    lines.push('')
    lines.push(['', '', '', '', '', 'Total', shiftHours.toFixed(2), ''].map(v => escape(String(v))).join(','))
    return lines.join('\n')
  }

  const handleDownloadCsv = () => {
    haptic('light')
    const csv = buildCsv()
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const filename = `timesheet-${sanitizeFilename(session.name || 'worker').toLowerCase()}-${weekStart.toISOString().slice(0,10)}.csv`
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const generatePngBlob = async (): Promise<Blob | null> => {
    if (!shareCardRef.current) return null
    const { toPng } = await import('html-to-image')
    // 2x pixel ratio for crisp screenshots on retina phones
    const dataUrl = await toPng(shareCardRef.current, {
      pixelRatio: 2,
      cacheBust: true,
      backgroundColor: '#0f172a', // slate-900 so transparent root doesn't look bad
    })
    const res = await fetch(dataUrl)
    return await res.blob()
  }

  const handleShare = async () => {
    haptic('medium')
    setSharing(true)
    setShareMsg(null)
    try {
      const blob = await generatePngBlob()
      if (!blob) { setShareMsg('Could not generate image'); return }
      const filename = `timesheet-${sanitizeFilename(session.name || 'worker').toLowerCase()}-${weekStart.toISOString().slice(0,10)}.png`
      const file = new File([blob], filename, { type: 'image/png' })

      const shareData: ShareData = {
        title: `${session.name || 'My'} timesheet — ${weekRangeLabel}`,
        text: `My hours for ${weekRangeLabel}: ${formatDuration(shiftHours)}`,
        files: [file],
      }

      // Try native share sheet first (iOS Safari, Android Chrome)
      const nav: any = navigator
      if (nav.canShare && nav.canShare({ files: [file] }) && nav.share) {
        try {
          await nav.share(shareData)
          setShareMsg('Shared!')
          return
        } catch (e: any) {
          if (e?.name === 'AbortError') { setShareMsg(null); return } // user cancelled, silent
          // fall through to download
        }
      }

      // Fallback: download the PNG so they can attach it manually
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      setShareMsg('Downloaded — attach it to your text')
    } catch (err) {
      setShareMsg('Could not generate image. Try again?')
    } finally {
      setSharing(false)
      if (shareMsg) setTimeout(() => setShareMsg(null), 4000)
    }
  }

  return (
    <AppShell session={session}>
      <main className="max-w-2xl mx-auto px-4 py-5 pb-24">
        {/* Header */}
        <div className="flex items-center gap-2 mb-5">
          <Link
            href="/workers/me"
            className="p-2 -ml-2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            aria-label="Back to My Day"
          >
            <ChevronLeftIcon className="w-5 h-5" />
          </Link>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">My Timesheet</h1>
        </div>

        {loadError && <p role="alert">{loadError} <button className="bf-btn bf-btn-secondary" onClick={fetchShifts}>Retry</button></p>}
        {/* Week selector */}
        <div className="flex items-center justify-between gap-2 mb-4">
          <button
            aria-label="Previous week" onClick={prevWeek}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-muted hover:bg-muted/80 border border-input active:scale-[0.97] text-foreground text-sm font-medium transition-all"
          >
            ← Prev
          </button>
          <div className="flex-1 text-center">
            <p className="text-xs text-muted-foreground font-medium uppercase tracking-wider">
              {isThisWeek ? 'This Week' : 'Week of'}
            </p>
            <p className="text-sm font-semibold text-foreground">{weekRangeLabel}</p>
          </div>
          <button
            aria-label="Next week" onClick={nextWeek}
            disabled={isThisWeek}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-muted hover:bg-muted/80 border border-input active:scale-[0.97] text-foreground text-sm font-medium transition-all disabled:opacity-30 disabled:cursor-not-allowed"
          >
            Next →
          </button>
        </div>

        {/* Weekly total card */}
        <div className="rounded-2xl bg-gradient-to-br from-emerald-500/10 to-emerald-500/5 border border-emerald-500/20 p-5 mb-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
                {isThisWeek ? 'Total this week' : 'Total for selected week'}
              </p>
              <p className="text-3xl font-bold text-foreground tabular-nums">
                {loading || loadError ? '—' : formatDuration(shiftHours)}
              </p>
              {!loading && !loadError && (
                <p className="text-xs text-muted-foreground mt-1">
                  {completedCount} completed shift{completedCount === 1 ? '' : 's'}
                  {inProgressCount > 0 && ` · ${inProgressCount} in progress`}
                </p>
              )}
            </div>
            <ClockIcon className="w-10 h-10 text-emerald-500/60" />
          </div>
        </div>

        {/* Share / Download actions */}
        {!loading && completedCount > 0 && (
          <div className="flex items-center justify-end gap-2 mb-5">
            <button
              onClick={handleDownloadCsv}
              aria-label="Download CSV"
              title="Download CSV"
              className="bf-icon-btn min-h-[48px] min-w-[48px] border border-input"
            >
              <ArrowDownTrayIcon className="w-5 h-5" />
            </button>
            <button
              onClick={handleShare}
              disabled={sharing}
              aria-label={sharing ? 'Preparing image' : 'Share this week'}
              title="Share"
              className="bf-btn bf-btn-success min-h-[48px] min-w-[48px] px-3"
            >
              {sharing ? (
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <ShareIcon className="w-5 h-5" />
              )}
            </button>
          </div>
        )}
        {shareMsg && (
          <div className="mb-4 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-3 py-2">
            <p className="text-xs text-emerald-700 dark:text-emerald-400 text-center font-medium">{shareMsg}</p>
          </div>
        )}

        {/* Shift list, grouped by day */}
        {loading ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center">
            <p className="text-sm text-muted-foreground">Loading…</p>
          </div>
        ) : loadError ? null : shifts.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card p-8 text-center">
            <p className="text-sm text-muted-foreground">No shifts recorded for this week. Ask your manager to add any missing shifts.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {dayKeys.map((dayKey) => {
              const dayShifts = byDay[dayKey]
              const dayTotal = dayShifts.filter((s) => s.endedAt).reduce((sum, s) => sum + s.hours, 0)
              const sample = new Date(dayShifts[0].startedAt)
              const weekdayLabel = sample.toLocaleDateString('en-US', { weekday: 'long', timeZone: timezone })
              return (
                <div key={dayKey} className="rounded-2xl border border-border bg-card overflow-hidden">
                  <div className="flex items-center justify-between px-4 py-2.5 bg-muted/40 border-b border-border">
                    <div>
                      <p className="text-sm font-semibold text-foreground">{weekdayLabel}</p>
                      <p className="text-[11px] text-muted-foreground">{dayKey}</p>
                    </div>
                    <p className="text-sm font-semibold text-foreground tabular-nums">
                      {dayTotal > 0 ? formatDuration(dayTotal) : '—'}
                    </p>
                  </div>
                  <ul className="divide-y divide-border">
                    {dayShifts.map((s) => (
                      <li key={s.id} className="px-4 py-3 flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-foreground tabular-nums">
                            {formatTimeInTz(s.startedAt, timezone)}
                            <span className="text-muted-foreground"> → </span>
                            {s.endedAt ? (
                              formatTimeInTz(s.endedAt, timezone)
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">In progress</span>
                            )}
                          </p>
                          {s.hasPendingCorrection && (
                            <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5 font-medium">Correction pending review</p>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-foreground tabular-nums shrink-0">
                          {formatDuration(s.hours)}
                        </p>
                        {!s.hasPendingCorrection && (
                          <button
                            onClick={() => openCorrectionModal(s)}
                            title="Request correction"
                            aria-label="Request correction"
                            disabled={corrSubmitting} className="bf-icon-btn"
                          >
                            <PencilSquareIcon className="w-4 h-4" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>
        )}

        {shifts.length > 0 && (
          <p className="mt-6 text-xs text-muted-foreground text-center">
            Tap the pencil on a shift to request a time correction.
          </p>
        )}

        {/* Correction Request Modal */}
        {correctionShift && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => { if (!corrSubmitting) setCorrectionShift(null) }} />
            <div ref={correctionRef} role="dialog" aria-modal="true" aria-label="Request correction" aria-busy={corrSubmitting} className="max-h-[90dvh] overflow-y-auto relative w-full max-w-md bg-card border border-border rounded-t-3xl sm:rounded-3xl p-6 pb-10 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-foreground">Request Correction</h2>
                <button
                  onClick={() => { if (!corrSubmitting) setCorrectionShift(null) }}
                  disabled={corrSubmitting} aria-label="Close correction request" className="bf-icon-btn"
                >
                  <XMarkIcon className="w-5 h-5" />
                </button>
              </div>
              <p className="text-sm text-muted-foreground -mt-1">
                Times in {timezone}. Original: {formatTimeInTz(correctionShift.startedAt, timezone)}
                {correctionShift.endedAt
                  ? ` → ${formatTimeInTz(correctionShift.endedAt, timezone)}`
                  : ' (no clock-out)'}
              </p>

              <div className="space-y-3">
                <div>
                  <label htmlFor="corrStart" className="block text-xs font-medium text-muted-foreground mb-1.5">Correct start time</label>
                  <input
                    type="datetime-local"
                    id="corrStart" disabled={corrSubmitting} value={corrStart}
                    onChange={(e) => setCorrStart(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-muted border border-input text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
                <div>
                  <label htmlFor="corrEnd" className="block text-xs font-medium text-muted-foreground mb-1.5">Correct end time</label>
                  <input
                    type="datetime-local"
                    id="corrEnd" required={!correctionShift.endedAt} disabled={corrSubmitting} value={corrEnd}
                    onChange={(e) => setCorrEnd(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-muted border border-input text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    {correctionShift.endedAt ? 'Leave blank to keep the recorded end time.' : 'End time is required because this shift has no recorded end.'}
                  </p>
                </div>
                <div>
                  <label htmlFor="corrReason" className="block text-xs font-medium text-muted-foreground mb-1.5">Reason (optional)</label>
                  <input
                    type="text"
                    id="corrReason" disabled={corrSubmitting} value={corrReason}
                    onChange={(e) => setCorrReason(e.target.value)}
                    placeholder="e.g. Forgot to clock out"
                    className="w-full px-3 py-2.5 rounded-xl bg-muted border border-input text-foreground text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                </div>
              </div>

              {corrMsg && (
                <p role="status" className={`text-sm font-medium ${
                  corrMsg.startsWith('✓') ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
                }`}>{corrMsg}</p>
              )}

              <button
                onClick={submitCorrection}
                disabled={corrSubmitting || !corrStart || (!correctionShift.endedAt && !corrEnd)}
                className="bf-btn bf-btn-primary bf-btn-lg bf-btn-full"
              >
                {corrSubmitting ? 'Submitting…' : 'Submit Request'}
              </button>
            </div>
          </div>
        )}
      </main>

      {/*
        Off-screen share card — rendered in the DOM so html-to-image can snapshot it,
        but positioned way off-screen so users never see it. Uses inline styles with
        explicit colors (no Tailwind-only tokens) to guarantee faithful rendering
        across html-to-image / Safari / Chrome.
      */}
      <div
        aria-hidden="true"
        style={{ position: 'fixed', left: '-10000px', top: 0, pointerEvents: 'none' }}
      >
        <div
          ref={shareCardRef}
          style={{
            width: '720px',
            padding: '40px',
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
            background: 'linear-gradient(135deg, #064e3b 0%, #0f172a 100%)',
            color: '#f8fafc',
            borderRadius: '24px',
          }}
        >
          {/* Brand header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '32px' }}>
            <div>
              <div style={{ fontSize: '14px', color: '#86efac', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                🏭 {organizationName}
              </div>
              <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px' }}>BatchFlow timesheet</div>
            </div>
            <div style={{ fontSize: '12px', color: '#94a3b8', textAlign: 'right' }}>
              Generated {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
            </div>
          </div>

          {/* Worker + week */}
          <div style={{ marginBottom: '24px' }}>
            <div style={{ fontSize: '36px', fontWeight: 700, color: '#f8fafc', lineHeight: 1.1 }}>
              {session.name || 'Worker'}
            </div>
            <div style={{ fontSize: '18px', color: '#cbd5e1', marginTop: '6px' }}>
              Week of {weekRangeLabel}
            </div>
          </div>

          {/* Big hero total */}
          <div style={{
            background: 'rgba(16, 185, 129, 0.15)',
            border: '2px solid rgba(16, 185, 129, 0.4)',
            borderRadius: '20px',
            padding: '28px 32px',
            marginBottom: '28px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}>
            <div>
              <div style={{ fontSize: '12px', color: '#6ee7b7', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '6px' }}>
                Total hours
              </div>
              <div style={{ fontSize: '64px', fontWeight: 700, color: '#f8fafc', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
                {formatDuration(shiftHours)}
              </div>
              <div style={{ fontSize: '13px', color: '#94a3b8', marginTop: '6px' }}>
                {completedCount} completed shift{completedCount === 1 ? '' : 's'}
                {inProgressCount > 0 && ` · ${inProgressCount} in progress`}
              </div>
            </div>
            <div style={{ fontSize: '48px' }}>⏱</div>
          </div>

          {/* Per-day breakdown */}
          {dayKeys.length > 0 && (
            <div style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '16px', overflow: 'hidden' }}>
              {dayKeys.slice().reverse().map((dayKey, idx) => {
                const dayShifts = byDay[dayKey]
                const dayTotal = dayShifts.filter((s) => s.endedAt).reduce((sum, s) => sum + s.hours, 0)
                const sample = new Date(dayShifts[0].startedAt)
                const weekdayLabel = sample.toLocaleDateString('en-US', { weekday: 'long', timeZone: timezone })
                return (
                  <div
                    key={dayKey}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '14px 20px',
                      borderTop: idx === 0 ? 'none' : '1px solid rgba(255,255,255,0.06)',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '15px', fontWeight: 600, color: '#f8fafc' }}>{weekdayLabel}</div>
                      <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>{dayKey}</div>
                    </div>
                    <div style={{ fontSize: '16px', fontWeight: 700, color: '#f8fafc', fontVariantNumeric: 'tabular-nums' }}>
                      {dayTotal > 0 ? formatDuration(dayTotal) : '—'}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Footer */}
          <div style={{ marginTop: '24px', fontSize: '11px', color: '#64748b', textAlign: 'center' }}>
            batchflow.app · Times shown in {timezone}
          </div>
        </div>
      </div>
    </AppShell>
  )
}
