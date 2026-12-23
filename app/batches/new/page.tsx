import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { prisma } from '@/lib/prisma'
import AppShell from '@/app/components/AppShell'
import BatchCreator from './BatchCreator'

const BATCH_OVERRIDE_RECIPE_NAME = '__batchflow_batch_overrides'

export default async function NewBatchPage({ searchParams }: { searchParams?: Promise<{ repeat?: string }> } = {}) {
  const session = await getSession()
  if (!session) redirect('/')
  if (session.role !== 'OWNER' && session.role !== 'SUPERVISOR') redirect('/batches')

  const repeat = (await searchParams)?.repeat
  const previous = {
    productId: true, recipeId: true, variationId: true, targetQuantity: true, leadWorkerId: true,
    assignments: { select: { workerId: true } },
  } as const
  const [recipes, workers, teams, recent, source] = await Promise.all([
    prisma.recipe.findMany({
      where: {
        organizationId: session.organizationId,
        archivedAt: null,
        name: { not: BATCH_OVERRIDE_RECIPE_NAME },
      },
      select: {
        id: true,
        name: true,
        description: true,
        baseUnit: true,
        category: true,
        products: { where: { archivedAt: null }, orderBy: { name: 'asc' }, select: { id: true, name: true, brand: true, unitsPerCase: true, materialWeightGrams: true, variations: { where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } } } },
        units: { orderBy: { order: 'asc' }, select: { id: true, name: true, ratio: true } },
        steps: { orderBy: { order: 'asc' }, select: { id: true, name: true, order: true, notes: true, type: true, isOutput: true, dependsOnOrder: true, entryUnit: true, unit: { select: { name: true } }, materials: { select: { name: true, quantityPerUnit: true, unit: true } } } },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.worker.findMany({
      where: { archivedAt: null, role: { in: ['WORKER', 'SUPERVISOR'] }, organizationId: session.organizationId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.workTeam.findMany({
      where: { organizationId: session.organizationId },
      select: { id: true, name: true, members: { where: { worker: { archivedAt: null, role: { in: ['WORKER', 'SUPERVISOR'] } } }, select: { workerId: true } } },
      orderBy: { name: 'asc' },
    }),
    prisma.batch.findMany({ where: { organizationId: session.organizationId }, select: previous, orderBy: { createdAt: 'desc' }, take: 50 }),
    repeat ? prisma.batch.findFirst({ where: { organizationId: session.organizationId, id: repeat }, select: previous }) : null,
  ])

  return (
    <AppShell session={session}>

      <main className="max-w-lg mx-auto px-4 py-5">
        <h1 className="text-lg font-semibold tracking-tight text-foreground mb-5">New Batch</h1>

        <BatchCreator key={repeat || 'new'} userKey={session.organizationId + '-' + session.id} recent={recent} source={source} recipes={JSON.parse(JSON.stringify(recipes))} workers={JSON.parse(JSON.stringify(workers))} teams={teams} />
      </main>
    </AppShell>
  )
}
