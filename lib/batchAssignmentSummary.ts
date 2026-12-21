import { prisma } from '@/lib/prisma'
import { assignmentSummary } from '@/lib/assignmentSummary'

export async function summarizeBatchAssignments<T extends { assignments?: { worker: { id: string; name: string } }[] }>(batches: T[], organizationId: string) {
  const teams = await prisma.workTeam.findMany({
    where: { organizationId },
    select: { name: true, members: { select: { workerId: true, worker: { select: { archivedAt: true, role: true } } } } },
  })
  const summaryTeams = teams.map(team => ({
    name: team.name,
    members: team.members.map(m => ({ workerId: m.workerId, optional: m.worker.archivedAt !== null || m.worker.role === 'OWNER' })),
  }))
  return batches.map(batch => ({ ...batch, assignmentLabel: assignmentSummary(batch.assignments, summaryTeams) }))
}
