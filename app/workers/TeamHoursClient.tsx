'use client'

import { useState } from 'react'
import WorkerManager, { type ArchivedWorker } from './WorkerManager'
import TimesheetClient from '@/app/timesheet/TimesheetClient'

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

type Team = { id: string; name: string; members: { workerId: string }[] }

export default function TeamHoursClient({
  workers,
  archivedWorkers,
  teams,
  timezone,
  initialView,
}: {
  workers: Worker[]
  archivedWorkers: ArchivedWorker[]
  teams: Team[]
  timezone: string
  initialView: 'people' | 'hours'
}) {
  const [view, setView] = useState(initialView)

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" role="group" aria-label="Team and hours">
        <button
          type="button"
          aria-pressed={view === 'people'}
          onClick={() => setView('people')}
          className={`min-h-[44px] rounded-lg px-4 text-sm font-semibold transition-colors ${view === 'people' ? 'border border-border bg-card text-foreground shadow-sm' : 'text-muted-foreground'}`}
        >
          Employees
        </button>
        <button
          type="button"
          aria-pressed={view === 'hours'}
          onClick={() => setView('hours')}
          className={`min-h-[44px] rounded-lg px-4 text-sm font-semibold transition-colors ${view === 'hours' ? 'border border-border bg-card text-foreground shadow-sm' : 'text-muted-foreground'}`}
        >
          Hours
        </button>
      </div>

      {view === 'people' ? (
        <WorkerManager workers={workers} archivedWorkers={archivedWorkers} initialTeams={teams} />
      ) : (
        <TimesheetClient
          timezone={timezone}
          workers={[...workers, ...archivedWorkers.map(worker => ({ ...worker, name: `${worker.name} (archived)` }))].filter((worker) => worker.role === 'WORKER' || worker.role === 'SUPERVISOR')}
          teams={teams}
        />
      )}
    </>
  )
}
