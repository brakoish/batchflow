'use client'

import DirectedTasks from '@/app/components/DirectedTasks'

import { translateUi } from '@/lib/uiLocale'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import AppShell from '@/app/components/AppShell'
import { usePullToRefresh } from '@/app/components/usePullToRefresh'
import { ClockIcon, CubeIcon, FireIcon, ChartBarIcon } from '@heroicons/react/24/solid'
import { formatDuration } from '@/lib/format'
import { formatTimeInTz, formatDateInTz } from '@/lib/timezone'
import { haptic } from '@/lib/haptic'
import type { Session } from '@/lib/session'
type Shift = { id: string; startedAt: string; endedAt: string | null; hours: number }
import { fetchWorkerStats, type WorkerStats } from '@/lib/workerStats'

export default function MyDayClient({ session }: { session: Session }) {
  const [activeShift, setActiveShift] = useState<Shift | null>(null)
  const [todayShifts, setTodayShifts] = useState<Shift[]>([])
  const [weekStats, setWeekStats] = useState<WorkerStats | null>(null)
  const [statsError, setStatsError] = useState(false)
  const todayBatches = weekStats?.todayBatches || []
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [clockingIn, setClockingIn] = useState(false)
  const [languageSaving, setLanguageSaving] = useState(false)

  const [dataError, setDataError] = useState('')
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState('')
  const timezone = session.timezone

  const changeLanguage = async (preferredLanguage: string) => {
    if (languageSaving) return
    setLanguageSaving(true)
    setError('')
    try {
      const res = await fetch('/api/workers/me/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preferredLanguage }) })
      if (!res.ok) throw new Error('Language was not saved. Try again.')
      window.location.reload()
    } catch (error) { setError(error instanceof Error ? error.message : 'Connection error. Try again.') }
    finally { setLanguageSaving(false) }
  }

  useEffect(() => {
    fetchData()
    const id = setInterval(fetchData, 30000) // Refresh every 30s
    const tick = window.setInterval(() => setNow(Date.now()), 60000)
    window.addEventListener('shift-changed', fetchData)
    return () => { clearInterval(id); clearInterval(tick); window.removeEventListener('shift-changed', fetchData) }
  }, [])

  const fetchData = async () => {
    fetchWorkerStats().then(stats => {
      setWeekStats(stats)
      setStatsError(false)
    }).catch(() => { setWeekStats(null); setStatsError(true) })

    try {
      const res = await fetch('/api/shifts', { cache: 'no-store' })
      if (!res.ok) throw new Error()
      const data = await res.json()
      setActiveShift(data.activeShift || null)
      setTodayShifts(data.todayShifts.filter((s: Shift) => s.endedAt).map((s: Shift) => ({
        ...s, hours: (new Date(s.endedAt!).getTime() - new Date(s.startedAt).getTime()) / 3600000,
      })))
      setDataError('')
    } catch {
      setDataError('Shift status unavailable. Check your connection.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  const { handlers: ptrHandlers } = usePullToRefresh(() => { setRefreshing(true); fetchData() }, 80)

  const todayHours = todayShifts.reduce((sum, s) => sum + s.hours, 0)
  const currentShiftDuration = activeShift
    ? (now - new Date(activeShift.startedAt).getTime()) / 3600000
    : 0

  const handleClockIn = async () => {
    if (clockingIn || dataError) return
    haptic('medium')
    setError('')
    setClockingIn(true)
    try {
      const res = await fetch('/api/shifts', { method: 'POST' })
      if (!res.ok) throw new Error((await res.json()).error || 'Clock-in failed')
      if (res.ok) {
        const data = await res.json()
        setActiveShift(data.shift)
        window.dispatchEvent(new Event('shift-changed'))
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Connection error. Try again.') }
    setClockingIn(false)
  }

  return (
    <AppShell session={session}>
      <main
        className="max-w-2xl mx-auto px-4 py-6 pb-24"
        {...ptrHandlers}
      >
<DirectedTasks />
        {/* Pull to refresh indicator */}
        {refreshing && (
          <div className="flex justify-center py-4">
            <div className="w-6 h-6 border-2 border-muted-foreground border-t-foreground rounded-full animate-spin" />
          </div>
        )}

        {error && <p role="alert" className="text-destructive">{error}</p>}
        {/* Greeting */}
        <div className="mb-4">
          <h1 className="text-2xl font-bold text-foreground">Hey {(session.name || '').split(' ')[0]}!</h1>
          <p className="text-muted-foreground mt-1">
            {formatDateInTz(new Date(), timezone)}
          </p>
        </div>

        <Link href="/workers/me/timesheet" className="bf-btn bf-btn-secondary mb-4">{translateUi('My timesheet', session.preferredLanguage)}</Link>
        {statsError && <p role="alert" className="mb-4">Production totals unavailable. <button className="bf-btn bf-btn-secondary" onClick={fetchData}>Retry totals</button></p>}
        {dataError ? <div role="alert">{dataError} <button className="bf-btn bf-btn-secondary" onClick={fetchData}>Retry My Day</button></div> : loading ? (
          <div className="flex justify-center py-12">
            <div className="w-8 h-8 border-2 border-muted-foreground border-t-foreground rounded-full animate-spin" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Current Shift Status */}
            <div className={`bg-card border rounded-xl p-6 ${activeShift ? 'border-success' : 'border-border'}`}>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className={`w-3 h-3 rounded-full ${activeShift ? 'bg-success animate-pulse' : 'bg-muted'}`} />
                  <h2 className="text-lg font-semibold text-foreground">
                    {activeShift ? 'On Shift' : 'Off Shift'}
                  </h2>
                </div>
                {activeShift && (
                  <span className="text-2xl font-bold text-success tabular-nums">
                    {formatDuration(currentShiftDuration)}
                  </span>
                )}
              </div>
              {activeShift ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">Started at {formatTimeInTz(activeShift.startedAt, timezone)}</p>
                  <Link href="/shift" className="bf-btn bf-btn-secondary">View shift</Link>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-muted-foreground">
                    {translateUi('Clock in to start tracking your time', session.preferredLanguage)}
                  </p>
                  <button
                    onClick={handleClockIn}
                    disabled={clockingIn}
                    className="bf-btn bf-btn-success bf-btn-lg bf-btn-full"
                  >
                    {clockingIn ? translateUi('Starting...', session.preferredLanguage) : translateUi('Clock In', session.preferredLanguage)}
                  </button>
                </div>
              )}
            </div>

            {/* Today's Stats Grid */}
            <div className="grid grid-cols-2 gap-4">
              {/* Today's Units */}
              <div className="bg-card border border-border rounded-xl p-5">
                <div className="flex items-center gap-2 mb-2">
                  <CubeIcon className="w-5 h-5 text-primary" />
                  <span className="text-xs font-medium text-muted-foreground uppercase">{translateUi('Finished today', session.preferredLanguage)}</span>
                </div>
                <p className="text-3xl font-bold text-foreground tabular-nums">{weekStats?.todayUnits ?? '—'}</p>
              </div>

              {/* Today's Hours */}
              <div className="bg-card border border-border rounded-xl p-5">
                <div className="flex items-center gap-2 mb-2">
                  <ClockIcon className="w-5 h-5 text-emerald-500" />
                  <span className="text-xs font-medium text-muted-foreground uppercase">{translateUi('Hours Today', session.preferredLanguage)}</span>
                </div>
                <p className="text-3xl font-bold text-foreground tabular-nums">
                  {formatDuration(todayHours + currentShiftDuration)}
                </p>
              </div>
            </div>

            {/* Today's Batches */}
            {todayBatches.length > 0 && (
              <div className="bg-card border border-border rounded-xl p-5">
                <h3 className="text-base font-semibold text-foreground mb-4">{translateUi('Batches Worked Today', session.preferredLanguage)}</h3>
                <div className="space-y-3">
                  {todayBatches.map((batch, idx) => (
                    <div key={idx} className="flex items-center justify-between">
                      <span className="text-sm text-foreground">{batch.batchName}</span>
                      <span className="text-sm font-semibold text-muted-foreground tabular-nums">
                        {batch.logs} {batch.logs === 1 ? 'entry' : 'entries'} · {batch.units} finished
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* This Week's Totals */}
            {weekStats && (
              <div className="bg-card border border-border rounded-xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-base font-semibold text-foreground">{translateUi('This Week', session.preferredLanguage)}</h3>
                  <span className="text-sm text-muted-foreground">Completed shifts</span>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <CubeIcon className="w-4 h-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">{translateUi('Finished units', session.preferredLanguage)}</span>
                    </div>
                    <p className="text-2xl font-bold text-foreground tabular-nums">{weekStats.totalUnits}</p>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <ChartBarIcon className="w-4 h-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">{translateUi('Units/Hour', session.preferredLanguage)}</span>
                    </div>
                    <p className="text-2xl font-bold text-foreground tabular-nums">{weekStats.unitsPerHour ?? '—'}</p>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <ClockIcon className="w-4 h-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">{translateUi('Hours', session.preferredLanguage)}</span>
                    </div>
                    <p className="text-2xl font-bold text-foreground tabular-nums">
                      {formatDuration(weekStats.totalHours)}
                    </p>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <FireIcon className="w-4 h-4 text-success" />
                      <span className="text-xs text-muted-foreground">{translateUi('Active days', session.preferredLanguage)}</span>
                    </div>
                    <p className="text-2xl font-bold text-success tabular-nums">{weekStats.activeDays}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Empty State */}
            {!loading && weekStats && weekStats.todayUnits === 0 && todayBatches.length === 0 && (
              <div className="text-center py-12">
                <CubeIcon className="w-12 h-12 text-muted-foreground mx-auto mb-3 opacity-50" />
                <p className="text-muted-foreground">{translateUi('No activity logged today yet', session.preferredLanguage)}</p>
                <p className="text-sm text-muted-foreground mt-1"><Link className="bf-btn bf-btn-secondary mt-3" href="/batches">View batches</Link></p>
              </div>
            )}
          </div>
        )}
        {session.workerId && <label className="mt-4 block max-w-xs text-xs font-semibold uppercase tracking-wider text-muted-foreground">{translateUi('Preferred language', session.preferredLanguage)}<select value={session.preferredLanguage} disabled={languageSaving} onChange={(e) => changeLanguage(e.target.value)} className="mt-1 min-h-[46px] w-full rounded-xl border border-input bg-card px-3 text-base font-normal normal-case text-foreground"><option value="en">{translateUi('English', session.preferredLanguage)}</option><option value="zh-CN">简体中文 (Simplified Chinese)</option></select></label>}
      </main>
    </AppShell>
  )
}
