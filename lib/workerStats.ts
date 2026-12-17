export type WorkerStats = {
  totalUnits: number
  totalShifts: number
  totalHours: number
  unitsPerHour: number | null
  activeDays: number
  todayUnits: number
  todayBatches: { batchName: string; logs: number; units: number }[]
}

export async function fetchWorkerStats(): Promise<WorkerStats> {
  const response = await fetch('/api/workers/stats', { cache: 'no-store' })
  if (!response.ok) throw new Error('Statistics unavailable')
  return (await response.json()).stats
}
