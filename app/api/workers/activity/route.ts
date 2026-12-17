import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { localDateKey, localMidnight } from '@/lib/timezone'
import { finishedLogUnits, outputSteps } from '@/lib/inventory'

export async function GET() {
  try {
    const session = await getSession()
    if (!session) return NextResponse.json({ error: 'Sign in required' }, { status: 401 })
    const { timezone, organizationId, role, workerId } = session.user
    const today = localDateKey(new Date(), timezone)
    const range = { gte: localMidnight(today, timezone), lt: localMidnight(today, timezone, 1) }

    const workers = await prisma.worker.findMany({
      where: { organizationId, archivedAt: null, ...(role === 'OWNER' ? { role: 'WORKER' as const } : { id: workerId }) },
      select: {
        id: true,
        name: true,
        shifts: {
          where: { status: 'ACTIVE' },
          select: { startedAt: true },
        },
        progressLogs: {
          where: { createdAt: range, batchStep: { batch: { organizationId } } },
          select: {
            quantity: true, batchStepId: true,
            createdAt: true,
            batchStep: {
              select: {
                unitRatio: true,
                batch: { select: { name: true, steps: outputSteps } },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { name: 'asc' },
    })

    const summary = workers.map((w) => ({
      id: w.id,
      name: w.name,
      todayLogs: w.progressLogs.length,
      todayUnits: w.progressLogs.reduce((sum, l) => sum + finishedLogUnits(l), 0),
      batches: Array.from(new Set(w.progressLogs.map(l => l.batchStep.batch.name))),
      onShift: w.shifts.length > 0,
      lastActivity: w.progressLogs[0]?.createdAt?.toISOString() || null,
    }))

    return NextResponse.json({ workers: summary })
  } catch (error) {
    return NextResponse.json({ error: 'Activity unavailable' }, { status: 500 })
  }
}