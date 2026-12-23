import { getProducedBaseUnits } from '@/lib/inventory'
import { withOperationalLock } from '@/lib/operationalLock'
import { NextRequest, NextResponse } from 'next/server'
import { productBalance } from '@/lib/stock'
import { requireSupervisorOrOwner } from '@/lib/auth'

async function getActivityWorkerId(session: Awaited<ReturnType<typeof requireSupervisorOrOwner>>, prisma: import('@prisma/client').Prisma.TransactionClient) {
  if (session.user.workerId) return session.user.workerId

  const worker = await prisma.worker.findFirst({
    where: {
      organizationId: session.user.organizationId,
      role: { in: ['OWNER', 'SUPERVISOR'] },
      archivedAt: null,
    },
    select: { id: true },
  })

  return worker?.id || null
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireSupervisorOrOwner()
    return await withOperationalLock(session.user.organizationId, async (prisma) => {
    const { id } = await params
    const body = await request.json()

    const quantity = Number(body.quantity)
    const reason = String(body.reason || 'Distro').trim() || 'Distro'
    const note = body.note ? String(body.note).trim().slice(0, 500) : null

    if (!Number.isInteger(quantity) || quantity <= 0) {
      return NextResponse.json({ error: 'Quantity must be a whole number greater than 0' }, { status: 400 })
    }

    const batch = await prisma.batch.findFirst({
      where: { id, organizationId: session.user.organizationId },
      include: {
        steps: { select: { order: true, type: true, name: true, isOutput: true, completedQuantity: true, unitRatio: true } },
        removals: { select: { quantity: true } },
      },
    })

    if (!batch) {
      return NextResponse.json({ error: 'Batch not found' }, { status: 404 })
    }

    if (batch.status === 'CANCELLED') return NextResponse.json({ error: 'Cancelled batches cannot supply inventory' }, { status: 409 })

    const produced = getProducedBaseUnits(batch.steps)
    const removed = batch.removals.reduce((sum, removal) => sum + removal.quantity, 0)
    const balance = await productBalance(prisma, session.user.organizationId, batch.recipeId, batch.productId)
    const available = Math.max(0, Math.min(produced - removed, balance))

    if (quantity > available) {
      return NextResponse.json(
        { error: `Only ${available.toLocaleString()} ${batch.baseUnit} available to remove` },
        { status: 400 }
      )
    }

    const workerId = await getActivityWorkerId(session, prisma)
    if (!workerId) {
      return NextResponse.json({ error: 'No worker record available for activity' }, { status: 400 })
    }

    const removal = await prisma.batchRemoval.create({
      data: {
        batchId: id,
        workerId,
        quantity,
        reason: reason.slice(0, 60),
        note,
      },
      include: {
        worker: { select: { id: true, name: true } },
      },
    })

    return NextResponse.json({ removal })
    })
  } catch (error) {
    console.error('Create batch removal error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
