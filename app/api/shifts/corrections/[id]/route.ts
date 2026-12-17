import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getSession } from '@/lib/auth'
import { validateShiftCorrection } from '@/lib/shiftCorrection'

// PATCH — owner/supervisor approves or rejects a correction request
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getSession()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (session.user.role === 'WORKER') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { action, reviewNote } = await req.json()
  if (action !== 'APPROVED' && action !== 'REJECTED') {
    return NextResponse.json({ error: 'action must be APPROVED or REJECTED' }, { status: 400 })
  }

  const correctionReq = await prisma.shiftCorrectionRequest.findFirst({
    where: { id: params.id, worker: { organizationId: session.user.organizationId! } },
    select: { workerId: true },
  })

  if (!correctionReq) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${correctionReq.workerId}))`
    const current = await tx.shiftCorrectionRequest.findUniqueOrThrow({ where: { id: params.id } })
    if (current.status !== 'PENDING') return null
    if (action === 'APPROVED') {
      const start = current.requestedStart
      const shift = await tx.shift.findUniqueOrThrow({ where: { id: current.shiftId } })
      const interval = validateShiftCorrection(start, current.requestedEnd, shift.endedAt)
      if (interval.error) return { error: interval.error }
      const overlap = await tx.shift.findFirst({ where: { workerId: current.workerId, id: { not: current.shiftId }, startedAt: { lt: interval.end }, OR: [{ endedAt: null }, { endedAt: { gt: start } }] } })
      if (overlap) return { error: 'Corrected interval overlaps another shift' }
      await tx.shift.update({
        where: { id: current.shiftId },
        data: { startedAt: start, endedAt: interval.end, status: 'COMPLETED' },
      })
    }
    const updatedReq = await tx.shiftCorrectionRequest.update({
      where: { id: params.id },
      data: {
        status: action,
        reviewedById: session.user.id,
        reviewNote: reviewNote || null,
        reviewedAt: new Date(),
      },
    })

    return updatedReq
  }).catch((error: Error) => ({ error: error.message }))
  if (!updated) return NextResponse.json({ error: 'Request already reviewed' }, { status: 409 })
  if ('error' in updated) return NextResponse.json(updated, { status: 409 })

  return NextResponse.json({ request: updated })
}
