import { withOperationalLock } from '@/lib/operationalLock'
import { lockWorker } from '@/lib/workerPinSession'

type Actor = { id: string; organizationId: string; workerId?: string | null; role: string }
type Action = { kind: 'archive' } | { kind: 'restore'; pin: unknown }

export async function changeWorkerArchive(actor: Actor, id: string, action: Action) {
  if (actor.role !== 'OWNER' || !actor.organizationId) return { status: 403, error: 'Owner access required' }
  const pin = action.kind === 'restore' ? action.pin : undefined
  if (action.kind === 'restore' && (typeof pin !== 'string' || !/^\d{4}$/.test(pin))) {
    return { status: 400, error: 'Enter a new four-digit PIN' }
  }

  return withOperationalLock(actor.organizationId, async tx => {
    const scope = { id, organizationId: actor.organizationId }
    // Do not take another tenant's worker lock for an out-of-scope request.
    if (!await tx.worker.findUnique({ where: scope, select: { id: true } })) return { status: 404, error: 'Employee not found' }
    await lockWorker(tx, id)
    const worker = await tx.worker.findUniqueOrThrow({ where: scope, include: { user: { select: { id: true, role: true } } } })
    if (worker.id === actor.workerId || worker.id === actor.id || worker.user?.id === actor.id || worker.role === 'OWNER' || worker.user?.role === 'OWNER') {
      return { status: 403, error: 'Owners and your own account cannot be archived or restored' }
    }
    if (action.kind === 'archive') {
      if (worker.archivedAt) return { status: 409, error: 'Employee is already archived' }
      if (await tx.shift.findFirst({ where: { workerId: id, status: 'ACTIVE' }, select: { id: true } })) {
        return { status: 409, error: 'Resolve this employee’s active shift before archiving' }
      }
      // Keep the disabled PIN reserved while archived so it cannot be reassigned or reused at restore.
      await tx.worker.update({ where: scope, data: { archivedAt: new Date() } })
    } else {
      if (!worker.archivedAt) return { status: 409, error: 'Employee is already active' }
      if (pin === worker.pin) return { status: 400, error: 'The new PIN must differ from the previous PIN' }
      if (await tx.worker.findUnique({ where: { pin: pin as string }, select: { id: true } })) {
        return { status: 409, error: 'PIN is already in use' }
      }
      await tx.worker.update({ where: scope, data: { archivedAt: null, pin: pin as string } })
    }
    await tx.workerPinSession.deleteMany({ where: { workerId: id } })
    await tx.pushSubscription.deleteMany({ where: { workerId: id } })
    if (worker.user) {
      await tx.session.deleteMany({ where: { userId: worker.user.id } })
      await tx.user.update({ where: { id: worker.user.id }, data: { workerPin: null } })
    }
    return { status: 200 }
  })
}
