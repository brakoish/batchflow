import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { changeWorkerArchive } from '@/lib/workerArchive'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'Sign in required' }, { status: 401 })
  if (session.user.role !== 'OWNER' || !session.user.organizationId) return NextResponse.json({ error: 'Owner access required' }, { status: 403 })
  const body = await request.json().catch(() => null)
  if (body?.action !== 'archive' && body?.action !== 'restore') return NextResponse.json({ error: 'Invalid action' }, { status: 400 })

  try {
    const result = await changeWorkerArchive({ ...session.user, organizationId: session.user.organizationId }, (await params).id,
      body.action === 'archive' ? { kind: 'archive' } : { kind: 'restore', pin: body.pin })
    return NextResponse.json(result.error ? { error: result.error } : { success: true }, { status: result.status })
  } catch (error: any) {
    if (error?.code === 'P2002') return NextResponse.json({ error: 'PIN is already in use' }, { status: 409 })
    console.error('Worker archive transition failed:', error?.code || error?.name)
    return NextResponse.json({ error: 'Unable to change employee status' }, { status: 500 })
  }
}
