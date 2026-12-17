'use client'

import { translateUi } from '@/lib/uiLocale'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { PlayIcon, StopIcon, ClockIcon, CubeIcon, QueueListIcon } from '@heroicons/react/24/solid'
import { haptic } from '@/lib/haptic'
import { formatDuration } from '@/lib/format'

type Shift = { id: string; startedAt: string }
import { fetchWorkerStats, type WorkerStats } from '@/lib/workerStats'

export default function ShiftScreen({ worker, language = 'en' }: { language?: string; worker: { id: string; name: string; role: string } }) {
  const [checking, setChecking] = useState(true)
  const [clockError, setClockError] = useState('')
  const [shift, setShift] = useState<Shift | null>(null)
  const [elapsed, setElapsed] = useState('0h 00m')
  const [loading, setLoading] = useState(false)
  const [statsError, setStatsError] = useState(false)
  const [workerStats, setWorkerStats] = useState<WorkerStats | null>(null)
  const [showStats, setShowStats] = useState(false)
  const router = useRouter()

  const loadStats = () => {
    fetchWorkerStats().then(data => { setWorkerStats(data); setStatsError(false) })
      .catch(() => { setWorkerStats(null); setStatsError(true) })
  }

  useEffect(() => {
    const checkShift = async () => {
      loadStats()
      try {
        const response = await fetch('/api/shifts', { cache: 'no-store' })
        if (!response.ok) throw new Error('Unable to check shift. Retry before clocking in.')
        const data = await response.json()
        setShift(data.activeShift || null)
        setClockError('')
      } catch (error) { setClockError(error instanceof Error ? error.message : 'Shift status unavailable. Retry.') }
      finally { setChecking(false) }
    }
    checkShift()
    window.addEventListener('shift-changed', checkShift)
    const timer = window.setInterval(checkShift, 30000)

    return () => { window.removeEventListener('shift-changed', checkShift); window.clearInterval(timer) }
  }, [worker.id])

  // Update elapsed time
  useEffect(() => {
    if (!shift) { setElapsed('0h 00m'); return }
    updateElapsed(shift.startedAt)
    const id = setInterval(() => updateElapsed(shift.startedAt), 60000)
    return () => clearInterval(id)
  }, [shift])

  const updateElapsed = (startedAt: string) => {
    const start = new Date(startedAt)
    const now = new Date()
    const ms = Math.max(0, now.getTime() - start.getTime())
    const hours = ms / 3600000
    setElapsed(formatDuration(hours))
  }

  const handleClockIn = async () => {
    if (loading) return
    setClockError('')
    haptic('medium')
    setLoading(true)
    try {
      const res = await fetch('/api/shifts', { method: 'POST' })
      if (!res.ok) throw new Error((await res.json()).error || 'Shift change failed')
      window.dispatchEvent(new Event('shift-changed'))
      if (res.ok) {
        const data = await res.json()
        setShift(data.shift)
        updateElapsed(data.shift.startedAt)
      }
    } catch (e) { setClockError(e instanceof Error ? e.message : 'Connection error. Try again.') }
    setLoading(false)
  }

  const handleClockOut = async () => {
    if (loading) return
    setClockError('')
    haptic('medium')
    if (!confirm(translateUi('End your shift?', language))) return
    setLoading(true)
    try {
      const res = await fetch('/api/shifts', { method: 'PATCH' })
      if (!res.ok) throw new Error((await res.json()).error || 'Shift change failed')
      window.dispatchEvent(new Event('shift-changed'))
      if (res.ok) setShift(null)
    } catch (e) { setClockError(e instanceof Error ? e.message : 'Connection error. Try again.') }
    setLoading(false)
  }

  // Owners skip this screen
  if (worker.role === 'OWNER') {
    router.push('/batches')
    return null
  }

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      {clockError && <p role="alert">{clockError} <button onClick={() => window.dispatchEvent(new Event('shift-changed'))}>Retry shift status</button></p>}
      {/* Main Content */}
      <div className="mx-auto w-full max-w-md flex flex-col items-center px-5 py-6 safe-bottom">
        {/* Status Indicator */}
        <div className={`w-4 h-4 rounded-full mb-6 ${shift ? 'bg-success animate-pulse' : 'bg-muted'}`} />

        {/* Status Text */}
        <h1 className={`text-3xl font-bold mb-2 ${shift ? 'text-success' : 'text-muted-foreground'}`}>
          {translateUi(checking ? 'Checking shift…' : clockError ? 'Shift status unavailable' : shift ? 'ON SHIFT' : 'OFF SHIFT', language)}
        </h1>

        {/* Welcome */}
        <p className="text-lg text-foreground mb-3">{worker.name}</p>

        {/* Giant Timer */}
        <div className="text-5xl font-bold text-foreground tabular-nums mb-2">
          {checking || clockError ? '—' : elapsed}
        </div>

        <Link href="/workers/me/timesheet" className="bf-btn bf-btn-ghost mb-3 self-center">{translateUi('My timesheet', language)}</Link>
        <div className="w-full max-w-sm mb-5 space-y-3">
          {shift ? (
            <>
              <Link
                href="/batches"
                className="bf-btn bf-btn-primary bf-btn-lg bf-btn-full"
              >
                View Batches
              </Link>
              <button
                onClick={handleClockOut}
                disabled={loading || checking || !!clockError}
                className="bf-btn bf-btn-soft-danger bf-btn-lg bf-btn-full"
              >
                <StopIcon className="w-5 h-5" /> {translateUi('Clock Out', language)}
              </button>
            </>
          ) : (
            <>
              <button
                onClick={handleClockIn}
                disabled={loading || checking || !!clockError}
                className="bf-btn bf-btn-success bf-btn-lg bf-btn-full py-5 text-xl"
              >
                <PlayIcon className="w-6 h-6" /> {translateUi('Clock In', language)}
              </button>
              <Link
                href="/batches"
                className="bf-btn bf-btn-secondary bf-btn-full"
              >
                <QueueListIcon className="w-5 h-5" /> View Batches
              </Link>
            </>
          )}
        </div>

        {/* Today's Stats */}
        <div className="flex gap-6 mb-6">
          <div className="flex items-center gap-2 text-muted-foreground">
            <CubeIcon className="w-5 h-5" />
            <span className="text-sm">{workerStats ? `${workerStats.todayBatches.length} ${workerStats.todayBatches.length === 1 ? 'batch' : 'batches'} today` : statsError ? 'Activity unavailable' : 'Loading activity…'}</span>
          </div>
          <div className="flex items-center gap-2 text-muted-foreground">
            <ClockIcon className="w-5 h-5" />
            <span className="text-sm">{workerStats ? `${workerStats.todayUnits} finished` : '—'}</span>
          </div>
        </div>

        {statsError && <button className="bf-btn bf-btn-secondary" onClick={loadStats}>Retry activity</button>}
        {workerStats && (
          <button
            aria-expanded={showStats}
            onClick={() => setShowStats(!showStats)}
            className="bf-btn bf-btn-ghost bf-btn-sm mb-4"
          >
            {showStats ? 'Hide' : 'Show'} weekly stats
          </button>
        )}

        {/* Worker Stats */}
        {showStats && workerStats && (
          <div className="w-full max-w-xs bg-card border border-border rounded-xl p-4 mb-6">
            <div className="grid grid-cols-2 gap-4">
              <div className="text-center">
                <p className="text-2xl font-bold text-foreground">{workerStats.totalUnits}</p>
                <p className="text-xs text-muted-foreground">Finished units</p>
              </div>
              <div className="text-center">
                <p className="text-2xl font-bold text-foreground">{workerStats.unitsPerHour ?? '—'}</p>
                <p className="text-xs text-muted-foreground">Units/Hour</p>
              </div>
              <div className="text-center">
                <p className="text-2xl font-bold text-foreground">{workerStats.totalShifts}</p>
                <p className="text-xs text-muted-foreground">Completed shifts</p>
              </div>
              <div className="text-center">
                <p className="text-2xl font-bold text-success">{workerStats.activeDays}</p>
                <p className="text-xs text-muted-foreground">Active days</p>
              </div>
            </div>
          </div>
        )}
      </div>

    </div>
  )
}
