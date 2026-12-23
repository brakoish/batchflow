import { withOperationalLock } from '@/lib/operationalLock'
import { sameName } from '@/lib/catalog'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSupervisorOrOwner } from '@/lib/auth'

export async function GET() {
  try {
    const session = await requireSupervisorOrOwner()
    const rows = await prisma.brand.findMany({
      where: { organizationId: session.user.organizationId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    })
    const brands = rows.map((row) => row.name)

    return NextResponse.json(
      { brands },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } },
    )
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireSupervisorOrOwner()
    const body = await request.json()
    const name = String(body.name || '').trim().replace(/\s+/g, ' ').slice(0, 100)
    if (!name) return NextResponse.json({ error: 'Brand name is required' }, { status: 400 })
    const existing = await prisma.brand.findFirst({
      where: { organizationId: session.user.organizationId, name: { equals: name, mode: 'insensitive' } },
    })
    const brand = existing
      ? await prisma.brand.update({ where: { id: existing.id }, data: { archivedAt: null } })
      : await prisma.brand.create({ data: { name, organizationId: session.user.organizationId } })
    return NextResponse.json({ brand }, { status: existing ? 200 : 201 })
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
}

export async function PATCH(request: Request) {
  const session = await requireSupervisorOrOwner().catch(() => null)
  if (!session) return NextResponse.json({ error: 'Access denied' }, { status: 403 })
  const { id, action, name, targetId } = await request.json()
  const organizationId = session.user.organizationId
  const fail = (error: string) => NextResponse.json({ error }, { status: 409 })
  return withOperationalLock(organizationId, async tx => {
    const brands = await tx.brand.findMany({ where: { organizationId } })
    const brand = brands.find(b => b.id === id)
    if (!brand) return fail('Brand unavailable.')
    const where = { organizationId, brand: brand.name }
    if (action === 'archive' || action === 'restore') {
      if (action === 'archive' && await tx.product.count({ where: { ...where, archivedAt: null } })) {
        return fail('Move or archive active items before archiving this brand.')
      }
      await tx.brand.update({ where: { id }, data: { archivedAt: action === 'archive' ? new Date() : null } })
    } else {
      const target = brands.find(b => b.id === targetId && b.id !== id && !b.archivedAt)
      const next = action === 'merge' ? target?.name : action === 'rename' ? String(name || '').trim().replace(/\s+/g, ' ') : ''
      if (!next || next.length > 100 || brand.archivedAt) return fail('Choose an active brand or enter a valid name.')
      if (action === 'rename' && brands.some(b => b.id !== id && sameName(b.name, next))) return fail('Brand already exists. Choose Merge or restore the archived brand.')
      await tx.product.updateMany({ where, data: { brand: next } })
      await tx.recipe.updateMany({ where, data: { brand: next } })
      await tx.brand.update({ where: { id }, data: action === 'merge' ? { archivedAt: new Date() } : { name: next } })
    }
    return NextResponse.json({ success: true })
  })
}
