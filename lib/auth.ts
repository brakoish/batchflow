import { getSession as getPinSession } from './session'

export async function getSession() {
  const worker = await getPinSession()
  if (!worker) return null

  return {
    user: {
      id: worker.id,
      name: worker.name,
      email: null,
      role: worker.role,
      organizationId: worker.organizationId,
      workerId: worker.id,
      timezone: worker.timezone,
    },
  }
}

export async function requireSession() {
  const session = await getSession()
  if (!session?.user?.id) {
    throw new Error('Unauthorized')
  }
  return session
}

export async function requireOwner() {
  const session = await requireSession()
  if (session.user.role !== 'OWNER') {
    throw new Error('Forbidden: Owner access required')
  }
  return session
}

export async function requireSupervisorOrOwner() {
  const session = await requireSession()
  if (session.user.role !== 'SUPERVISOR' && session.user.role !== 'OWNER') {
    throw new Error('Forbidden: Supervisor or Owner access required')
  }
  return session
}

export async function requireOrganization() {
  const session = await requireSession()
  if (!session.user.organizationId) {
    throw new Error('No organization associated with user')
  }
  return session
}

export function isOwner(session: any): boolean {
  return session?.user?.role === 'OWNER'
}

export function isAdmin(session: any): boolean {
  return session?.user?.role === 'OWNER' || session?.user?.role === 'SUPERVISOR'
}

export function isWorker(session: any): boolean {
  return session?.user?.role === 'WORKER'
}

export async function getWorkerIdFromSession(session: any): Promise<string | null> {
  if (session?.user?.workerId) {
    return session.user.workerId
  }
  return null
}
