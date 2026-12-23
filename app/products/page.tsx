import { getProductStock } from '@/lib/stock'
import { redirect } from 'next/navigation'
import AppShell from '@/app/components/AppShell'
import { getSession } from '@/lib/session'
import { prisma } from '@/lib/prisma'
import ProductsManager from './ProductsManager'

export default async function ProductsPage({ searchParams }: { searchParams: { brand?: string; item?: string; tab?: string } }) {
  const session = await getSession()
  if (!session) redirect('/')
  if (session.role !== 'OWNER' && session.role !== 'SUPERVISOR') redirect('/batches')
  const [products, brands, stock, recent] = await Promise.all([
    prisma.product.findMany({
      where: { organizationId: session.organizationId },
      select: {
        id: true,
        name: true,
        brand: true,
        archivedAt: true,
        unitsPerCase: true, materialWeightGrams: true,
        recipe: { select: {
          id: true, name: true, category: true, baseUnit: true, archivedAt: true,
          steps: { orderBy: { order: 'asc' }, select: { name: true, type: true, isOutput: true } },
          units: { orderBy: { order: 'asc' }, select: { name: true, ratio: true } },
        } },
        variations: {
          select: { id: true, name: true, archivedAt: true },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: [{ brand: 'asc' }, { name: 'asc' }],
    }),
    prisma.brand.findMany({ where: { organizationId: session.organizationId }, select: { archivedAt: true, id: true, name: true }, orderBy: { name: 'asc' } }),
    getProductStock(session.organizationId),
    prisma.batch.findMany({ where: { organizationId: session.organizationId, productId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, productId: true } }),
  ])
  return <AppShell session={session}><main className="mx-auto max-w-2xl px-4 py-5 pb-24"><ProductsManager key={searchParams.brand || searchParams.item || searchParams.tab || 'items'}
    userKey={session.organizationId + '-' + session.id}
    products={JSON.parse(JSON.stringify(products))}
    brands={JSON.parse(JSON.stringify(brands))}
    recentBatchIds={recent.map(b => b.id)}
    recent={recent.map(b => b.productId!)}
    stock={stock}
  /></main></AppShell>
}
