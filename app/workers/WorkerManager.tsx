'use client'

import { useRef, useState } from 'react'
import { useDialogFocus } from '@/app/components/useDialogFocus'
import { useRouter } from 'next/navigation'
import { haptic } from '@/lib/haptic'
import ConfirmModal from '@/app/components/ConfirmModal'

type Worker = {
  id: string
  name: string
  pin: string
  canArchive: boolean
  role: string
  hourlyRate: number | null
  preferredLanguage: string
  workTeamMemberships: { teamId: string }[]
}
export type ArchivedWorker = { id: string; name: string; role: string; hourlyRate: number | null; archivedAt: string }
type EmployeeTeam = { id: string; name: string }
type ConfirmAction = {
  title: string
  message?: string
  confirmLabel: string
  confirmStyle?: 'danger' | 'primary'
  onConfirm: () => void
}

export default function WorkerManager({ workers, archivedWorkers, initialTeams }: { workers: Worker[]; archivedWorkers: ArchivedWorker[]; initialTeams: EmployeeTeam[] }) {
  const [teams, setTeams] = useState(initialTeams)
  const [name, setName] = useState('')
  const [pin, setPin] = useState('')
  const [role, setRole] = useState<'WORKER' | 'SUPERVISOR' | 'OWNER'>('WORKER')
  const [hourlyRate, setHourlyRate] = useState('')
  const [preferredLanguage, setPreferredLanguage] = useState('en')
  const [teamIds, setTeamIds] = useState<string[]>([])
  const [newTeamName, setNewTeamName] = useState('')
  const [showAddForm, setShowAddForm] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [editingWorker, setEditingWorker] = useState<Worker | null>(null)
  const [editPin, setEditPin] = useState('')
  const [editName, setEditName] = useState('')
  const soleOwner = editingWorker?.role === 'OWNER' && !workers.some(w => w.role === 'OWNER' && w.id !== editingWorker.id)
  const [editRole, setEditRole] = useState<'WORKER' | 'SUPERVISOR' | 'OWNER'>('WORKER')
  const [editHourlyRate, setEditHourlyRate] = useState('')
  const [editPreferredLanguage, setEditPreferredLanguage] = useState('en')
  const [editTeamIds, setEditTeamIds] = useState<string[]>([])
  const [editNewTeamName, setEditNewTeamName] = useState('')
  const [showEditModal, setShowEditModal] = useState(false)
  const [revealedPins, setRevealedPins] = useState<Set<string>>(new Set())
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [restorePin, setRestorePin] = useState('')
  const [archiveError, setArchiveError] = useState('')
  const router = useRouter()
  const editorRef = useRef<HTMLDivElement>(null)
  const closeEditor = () => { setShowEditModal(false); setEditingWorker(null); setError('') }
  useDialogFocus(editorRef, showEditModal, closeEditor, loading)

  const generatePin = () => {
    const randomPin = Math.floor(1000 + Math.random() * 9000).toString()
    setPin(randomPin)
    haptic('light')
  }

  const handleSubmit = async () => {
    if (!name.trim()) { setError('Name required'); return }
    if (pin && (pin.length !== 4 || !/^\d{4}$/.test(pin))) {
      setError('PIN must be 4 digits'); return
    }
    setLoading(true); setError(''); setSuccess('')

    try {
      const res = await fetch('/api/workers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, role, pin: pin || undefined, hourlyRate, preferredLanguage, teamIds }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error); return }
      setSuccess(`Created: ${data.worker.name} / PIN: ${data.worker.pin}`)
      setName(''); setPin(''); setRole('WORKER'); setHourlyRate(''); setPreferredLanguage('en'); setTeamIds([]); setNewTeamName('')
      setShowAddForm(false)
      router.refresh()
      setTimeout(() => setSuccess(''), 5000)
    } catch { setError('Connection error') }
    finally { setLoading(false) }
  }

  const handleUpdateWorker = async () => {
    if (!editingWorker) return
    if (!editName.trim()) { setError('Name required'); return }
    setLoading(true); setError('')

    try {
      const res = await fetch(`/api/workers/${editingWorker.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName.trim(),
          ...(editRole !== editingWorker.role ? { role: editRole } : {}),
          ...(editHourlyRate !== (editingWorker.hourlyRate === null ? '' : editingWorker.hourlyRate.toFixed(2)) ? { hourlyRate: editHourlyRate } : {}),
          ...(editPreferredLanguage !== (editingWorker.preferredLanguage || 'en') ? { preferredLanguage: editPreferredLanguage } : {}),
          ...(JSON.stringify([...editTeamIds].sort()) !== JSON.stringify((editingWorker.workTeamMemberships || []).map(m => m.teamId).sort()) ? { teamIds: editTeamIds } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error); return }
      setSuccess(`Updated ${data.worker.name}`)
      setEditingWorker(null)
      setShowEditModal(false)
      router.refresh()
      setTimeout(() => setSuccess(''), 5000)
    } catch { setError('Connection error') }
    finally { setLoading(false) }
  }

  const handleUpdatePin = async () => {
    if (!editingWorker) return
    if (!editPin || editPin.length !== 4 || !/^\d{4}$/.test(editPin)) {
      setError('PIN must be 4 digits'); return
    }
    setLoading(true); setError('')

    try {
      const res = await fetch(`/api/workers/${editingWorker.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: editPin }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error); return }
      setSuccess(`Updated PIN for ${editingWorker.name}`)
      setEditingWorker(null)
      setEditPin('')
      router.refresh()
      setTimeout(() => setSuccess(''), 5000)
    } catch { setError('Connection error') }
    finally { setLoading(false) }
  }

  const handleArchiveWorker = async (worker: Worker) => {
    setConfirmAction({
      title: `Archive ${worker.name}?`,
      message: 'This signs the employee out and disables their PIN. Shift history and activity are kept.',
      confirmLabel: 'Archive Employee',
      confirmStyle: 'danger',
      onConfirm: () => changeArchive(worker, 'archive'),
    })
  }

  const changeArchive = async (worker: { id: string; name: string }, action: 'archive' | 'restore') => {
    if (loading) return
    setArchiveError(''); setError(''); setSuccess('')
    setConfirmAction(null)
    setLoading(true)

    try {
      const res = await fetch(`/api/workers/${worker.id}/archive`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'restore' ? { action, pin: restorePin } : { action }),
      })
      if (!res.ok) { 
        const data = await res.json()
        setArchiveError(data.error || 'Unable to change employee status')
        return
      }
      setRestoringId(null); setRestorePin('')
      setSuccess(`${action === 'archive' ? 'Archived' : 'Restored'} ${worker.name}`)
      router.refresh()
      setTimeout(() => setSuccess(''), 5000)
    } catch { setArchiveError('Connection error') }
    finally { setLoading(false) }
  }

  const openEditModal = (worker: Worker) => {
    setEditingWorker(worker)
    setEditName(worker.name)
    setEditRole(worker.role as 'WORKER' | 'SUPERVISOR' | 'OWNER')
    setEditHourlyRate(worker.hourlyRate === null ? '' : worker.hourlyRate.toFixed(2))
    setEditPreferredLanguage(worker.preferredLanguage || 'en')
    setEditTeamIds(worker.workTeamMemberships?.map(m => m.teamId) || [])
    setEditNewTeamName('')
    setEditPin('')
    setError('')
    setShowEditModal(true)
  }

  const createTeam = async (teamName: string, select: (id: string) => void, clear: () => void) => {
    if (!teamName.trim()) return
    setLoading(true); setError('')
    try {
      const res = await fetch('/api/teams', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: teamName, workerIds: [] }) })
      const data = await res.json()
      if (!res.ok) { setError(data.error || 'Unable to create team'); return }
      setTeams(current => [...current, { id: data.team.id, name: data.team.name }].sort((a,b)=>a.name.localeCompare(b.name)))
      select(data.team.id); clear()
    } catch { setError('Connection error') } finally { setLoading(false) }
  }

  const teamPicker = (selected: string[], setSelected: (ids: string[]) => void, pendingName: string, setPendingName: (value: string) => void) => <div><p className="text-xs text-muted-foreground block mb-1.5">Employee teams</p><div className="flex flex-wrap gap-2">{teams.map(team => { const on=selected.includes(team.id); return <button type="button" key={team.id} aria-pressed={on} onClick={()=>setSelected(on?selected.filter(id=>id!==team.id):[...selected,team.id])} className={`bf-select-btn ${on?'bf-select-btn-active':''}`}>{on?'✓ ':''}{team.name}</button> })}</div><div className="mt-2 flex gap-2"><label className="block min-w-0 flex-1"><span className="block basis-full text-xs font-medium text-muted-foreground">New team name</span><input className="min-h-[44px] flex-1 rounded-lg border border-border bg-background px-3 text-sm" value={pendingName} onChange={e=>setPendingName(e.target.value.slice(0,60))} placeholder="New team name"/></label><button type="button" disabled={!pendingName.trim()||loading} className="bf-btn bf-btn-secondary" onClick={()=>createTeam(pendingName, id=>setSelected([...selected,id]), ()=>setPendingName(''))}>+ New Team</button></div>{teams.length===0&&!pendingName&&<p className="mt-1 text-xs text-muted-foreground">Create a team now, or leave the employee unassigned.</p>}</div>

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Employees</h2>
          <p className="text-sm text-muted-foreground">{workers.length} employee{workers.length === 1 ? '' : 's'}</p>
        </div>
        <button
          aria-expanded={showAddForm} aria-controls="add-employee-form" onClick={() => setShowAddForm(!showAddForm)}
          className="bf-btn bf-btn-primary"
        >
          {showAddForm ? 'Close' : '+ Employee'}
        </button>
      </div>

      {/* Add Worker */}
      {showAddForm && (
      <fieldset id="add-employee-form" disabled={loading} aria-busy={loading} className="min-w-0 bg-card border border-border rounded-lg p-4 space-y-4">
        <h2 className="text-sm font-medium text-foreground">Add Employee</h2>
        
        <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Employee name</span><input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Employee name"
          className="w-full px-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
          disabled={loading}
        /></label>

        <div className="flex gap-2">
          <label className="block min-w-0 flex-1"><span className="block basis-full text-xs font-medium text-muted-foreground">PIN</span><input
            type="text"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="PIN (4 digits)"
            className="flex-1 px-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm font-mono placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
            disabled={loading}
            maxLength={4}
          /></label>
          <button
            onClick={generatePin}
            disabled={loading}
            className="bf-btn bf-btn-secondary"
          >
            Random
          </button>
        </div>

        <div>
          <p className="text-xs text-muted-foreground block mb-1.5">Hourly wage (admin only)</p>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
            <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Hourly wage</span><input
              type="number"
              inputMode="decimal"
              min="0"
              max="10000"
              step="0.01"
              value={hourlyRate}
              onChange={(e) => setHourlyRate(e.target.value)}
              placeholder="0.00"
              className="w-full pl-7 pr-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm tabular-nums focus:outline-none focus:border-primary transition-colors"
              disabled={loading}
            /></label>
          </div>
        </div>

        <div><label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Preferred language</span><select value={preferredLanguage} onChange={(e) => setPreferredLanguage(e.target.value)} className="w-full px-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm"><option value="en">English</option><option value="zh-CN">简体中文 (Simplified Chinese)</option></select></label></div>
        {teamPicker(teamIds, setTeamIds, newTeamName, setNewTeamName)}

        <div className="flex gap-2">
          {(['WORKER', 'SUPERVISOR', 'OWNER'] as const).map((r) => (
            <button
              key={r} aria-pressed={role === r}
              onClick={() => setRole(r)}
              disabled={loading}
              className={`bf-select-btn flex-1 ${
                role === r
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-100'
                  : ''
              }`}
            >
              {r.charAt(0) + r.slice(1).toLowerCase()}
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-md bg-destructive-subtle border border-destructive/20">
            <p className="text-destructive text-sm">{error}</p>
          </div>
        )}
        {success && (
          <div role="status" className="p-3 rounded-md bg-success-subtle border border-success/20">
            <p className="text-success text-sm font-medium">{success}</p>
          </div>
        )}

        <button
          onClick={handleSubmit}
          disabled={loading}
          className="bf-btn bf-btn-primary bf-btn-full"
        >
          {loading ? 'Creating...' : 'Create Employee'}
        </button>
        <p className="text-xs text-muted-foreground text-center">Leave PIN blank for auto-generation</p>
      </fieldset>
      )}

      {/* Edit Worker Modal */}
      {showEditModal && editingWorker && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onClick={() => { if (!loading) closeEditor() }}>
        <div ref={editorRef} role="dialog" aria-modal="true" aria-labelledby="employee-editor-title" className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card sm:rounded-2xl" onClick={e => e.stopPropagation()}>
        <fieldset disabled={loading} aria-busy={loading} className="min-w-0 border border-border rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 id="employee-editor-title" className="text-sm font-medium text-foreground">Edit {editingWorker.name}</h3>
            <button
              onClick={closeEditor}
              aria-label="Close employee editor" className="bf-icon-btn"
            >
              ✕
            </button>
          </div>
          
          <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Employee name</span><input
            type="text"
            maxLength={120}
            autoFocus
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="Employee name"
            className="w-full px-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
          /></label>

          <div className="flex gap-2">
            {(['WORKER', 'SUPERVISOR', 'OWNER'] as const).map((r) => (
              <button
                disabled={soleOwner && r !== 'OWNER'}
                key={r} aria-pressed={editRole === r}
                onClick={() => setEditRole(r)}
                className={`bf-select-btn flex-1 ${
                  editRole === r
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-100'
                    : ''
                }`}
              >
                {r.charAt(0) + r.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
          {soleOwner && <p className="text-sm text-muted-foreground">Assign another owner before changing this role.</p>}

          <div>
            <p className="text-xs text-muted-foreground block mb-1.5">Hourly wage (admin only)</p>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
              <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Hourly wage</span><input
                type="number"
                inputMode="decimal"
                min="0"
                max="10000"
                step="0.01"
                value={editHourlyRate}
                onChange={(e) => setEditHourlyRate(e.target.value)}
                placeholder="Not set"
                className="w-full pl-7 pr-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm tabular-nums focus:outline-none focus:border-primary transition-colors"
              /></label>
            </div>
          </div>

          <div><label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Preferred language</span><select value={editPreferredLanguage} onChange={(e) => setEditPreferredLanguage(e.target.value)} className="w-full px-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm"><option value="en">English</option><option value="zh-CN">简体中文 (Simplified Chinese)</option></select></label></div>
          {teamPicker(editTeamIds, setEditTeamIds, editNewTeamName, setEditNewTeamName)}

          <div className="pt-3 border-t border-border">
            <p className="text-xs text-muted-foreground block mb-2">Change PIN</p>
            <div className="flex gap-2">
              <label className="block min-w-0 flex-1"><span className="block basis-full text-xs font-medium text-muted-foreground">New PIN</span><input
                type="text"
                value={editPin}
                onChange={(e) => setEditPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="New PIN (4 digits)"
                className="flex-1 px-3 py-2.5 bg-background border border-border rounded-md text-foreground text-sm font-mono placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors"
                maxLength={4}
              /></label>
              <button
                onClick={handleUpdatePin}
                disabled={loading || editPin.length !== 4}
                className="bf-btn bf-btn-primary"
              >
                Set PIN
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-md bg-destructive-subtle border border-destructive/20">
              <p className="text-destructive text-sm">{error}</p>
            </div>
          )}

          <button
            onClick={handleUpdateWorker}
            disabled={loading || !editName.trim()}
            className="bf-btn bf-btn-primary bf-btn-full"
          >
            {loading ? 'Saving...' : 'Save Changes'}
          </button>
          <button type="button" onClick={closeEditor} className="bf-btn bf-btn-secondary bf-btn-full">Cancel</button>
        </fieldset>
        </div>
        </div>
      )}

      {/* Worker List */}
      <div className="space-y-3">
        {workers.map((worker) => (
          <div key={worker.id} className="bg-card border border-border rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-foreground">{worker.name}</p>
              {worker.workTeamMemberships?.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{worker.workTeamMemberships.map(m=>teams.find(t=>t.id===m.teamId)?.name).filter(Boolean).join(', ')}</p>}
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    haptic('light')
                    setRevealedPins(prev => {
                      const next = new Set(prev)
                      if (next.has(worker.id)) next.delete(worker.id)
                      else next.add(worker.id)
                      return next
                    })
                  }}
                  className="text-xs text-muted-foreground font-mono hover:text-foreground transition-colors"
                >
                  PIN: {revealedPins.has(worker.id) ? worker.pin : '••••'}
                </button>
                <span className={`text-xs px-2 py-0.5 rounded border ${
                  worker.role === 'OWNER'
                    ? 'bg-purple-500/10 text-purple-500 border-purple-500/20'
                    : worker.role === 'SUPERVISOR'
                    ? 'bg-blue-500/10 text-blue-500 border-blue-500/20'
                    : 'bg-primary/10 text-primary border-primary/20'
                }`}>
                  {worker.role}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {worker.hourlyRate === null ? 'Wage not set' : `$${worker.hourlyRate.toFixed(2)}/hr`}
                </span>
                <span className="text-xs text-muted-foreground">{worker.preferredLanguage === 'zh-CN' ? '简体中文' : 'English'}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                aria-label={`Edit ${worker.name}`}
                onClick={() => openEditModal(worker)}
                className="bf-btn bf-btn-secondary"
              >
                Edit
              </button>
              {worker.canArchive && <button
                disabled={loading}
                aria-label={`Archive ${worker.name}`}
                onClick={() => handleArchiveWorker(worker)}
                className="bf-btn bf-btn-soft-danger"
              >
                Archive
              </button>}
            </div>
          </div>
        ))}
      </div>

      {archiveError && <p role="alert" className="mt-3 text-sm text-red-600">{archiveError}</p>}
      {archivedWorkers.length > 0 && <section className="mt-6 space-y-3" aria-labelledby="archived-employees">
        <h2 id="archived-employees" className="font-semibold">Archived employees</h2>
        {archivedWorkers.map(worker => <div key={worker.id} className="bg-card border border-border rounded-lg p-4">
          <p className="mb-2 text-sm font-medium">{worker.name} <span className="text-muted-foreground">· {worker.role}</span></p>
          {worker.role !== 'OWNER' && (restoringId === worker.id ? <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void changeArchive(worker, 'restore') }}>
            <label className="text-sm">New four-digit PIN
              <input className="bf-input block" type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{4}" maxLength={4} required value={restorePin} onChange={e => setRestorePin(e.target.value)} />
            </label>
            <button className="bf-btn bf-btn-primary" disabled={loading}>Restore employee</button>
            <button type="button" className="bf-btn bf-btn-secondary" disabled={loading} onClick={() => { setRestoringId(null); setRestorePin(''); setArchiveError('') }}>Cancel</button>
          </form> : <button type="button" className="bf-btn bf-btn-secondary" disabled={loading} onClick={() => { setRestoringId(worker.id); setRestorePin(''); setArchiveError('') }}>Restore</button>)}
        </div>)}
      </section>}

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
