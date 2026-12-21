import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { prisma } from '@/lib/prisma'
import ManageBatchClient from './ManageBatchClient'

export default async function ManageBatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ duplicate?: string }>
}) {
  const session = await getSession()
  if (!session) redirect('/')
  if (session.role !== 'OWNER' && session.role !== 'SUPERVISOR') redirect('/batches')

  const { id } = await params
  const query = await searchParams
  const [batch, workers, teams] = await Promise.all([
    prisma.batch.findFirst({
      where: { id, organizationId: session.organizationId },
      include: {
        recipe: {
          select: {
            id: true,
            name: true,
            baseUnit: true,
            units: { select: { name: true, ratio: true }, orderBy: { name: 'asc' } },
            products: { where: { archivedAt: null }, select: { id: true, name: true, brand: true, unitsPerCase: true }, orderBy: { name: 'asc' } },
          },
        },
        product: { select: { id: true, name: true, brand: true, unitsPerCase: true } },
        assignments: { include: { worker: { select: { id: true, name: true } } } },
        leadWorker: { select: { id: true, name: true } },
        steps: {
          orderBy: { order: 'asc' },
          include: { _count: { select: { progressLogs: true } } },
        },
        _count: { select: { messages: true, removals: true, materialEvents: true } },
      },
    }),
    prisma.worker.findMany({
      where: { archivedAt: null, organizationId: session.organizationId, role: { in: ['WORKER', 'SUPERVISOR'] } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.workTeam.findMany({
      where: { organizationId: session.organizationId },
      select: { id: true, name: true, members: { where: { worker: { archivedAt: null, role: { in: ['WORKER', 'SUPERVISOR'] } } }, select: { workerId: true } } },
      orderBy: { name: 'asc' },
    }),
  ])

  if (!batch) redirect('/batches')

  // Archived catalog items stay attached to existing batches for history and stock.
  // Keep the current item visible while managing that batch, even though it is no
  // longer offered when starting new work.
  if (batch.product && !batch.recipe.products.some(product => product.id === batch.product?.id)) {
    batch.recipe.products.push(batch.product)
    batch.recipe.products.sort((a, b) => a.name.localeCompare(b.name))
  }

  return (
    <ManageBatchClient
      initialBatch={JSON.parse(JSON.stringify(batch))}
      workers={workers}
      teams={teams}
      session={session}
      duplicate={query.duplicate === '1'}
    />
  )
}
