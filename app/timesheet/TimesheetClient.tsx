'use client'

import { effectiveCorrectionEnd, validateShiftCorrection } from '@/lib/shiftCorrection'

import { useState, useEffect, useRef, useCallback } from 'react'
import { isCurrentHoursQuery } from '@/lib/operationalView'
import { haptic } from '@/lib/haptic'
import { formatDuration } from '@/lib/format'
import { formatTimeInTz, formatDateInTz, toDateTimeLocalString, fromDateTimeLocalString } from '@/lib/timezone'
import { useDialogFocus } from '@/app/components/useDialogFocus'
import ConfirmModal from '@/app/components/ConfirmModal'
import AddShift from './AddShift'

type Worker = { id: string; name: string; hourlyRate: number | null }
type WorkTeam = { id: string; name: string; members: { workerId: string }[] }
type Shift = {
  id: string
  worker: { id: string; name: string; hourlyRate: number | null }
  status: string
  startedAt: string
  endedAt: string | null
  hours: number
}
type WeeklySummary = {
  workerId: string
  workerName: string
  hourlyRate: number | null
  totalHours: number
  estimatedPay: number | null
  shiftCount: number
  days: Record<string, { hours: number; shiftCount: number }>
}
type ConfirmAction = {
  title: string
  message?: string
  confirmLabel: string
  confirmStyle?: 'danger' | 'primary'
  onConfirm: () => void
}

export default function TimesheetClient({ workers, teams }: { workers: Worker[]; teams: WorkTeam[] }) {
  const requestId = useRef(0)
  const [readError, setReadError] = useState('')
  const [activeError, setActiveError] = useState('')
  const [correctionError, setCorrectionError] = useState('')
  const [loadedQuery, setLoadedQuery] = useState('')
  const [reading, setReading] = useState(true)
  const [shifts, setShifts] = useState<Shift[]>([])
  const [timezone, setTimezone] = useState('America/New_York')
  const [filterWorker, setFilterWorker] = useState('')
  const [filterTeam, setFilterTeam] = useState('')
  const [exportMonth, setExportMonth] = useState(() => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  })
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [loading, setLoading] = useState(false)
  const [editingShift, setEditingShift] = useState<Shift | null>(null)
  const [editStart, setEditStart] = useState('')
  const [editEnd, setEditEnd] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [activeShifts, setActiveShifts] = useState<Shift[]>([])

  // Correction requests
  const [corrections, setCorrections] = useState<any[]>([])
  const [corrLoading, setCorrLoading] = useState(false)
  const [reviewingCorrection, setReviewingCorrection] = useState<string | null>(null)

  const editDialogRef = useRef<HTMLDivElement>(null)
  const closeEdit = useCallback(() => setEditingShift(null), [])
  useDialogFocus(editDialogRef, !!editingShift, closeEdit, loading)

  const fetchCorrections = async () => {
    setCorrLoading(true)
    try {
      const res = await fetch('/api/shifts/corrections?status=PENDING', { cache: 'no-store' })
      if (!res.ok) throw new Error('Correction requests are unavailable')
      setCorrectionError('')
      if (res.ok) {
        const data = await res.json()
        setCorrections(data.requests || [])
      }
    } catch { setCorrectionError('Correction requests are unavailable. Previously loaded requests may be out of date.') }
    setCorrLoading(false)
  }

  const handleReviewCorrection = async (id: string, action: 'APPROVED' | 'REJECTED') => {
    if (reviewingCorrection) return
    haptic('medium')
    setReviewingCorrection(id)
    setError('')
    try {
      const res = await fetch(`/api/shifts/corrections/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Unable to review correction')
      }
      if (res.ok) {
        setCorrections((prev) => prev.filter((c) => c.id !== id))
        if (action === 'APPROVED') {
          fetchShifts()
          setSuccess('Shift updated from correction')
          setTimeout(() => setSuccess(''), 3000)
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection error. Try again.')
    } finally { setReviewingCorrection(null) }
  }

  // Weekly summary state
  const [viewMode, setViewMode] = useState<'shifts' | 'weekly'>('weekly')
  const [weeklyData, setWeeklyData] = useState<WeeklySummary[]>([])
  const [weeklyTotalHours, setWeeklyTotalHours] = useState(0)
  const [weeklyTotalShifts, setWeeklyTotalShifts] = useState(0)
  const [weeklyEstimatedPay, setWeeklyEstimatedPay] = useState(0)
  const [weeklyMissingWages, setWeeklyMissingWages] = useState(0)
  const [currentWeekStart, setCurrentWeekStart] = useState<Date>(() => {
    // Get Monday of current week
    const today = new Date()
    const day = today.getDay()
    const diff = day === 0 ? -6 : 1 - day // If Sunday (0), go back 6 days; otherwise go to Monday
    const monday = new Date(today)
    monday.setDate(today.getDate() + diff)
    monday.setHours(0, 0, 0, 0)
    return monday
  })
  const [periodPreset, setPeriodPreset] = useState<'this' | 'last' | 'custom'>('this')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')

  const queryKey = JSON.stringify([viewMode, filterWorker, filterTeam, dateFrom, dateTo, currentWeekStart.toISOString(), periodPreset, customFrom, customTo])
  const queryReady = isCurrentHoursQuery(loadedQuery, queryKey, reading, readError)

  const fetchActiveShifts = async () => {
    try {
      const res = await fetch('/api/shifts/all?status=ACTIVE', { cache: 'no-store' })
      if (!res.ok) throw new Error('Active shifts unavailable')
      setActiveError('')
      if (res.ok) {
        const data = await res.json()
        setActiveShifts(data.shifts || [])
        setTimezone(data.timezone || 'America/New_York')
      }
    } catch { setActiveError('Active shifts are unavailable. Previously loaded status may be out of date.') }
  }

  const fetchShifts = async () => {
    const id = ++requestId.current
    setReading(true)
    setReadError('')
    try {
      const params = new URLSearchParams()
      if (filterWorker) params.append('workerId', filterWorker)
      if (filterTeam) params.append('teamId', filterTeam)
      if (dateFrom) params.append('from', dateFrom)
      if (dateTo) params.append('to', dateTo)

      const res = await fetch(`/api/shifts/all?${params}`, { cache: "no-store" })
      if (!res.ok) throw new Error('Hours unavailable. Retry to load this filter.')
      if (res.ok) {
        const data = await res.json()
        if (id !== requestId.current) return
        setLoadedQuery(queryKey)
        setShifts(data.shifts || [])
        setTimezone(data.timezone || 'America/New_York')
      }
    } catch { if (id === requestId.current) setReadError('Hours unavailable. Retry to load this filter; no totals are shown.') }
    finally { if (id === requestId.current) setReading(false) }
  }

  const fetchWeeklySummary = async () => {
    const id = ++requestId.current
    setReading(true)
    setReadError('')
    try {
      if (periodPreset === 'custom' && (!customFrom || !customTo)) {
        setWeeklyData([])
        setWeeklyTotalHours(0)
        setWeeklyTotalShifts(0)
        setWeeklyEstimatedPay(0)
        setWeeklyMissingWages(0)
        setReadError('Choose both dates to load hours.')
        return
      }
      if (periodPreset === 'custom' && customFrom > customTo) { setReadError('From date must be before To date.'); return }
      const rangeStart = periodPreset === 'custom' && customFrom
        ? new Date(`${customFrom}T00:00:00`)
        : new Date(currentWeekStart)
      const rangeEnd = periodPreset === 'custom' && customTo
        ? new Date(`${customTo}T23:59:59.999`)
        : new Date(currentWeekStart)
      if (periodPreset !== 'custom') {
        rangeEnd.setDate(currentWeekStart.getDate() + 6)
        rangeEnd.setHours(23, 59, 59, 999)
      }

      const params = new URLSearchParams()
      params.append('from', rangeStart.toISOString())
      params.append('to', rangeEnd.toISOString())
      if (filterWorker) params.append('workerId', filterWorker)
      if (filterTeam) params.append('teamId', filterTeam)

      const res = await fetch(`/api/shifts/weekly?${params}`, { cache: "no-store" })
      if (!res.ok) throw new Error('Hours unavailable. Retry to load this filter.')
      if (res.ok) {
        const data = await res.json()
        if (id !== requestId.current) return
        setLoadedQuery(queryKey)
        setWeeklyData(data.weeks || [])
        setWeeklyTotalHours(data.totalHours || 0)
        setWeeklyTotalShifts(data.totalShifts || 0)
        setWeeklyEstimatedPay(data.estimatedPay || 0)
        setWeeklyMissingWages(data.missingWageCount || 0)
        setTimezone(data.timezone || 'America/New_York')
      }
    } catch { if (id === requestId.current) setReadError('Hours unavailable. Retry to load this filter; no totals are shown.') }
    finally { if (id === requestId.current) setReading(false) }
  }

  useEffect(() => {
    if (viewMode === 'shifts') {
      fetchShifts()
    } else {
      fetchWeeklySummary()
    }
  }, [filterWorker, filterTeam, dateFrom, dateTo, viewMode, currentWeekStart, periodPreset, customFrom, customTo])

  useEffect(() => {
    fetchCorrections()
    fetchActiveShifts()
    const interval = window.setInterval(fetchActiveShifts, 60000)
    return () => window.clearInterval(interval)
  }, [])

  const totalHours = shifts.reduce((sum, s) => sum + s.hours, 0)
  const totalPay = shifts.reduce((sum, shift) => {
    if (shift.status !== 'COMPLETED' || shift.worker.hourlyRate === null) return sum
    return sum + shift.hours * shift.worker.hourlyRate
  }, 0)
  const missingWages = new Set(
    shifts
      .filter((shift) => shift.status === 'COMPLETED' && shift.worker.hourlyRate === null)
      .map((shift) => shift.worker.id)
  ).size

  const formatMoney = (amount: number) => new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount)

  const selectPeriod = (period: 'this' | 'last' | 'custom') => {
    haptic('light')
    setPeriodPreset(period)
    if (period === 'custom') return
    const today = new Date()
    const day = today.getDay()
    const monday = new Date(today)
    monday.setDate(today.getDate() + (day === 0 ? -6 : 1 - day) - (period === 'last' ? 7 : 0))
    monday.setHours(0, 0, 0, 0)
    setCurrentWeekStart(monday)
  }

  const formatWeekRange = (start: Date) => {
    const end = new Date(start)
    end.setDate(start.getDate() + 6)
    const startStr = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    const endStr = end.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    return `Week of ${startStr} - ${endStr}`
  }

  const reviewWorkerShifts = (workerId: string) => {
    haptic('light')
    setFilterTeam('')
    setFilterWorker(workerId)
    setDateFrom('')
    setDateTo('')
    setViewMode('shifts')
  }

  const handleExport = () => {
    const params = new URLSearchParams()
    if (filterWorker) params.append('workerId', filterWorker)
    if (filterTeam) params.append('teamId', filterTeam)
    if (exportMonth) params.append('month', exportMonth)
    params.append('format', 'sheet')
    
    window.open(`/api/timesheet/export?${params}`, '_blank')
  }

  const openEditModal = (shift: Shift) => {
    haptic('light')
    setEditingShift(shift)
    // Format dates for datetime-local input using org timezone
    setEditStart(toDateTimeLocalString(shift.startedAt, timezone))
    setEditEnd('')
    setError('')
  }

  const handleUpdateShift = async () => {
    if (!editingShift || loading) return

    // Convert from org timezone datetime-local string to UTC
    const start = fromDateTimeLocalString(editStart, timezone)
    const end = editEnd ? fromDateTimeLocalString(editEnd, timezone) : null

    const interval = validateShiftCorrection(start, end, editingShift.endedAt ? new Date(editingShift.endedAt) : null)
    if (interval.error) { setError(interval.error); return }

    setLoading(true)
    setError('')

    try {
      const res = await fetch(`/api/shifts/${editingShift.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startedAt: start.toISOString(),
          endedAt: end ? end.toISOString() : null,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        setError(data.error || 'Failed to update')
        return
      }

      setSuccess('Shift updated')
      setEditingShift(null)
      fetchShifts()
      setTimeout(() => setSuccess(''), 3000)
    } catch {
      setError('Connection error')
    } finally {
      setLoading(false)
    }
  }

  const handleDeleteShift = async (shift: Shift) => {
    setConfirmAction({
      title: `Delete ${shift.worker.name}'s shift?`,
      message: 'This removes the shift from timesheets and cannot be undone.',
      confirmLabel: 'Delete Shift',
      confirmStyle: 'danger',
      onConfirm: () => performDeleteShift(shift),
    })
  }

  const performDeleteShift = async (shift: Shift) => {
    setConfirmAction(null)
    setLoading(true)
    try {
      const res = await fetch(`/api/shifts/${shift.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json()
        setError(data.error || 'Failed to delete')
        return
      }
      setSuccess('Shift deleted')
      fetchShifts()
      setTimeout(() => setSuccess(''), 3000)
    } catch {
      setError('Connection error')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-4">
      <AddShift workers={workers} timezone={timezone} onAdded={() => { fetchActiveShifts(); if (viewMode === 'weekly') fetchWeeklySummary(); else fetchShifts() }} />
      {activeError && <p role="alert">{activeError} <button onClick={fetchActiveShifts}>Retry active shifts</button></p>}
      {correctionError && <p role="alert">{correctionError} <button onClick={fetchCorrections}>Retry requests</button></p>}
      {activeShifts.length > 0 && (
        <section className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Clocked in now</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{activeShifts.length} employee{activeShifts.length === 1 ? '' : 's'} on shift</p>
            </div>
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {activeShifts.map((shift) => (
              <button
                key={shift.id}
                type="button"
                onClick={() => reviewWorkerShifts(shift.worker.id)}
                className="min-h-[44px] rounded-xl border border-emerald-500/20 bg-card px-3 py-2 text-left"
              >
                <span className="block text-sm font-semibold text-foreground">{shift.worker.name}</span>
                <span className="block text-xs text-muted-foreground">Since {formatTimeInTz(shift.startedAt, timezone)} · {formatDuration(shift.hours)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Pending Correction Requests */}
      {corrections.length > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 overflow-hidden">
          <div className="px-4 py-3 border-b border-amber-500/20">
            <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-400">
              ⏳ {corrections.length} Pending Correction{corrections.length > 1 ? 's' : ''}
            </h3>
          </div>
          <ul className="divide-y divide-amber-500/10">
            {corrections.map((c) => {
              const effectiveEnd = effectiveCorrectionEnd<string>(c.requestedEnd, c.shift.endedAt)
              return (
                <li key={c.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-foreground">{c.worker?.name}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Original: {formatTimeInTz(c.shift.startedAt, timezone)}
                      {c.shift.endedAt ? ` → ${formatTimeInTz(c.shift.endedAt, timezone)}` : ' (no end)'}
                    </p>
                    <p className="text-xs text-amber-700 dark:text-amber-300 mt-0.5">
                      Requested: {formatTimeInTz(c.requestedStart, timezone)}
                      {effectiveEnd
                        ? ` → ${formatTimeInTz(effectiveEnd, timezone)}${c.requestedEnd == null ? ' (keeps recorded end)' : ''}`
                        : ' (end time required before approval)'}
                    </p>
                    {c.reason && (
                      <p className="text-xs text-muted-foreground mt-0.5 italic">“{c.reason}”</p>
                    )}
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={() => handleReviewCorrection(c.id, 'APPROVED')}
                      disabled={!effectiveEnd || !!reviewingCorrection}
                      className="bf-btn bf-btn-success bf-btn-sm"
                    >
                      Approve
                    </button>
                    <button
                      onClick={() => handleReviewCorrection(c.id, 'REJECTED')}
                      className="bf-btn bf-btn-secondary bf-btn-sm"
                    >
                      Reject
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* Summary-first navigation */}
      <div className="flex items-center justify-center gap-1 p-1 bg-muted rounded-lg w-fit mx-auto">
        <button
          onClick={() => { haptic('light'); setViewMode('shifts') }}
          className={`px-6 py-2.5 min-h-[44px] rounded-md text-sm font-medium transition-colors ${
            viewMode === 'shifts'
              ? 'bg-card text-foreground border border-border'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          Shift details
        </button>
        <button
          onClick={() => { haptic('light'); setViewMode('weekly') }}
          className={`px-6 py-2.5 min-h-[44px] rounded-md text-sm font-medium transition-colors ${
            viewMode === 'weekly'
              ? 'bg-card text-foreground border border-border'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          Weekly hours
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row">
        {teams.length > 0 && <select value={filterTeam} onChange={(e) => { setFilterTeam(e.target.value); if (e.target.value) setFilterWorker('') }} className="px-3 py-3 rounded-lg bg-card border border-border text-foreground text-sm focus:outline-none focus:border-primary"><option value="">All Employee Teams</option>{teams.map(team=><option key={team.id} value={team.id}>{team.name}</option>)}</select>}
        <select
          value={filterWorker}
          onChange={(e) => { setFilterWorker(e.target.value); if (e.target.value) setFilterTeam('') }}
          className="px-3 py-3 rounded-lg bg-card border border-border text-foreground text-sm focus:outline-none focus:border-primary"
        >
          <option value="">All Employees</option>
          {workers.map((w) => (
            <option key={w.id} value={w.id}>{w.name}</option>
          ))}
        </select>
        {viewMode === 'shifts' && <div className="flex gap-2 w-full sm:w-auto">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="flex-1 min-w-0 px-3 py-3 min-h-[44px] rounded-lg bg-card border border-border text-foreground text-sm focus:outline-none focus:border-primary"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="flex-1 min-w-0 px-3 py-3 min-h-[44px] rounded-lg bg-card border border-border text-foreground text-sm focus:outline-none focus:border-primary"
          />
        </div>}
        {viewMode === 'shifts' && <>
        <input
          type="month"
          value={exportMonth}
          onChange={(e) => setExportMonth(e.target.value)}
          className="w-full sm:w-auto px-3 py-3 min-h-[44px] rounded-lg bg-card border border-border text-foreground text-sm focus:outline-none focus:border-primary"
          aria-label="Sheet export month"
        />
        <button
          onClick={handleExport}
          className="bf-btn bf-btn-primary w-full sm:w-auto"
        >
          Export Formatted Sheet
        </button>
        </>}
      </div>

      {viewMode === 'weekly' && (
        <div className="space-y-3 rounded-2xl border border-border bg-card p-3">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1" aria-label="Pay period">
            {([
              ['this', 'This week'],
              ['last', 'Last week'],
              ['custom', 'Custom'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => selectPeriod(value)}
                className={`min-h-[42px] rounded-lg px-2 text-sm font-medium ${periodPreset === value ? 'border border-border bg-card text-foreground shadow-sm' : 'text-muted-foreground'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {periodPreset === 'custom' && (
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-muted-foreground">From<input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" /></label>
              <label className="text-xs text-muted-foreground">To<input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground" /></label>
            </div>
          )}
        </div>
      )}

      {/* Summary */}
      {!queryReady && <div role={readError ? "alert" : "status"}>{readError || "Loading hours for this filter…"} {readError && <button className="bf-btn bf-btn-secondary" onClick={() => viewMode === 'shifts' ? fetchShifts() : fetchWeeklySummary()}>Retry hours</button>}</div>}
      {queryReady && (viewMode === 'shifts' ? (
        <div>
          <div className="text-sm">
            <span className="text-muted-foreground">Total: </span>
            <span className="text-foreground font-semibold tabular-nums">{formatDuration(totalHours)}</span>
            <span className="text-muted-foreground"> · </span>
            <span className="text-foreground font-semibold tabular-nums">{shifts.length}</span>
            <span className="text-muted-foreground"> shifts</span>
            <span className="text-muted-foreground"> · Estimated gross pay: </span>
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">{formatMoney(totalPay)}</span>
            {missingWages > 0 && <span className="text-amber-600 dark:text-amber-400"> · {missingWages} wage{missingWages === 1 ? '' : 's'} not set</span>}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Uses current hourly wages and completed shifts. Overtime, taxes, and deductions are not included.</p>
        </div>
      ) : (
        <div className="text-sm">
          <span className="text-muted-foreground">{periodPreset === 'custom' ? (customFrom && customTo ? `${customFrom} – ${customTo}` : 'Choose a date range') : formatWeekRange(currentWeekStart)}</span>
        </div>
      ))}

      {/* Messages */}
      {error && (
        <div role="alert" className="p-3 rounded-lg bg-destructive-subtle border border-destructive">
          <p className="text-destructive text-sm">{error}</p>
        </div>
      )}
      {success && (
        <div role="status" className="p-3 rounded-lg bg-success-subtle border border-success">
          <p className="text-success text-sm font-medium">{success}</p>
        </div>
      )}

      {/* Edit Modal - Full screen on mobile */}
      {editingShift && (
        <div className="fixed inset-0 z-50 bg-background/95 backdrop-blur-sm flex items-center justify-center p-4">
          <div ref={editDialogRef} role="dialog" aria-modal="true" aria-label="Edit shift" aria-busy={loading} className="bg-card border border-border rounded-xl p-5 w-full max-w-md space-y-4">
            {error && <p role="alert">{error}</p>}
            <div className="flex items-center justify-between">
              <h3 className="text-base font-medium text-foreground">Edit Shift</h3>
              <button
                disabled={loading} aria-label="Close edit shift" onClick={() => setEditingShift(null)}
                className="bf-icon-btn"
              >
                ✕
              </button>
            </div>
            
            <div className="text-sm text-muted-foreground mb-2">
              {editingShift.worker.name}
            </div>
            
            <div className="space-y-3">
              <div>
                <label htmlFor="shift-edit-start" className="text-xs text-muted-foreground block mb-1.5">Start Time</label>
                <input
                  type="datetime-local"
                  id="shift-edit-start" disabled={loading} value={editStart}
                  onChange={(e) => setEditStart(e.target.value)}
                  className="w-full px-3 py-3 bg-background border border-border rounded-lg text-foreground text-base focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label htmlFor="shift-edit-end" className="text-xs text-muted-foreground block mb-1.5">End Time</label>
                <input
                  type="datetime-local"
                  id="shift-edit-end" required={!editingShift.endedAt} disabled={loading} value={editEnd}
                  onChange={(e) => setEditEnd(e.target.value)}
                  className="w-full px-3 py-3 bg-background border border-border rounded-lg text-foreground text-base focus:outline-none focus:border-primary"
                />
                <p className="text-xs text-muted-foreground mt-1">{editingShift.endedAt ? `Leave blank to keep ${formatTimeInTz(editingShift.endedAt, timezone)}` : 'End time is required because this shift has no recorded end.'}</p>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={handleUpdateShift}
                disabled={loading}
                className="bf-btn bf-btn-primary flex-1"
              >
                {loading ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                onClick={() => handleDeleteShift(editingShift)}
                disabled={loading}
                className="bf-btn bf-btn-soft-danger"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Content - Shifts or Weekly Summary */}
      {queryReady && (viewMode === 'shifts' ? (
        <div className="space-y-2">
          {shifts.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No shifts found</p>
          ) : (
            shifts.map((shift) => {
              const isZeroLength = shift.hours < (1 / 60) // Less than 1 minute
              return (
                <div
                  key={shift.id}
                  className={`bg-card border border-border rounded-lg p-4 ${isZeroLength ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <span className="text-sm font-bold text-primary">{shift.worker.name.charAt(0)}</span>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-foreground">{shift.worker.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDateInTz(shift.startedAt, timezone)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatTimeInTz(shift.startedAt, timezone)}
                          {shift.endedAt && ` - ${formatTimeInTz(shift.endedAt, timezone)}`}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="flex items-center gap-2">
                        <p className={`text-base font-semibold tabular-nums ${shift.status === 'ACTIVE' ? 'text-success' : 'text-foreground'}`}>
                          {formatDuration(shift.hours)}
                        </p>
                        {isZeroLength && (
                          <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                            login only
                          </span>
                        )}
                      </div>
                      {shift.status === 'ACTIVE' && (
                        <span className="text-xs text-success">On shift</span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => openEditModal(shift)}
                    className="w-full mt-3 py-2.5 text-sm font-medium rounded-lg border border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-colors"
                  >
                    Edit Shift
                  </button>
                </div>
              )
            })
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Weekly Summary Cards */}
          <div className="space-y-2">
            {weeklyData.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">No data for this week</p>
            ) : (
              <>
                {weeklyData.map((worker) => {
                  const dayKeys = Object.keys(worker.days).sort()
                  return (
                    <div
                      key={worker.workerId}
                      className="bg-card border border-border rounded-lg p-4"
                    >
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                            <span className="text-sm font-bold text-primary">{worker.workerName.charAt(0)}</span>
                          </div>
                          <div>
                            <p className="text-sm font-medium text-foreground">{worker.workerName}</p>
                            <p className="text-xs text-muted-foreground">
                              {worker.shiftCount} shift{worker.shiftCount !== 1 ? 's' : ''}
                            </p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="text-lg font-semibold tabular-nums text-foreground">
                            {formatDuration(worker.totalHours)}
                          </p>
                          <p className="text-sm font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                            {worker.estimatedPay === null ? 'Wage not set' : formatMoney(worker.estimatedPay)}
                          </p>
                          {worker.hourlyRate !== null && (
                            <p className="text-[11px] text-muted-foreground tabular-nums">{formatMoney(worker.hourlyRate)}/hr</p>
                          )}
                        </div>
                      </div>
                      {/* Day breakdown */}
                      {dayKeys.length > 0 && (
                        <div className="grid grid-cols-7 gap-1">
                          {dayKeys.map((day) => {
                            const label = new Date(day + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' })
                            const isToday = day === new Date().toISOString().split('T')[0]
                            return (
                              <div
                                key={day}
                                className={`text-center rounded px-1 py-1.5 text-xs ${
                                  isToday
                                    ? 'bg-primary/15 border border-primary/30'
                                    : 'bg-muted/50'
                                }`}
                              >
                                <div className="text-muted-foreground font-medium">{label}</div>
                                <div className="text-foreground font-semibold tabular-nums mt-0.5">
                                  {formatDuration(worker.days[day].hours)}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => reviewWorkerShifts(worker.workerId)}
                        className="bf-btn bf-btn-secondary mt-3 w-full"
                      >
                        Review shifts
                      </button>
                    </div>
                  )
                })}

                {/* Total Row */}
                <div className="bg-emerald-500/5 border-2 border-emerald-500/20 rounded-lg p-4 mt-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-foreground">Total</p>
                      <p className="text-xs text-muted-foreground">
                        {weeklyTotalShifts} shift{weeklyTotalShifts !== 1 ? 's' : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatDuration(weeklyTotalHours)}
                      </p>
                      <p className="text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatMoney(weeklyEstimatedPay)} estimated
                      </p>
                      {weeklyMissingWages > 0 && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400">
                          {weeklyMissingWages} wage{weeklyMissingWages === 1 ? '' : 's'} not set
                        </p>
                      )}
                    </div>
                  </div>
                  <p className="mt-3 border-t border-emerald-500/15 pt-2 text-[11px] text-muted-foreground">
                    Estimate uses current hourly wages. Overtime, taxes, and deductions are not included.
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      ))}

      <ConfirmModal
        open={!!confirmAction}
        title={confirmAction?.title || ''}
        message={confirmAction?.message}
        confirmLabel={confirmAction?.confirmLabel}
        confirmStyle={confirmAction?.confirmStyle}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => confirmAction?.onConfirm()}
      />
    </div>
  )
}
