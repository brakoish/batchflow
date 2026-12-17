import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { finishedLogUnits, outputSteps, productionRate } from '@/lib/inventory'
import { localDateKey, organizationWeek } from '@/lib/timezone'

export async function GET() {
  try {
    const session = await getSession()
    if (!session) return NextResponse.json({ error: 'Sign in required' }, { status: 401 })
    const { workerId, organizationId, timezone } = session.user
    const now = new Date()
    const { start, end } = organizationWeek(now, timezone)
    const range = { gte: start, lt: end }
    const [logs, shifts] = await Promise.all([
      prisma.progressLog.findMany({
        where: { workerId, createdAt: range, batchStep: { batch: { organizationId } } },
        select: {
          createdAt: true, quantity: true, batchStepId: true,
          batchStep: { select: { unitRatio: true, batch: { select: { id: true, name: true, steps: outputSteps } } } },
        },
      }),
      prisma.shift.findMany({
        where: { workerId, startedAt: range, status: 'COMPLETED', endedAt: { not: null } },
        select: { startedAt: true, endedAt: true },
      }),
    ])

    const today = localDateKey(now, timezone)
    const days = new Set<string>()
    const batches = new Map<string, { batchName: string; logs: number; units: number }>()
    let totalUnits = 0
    for (const log of logs) {
      const date = localDateKey(log.createdAt, timezone)
      days.add(date)
      const units = finishedLogUnits(log)
      totalUnits += units
      if (date !== today) continue
      const { id, name } = log.batchStep.batch
      const row = batches.get(id) || { batchName: name, logs: 0, units: 0 }
      row.logs++
      row.units += units
      batches.set(id, row)
    }
    const totalHours = shifts.reduce((sum, shift) => sum + (shift.endedAt!.getTime() - shift.startedAt.getTime()), 0) / 3600000
    const todayBatches = [...batches.values()]
    return NextResponse.json({ stats: {
      todayBatches,
      todayUnits: todayBatches.reduce((sum, batch) => sum + batch.units, 0),
      totalUnits, totalShifts: shifts.length, totalHours,
      unitsPerHour: productionRate(totalUnits, totalHours),
      activeDays: days.size,
    } })
  } catch (error) {
    console.error('Worker stats error:', error)
    return NextResponse.json({ error: 'Statistics unavailable' }, { status: 500 })
  }
}
