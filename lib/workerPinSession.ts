import { createHash, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

export const PIN_SESSION_COOKIE = 'workerSession'
export const PIN_SESSION_SECONDS = 7 * 24 * 60 * 60
export const hashPinSession = (token: string) => createHash('sha256').update(token).digest('hex')

// Share the lock with clock-in and shift edits. The caller must read worker state after acquiring it.
export async function lockWorker(tx: Prisma.TransactionClient, id: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`
}

export async function issuePinSession(tx: Prisma.TransactionClient, workerId: string) {
  const token = randomBytes(32).toString('hex')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + PIN_SESSION_SECONDS * 1000)
  await tx.workerPinSession.deleteMany({ where: { workerId, expiresAt: { lte: now } } })
  await tx.workerPinSession.create({ data: { tokenHash: hashPinSession(token), workerId, expiresAt } })
  return { token, expiresAt }
}

export async function getPinSessionWorker() {
  const token = (await cookies()).get(PIN_SESSION_COOKIE)?.value
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null
  const session = await prisma.workerPinSession.findUnique({
    where: { tokenHash: hashPinSession(token), expiresAt: { gt: new Date() }, worker: { archivedAt: null } },
    select: { worker: { select: { id: true, name: true, role: true, organizationId: true, preferredLanguage: true, organization: { select: { timezone: true } } } } },
  })
  return session?.worker ?? null
}
