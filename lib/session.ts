import { getPinSessionWorker } from './workerPinSession'

export type Session = {
  id: string
  name: string
  role: string
  organizationId: string
  workerId?: string
  timezone: string
  preferredLanguage: string
  type: 'pin'
}

export async function getSession() {
  const worker = await getPinSessionWorker()
  if (!worker) {
    return null
  }
  
  return {
    id: worker.id,
    name: worker.name,
    role: worker.role,
    organizationId: worker.organizationId,
    workerId: worker.id,
    timezone: worker.organization.timezone,
    preferredLanguage: worker.preferredLanguage,
    type: 'pin' as const,
  }
}

export async function requireSession() {
  const session = await getSession()
  if (!session) {
    throw new Error('Unauthorized')
  }
  return session
}

export async function requireOwner() {
  const session = await requireSession()
  if (session.role !== 'OWNER') {
    throw new Error('Forbidden: Owner access required')
  }
  return session
}

export async function requireSupervisorOrOwner() {
  const session = await requireSession()
  if (session.role !== 'SUPERVISOR' && session.role !== 'OWNER') {
    throw new Error('Forbidden: Supervisor or Owner access required')
  }
  return session
}
