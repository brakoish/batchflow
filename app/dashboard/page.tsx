import Link from 'next/link'
import { redirect } from 'next/navigation'
import AppShell from '@/app/components/AppShell'
import { getSession } from '@/lib/session'
import { prisma } from '@/lib/prisma'
import { getProducedBaseUnits } from '@/lib/inventory'
import { getProductStock } from '@/lib/stock'
import { formatTimeInTz } from '@/lib/timezone'

export default async function DashboardPage() {
  const session = await getSession()
  if (!session) redirect('/')
  if (session.role !== 'OWNER') redirect('/batches')

  const { organizationId, timezone } = session
  const [production, shifts, pending, stock] = await Promise.allSettled([
    prisma.batch.findMany({
      where: { organizationId, status: 'ACTIVE' },
      orderBy: { startDate: 'desc' },
      select: {
        id: true, name: true, targetQuantity: true, baseUnit: true,
        steps: { select: { name: true, order: true, type: true, isOutput: true, completedQuantity: true, unitRatio: true } },
      },
    }),
    prisma.shift.findMany({
      where: { worker: { organizationId }, status: 'ACTIVE' },
      select: { id: true, startedAt: true, worker: { select: { name: true } } },
      orderBy: { startedAt: 'asc' },
    }),
    prisma.shiftCorrectionRequest.count({ where: { worker: { organizationId }, status: 'PENDING' } }),
    getProductStock(organizationId),
  ])
  const batches = production.status === 'fulfilled' ? production.value : null
  const working = shifts.status === 'fulfilled' ? shifts.value : null
  const cards = [
    { title: 'Active batches', count: batches?.length, href: '/batches' },
    { title: 'On shift', count: working?.length, href: '/workers?view=hours' },
    { title: 'Pending corrections', count: pending.status === 'fulfilled' ? pending.value : null, href: '/workers?view=hours' },
    { title: 'Out of stock', count: stock.status === 'fulfilled' ? stock.value.filter(item => item.onHand === 0).length : null, href: '/stock' },
  ]

  return (
    <AppShell session={session}>
      <main className="mx-auto max-w-5xl px-4 py-5 pb-24">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">Overview</h1>
          <Link href="/batches/new" className="bf-btn bf-btn-primary">New Batch</Link>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {cards.map(({ title, count, href }) => (
            <Link key={title} href={href} className="rounded-xl border border-border bg-card p-4 hover:border-primary">
              <span className="block text-sm font-medium text-muted-foreground">{title}</span>
              <strong className="mt-1 block text-2xl tabular-nums">{count ?? <span className="text-sm">Unavailable</span>}</strong>
            </Link>
          ))}
        </div>
        {cards.some(card => card.count == null) && (
          <p role="alert" className="mt-3 text-sm">Some totals could not load. <a className="underline" href="/dashboard">Try again</a></p>
        )}
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <section>
            <h2 className="mb-2 text-lg font-semibold">Active production</h2>
            <div className="divide-y divide-border rounded-xl border border-border bg-card px-4">
              {batches?.length === 0 && <p className="py-4 text-sm">Select New Batch to start production.</p>}
              {batches?.map(batch => (
                <Link key={batch.id} href={`/batches/${batch.id}`} className="block py-3 hover:underline">
                  <p className="font-semibold">{batch.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {getProducedBaseUnits(batch.steps).toLocaleString()}{batch.targetQuantity ? ` / ${batch.targetQuantity.toLocaleString()}` : ''} {batch.baseUnit} finished
                  </p>
                </Link>
              ))}
            </div>
          </section>
          <section>
            <h2 className="mb-2 text-lg font-semibold">Workers on shift</h2>
            <div className="divide-y divide-border rounded-xl border border-border bg-card px-4">
              {working?.length === 0 && <p className="py-4 text-sm">No one is clocked in.</p>}
              {working?.map(shift => (
                <div key={shift.id} className="flex justify-between gap-3 py-3 text-sm">
                  <span className="font-semibold">{shift.worker.name}</span>
                  <span className="text-muted-foreground">Since {formatTimeInTz(shift.startedAt, timezone)}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>
    </AppShell>
  )
}
