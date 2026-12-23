import { redirect } from 'next/navigation'
import { getSession } from '@/lib/session'
import { prisma } from '@/lib/prisma'
import AppShell from '@/app/components/AppShell'
import RecipesClient from './RecipesClient'
import CatalogTabs from '../products/CatalogTabs'

const BATCH_OVERRIDE_RECIPE_NAME = '__batchflow_batch_overrides'

export default async function RecipesPage() {
  const session = await getSession()
  if (!session) redirect('/')
  if (session.role !== 'OWNER' && session.role !== 'SUPERVISOR') redirect('/batches')

  const [recipes, availableProducts] = await Promise.all([prisma.recipe.findMany({
    where: {
      organizationId: session.organizationId,
      archivedAt: null,
      name: { not: BATCH_OVERRIDE_RECIPE_NAME },
    },
    include: {
      revisions: { orderBy: { createdAt: 'desc' }, take: 20 },
      units: { orderBy: { order: 'asc' } },
      steps: { orderBy: { order: 'asc' }, include: { unit: true, materials: true } },
      products: { where: { archivedAt: null }, orderBy: { name: 'asc' }, include: { variations: { where: { archivedAt: null }, orderBy: { name: 'asc' } } } },
      _count: { select: { batches: true } },
    },
    orderBy: { createdAt: 'desc' },
  }), prisma.product.findMany({
    where: { organizationId: session.organizationId, archivedAt: null },
    select: { id: true, name: true, brand: true, recipeId: true, unitsPerCase: true, materialWeightGrams: true, variations: { where: { archivedAt: null }, select: { name: true }, orderBy: { name: 'asc' } } },
    orderBy: [{ brand: 'asc' }, { name: 'asc' }],
  })])

  return (
    <AppShell session={session}>

      <main className="max-w-2xl mx-auto px-4 py-5 pb-24">
        <CatalogTabs active="Recipes" />
        <RecipesClient initialRecipes={JSON.parse(JSON.stringify(recipes))} availableProducts={availableProducts} />
      </main>
    </AppShell>
  )
}
