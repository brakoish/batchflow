import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { randomBytes } from 'node:crypto'
import { lockWorker } from '@/lib/workerPinSession'

export async function POST(request: NextRequest) {
  try {
    const { slug, pin } = await request.json()

    if (typeof slug !== 'string' || typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    }

    // Find organization
    const organization = await prisma.organization.findUnique({
      where: { slug },
    })

    if (!organization) {
      return NextResponse.json({ error: 'Organization not found' }, { status: 404 })
    }

    // Find worker by PIN
    const worker = await prisma.worker.findUnique({
      where: { pin, archivedAt: null },
      select: {
        id: true,
        name: true,
        role: true,
        organizationId: true,
      },
    })

    if (!worker) {
      return NextResponse.json({ error: 'Invalid PIN' }, { status: 401 })
    }

    // Check if worker belongs to this organization
    if (worker.organizationId !== organization.id) {
      return NextResponse.json(
        { error: 'This PIN belongs to a worker in a different organization' },
        { status: 403 }
      )
    }

    return await prisma.$transaction(async tx => {
      await lockWorker(tx, worker.id)
      const active = await tx.worker.findUnique({ where: { id: worker.id, pin, archivedAt: null, organizationId: organization.id } })
      if (!active) return NextResponse.json({ error: 'Invalid PIN' }, { status: 401 })

      // Create or get User linked to this worker
      let user = await tx.user.findUnique({
        where: { workerId: worker.id },
      })

      if (!user) {
        // The Worker row is the canonical PIN and identity.
        user = await tx.user.create({
          data: {
            name: active.name,
            role: active.role,
            organizationId: worker.organizationId,
            workerId: worker.id,
          },
        })
      }

      // Create a session for this user
      const sessionToken = randomBytes(32).toString('hex')
      await tx.session.create({
        data: {
          sessionToken,
          userId: user.id,
          expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
        },
      })

      return NextResponse.json({
        sessionToken,
        worker: {
          id: worker.id,
          name: active.name,
          role: active.role,
        },
      })
    })
  } catch (error) {
    console.error('Join organization error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
