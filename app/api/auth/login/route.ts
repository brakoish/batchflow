import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { prisma } from '@/lib/prisma'
import { issuePinSession, lockWorker, PIN_SESSION_COOKIE, PIN_SESSION_SECONDS } from '@/lib/workerPinSession'

// Simple in-memory rate limiter
const attempts = new Map<string, { count: number; lockedUntil: number }>()
const MAX_ATTEMPTS = 5
const LOCKOUT_MS = 15 * 60 * 1000 // 15 minutes

function checkRateLimit(key: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now()
  const record = attempts.get(key)

  if (record) {
    if (record.lockedUntil > now) {
      return { allowed: false, retryAfter: Math.ceil((record.lockedUntil - now) / 1000) }
    }
    if (record.lockedUntil <= now && record.count >= MAX_ATTEMPTS) {
      // Lockout expired, reset
      attempts.delete(key)
    }
  }

  return { allowed: true }
}

function recordFailedAttempt(key: string) {
  const now = Date.now()
  const record = attempts.get(key) || { count: 0, lockedUntil: 0 }
  record.count += 1
  if (record.count >= MAX_ATTEMPTS) {
    record.lockedUntil = now + LOCKOUT_MS
  }
  attempts.set(key, record)
}

function clearAttempts(key: string) {
  attempts.delete(key)
}

export async function POST(request: NextRequest) {
  try {
    const { pin, slug } = await request.json()

    if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) {
      return NextResponse.json(
        { error: 'Invalid PIN format' },
        { status: 400 }
      )
    }

    // Require slug — no global PIN login
    if (!slug) {
      return NextResponse.json(
        { error: 'Organization required. Please log in through your organization page.' },
        { status: 400 }
      )
    }

    // Rate limit by slug
    const rateLimitKey = `login:${slug}`
    const { allowed, retryAfter } = checkRateLimit(rateLimitKey)
    if (!allowed) {
      return NextResponse.json(
        { error: `Too many failed attempts. Try again in ${retryAfter} seconds.` },
        { status: 429 }
      )
    }

    // Find organization by slug
    const organization = await prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    })

    if (!organization) {
      return NextResponse.json(
        { error: 'Organization not found' },
        { status: 404 }
      )
    }

    // Find worker by PIN scoped to this organization
    const worker = await prisma.worker.findFirst({
      where: {
        pin,
        archivedAt: null,
        organizationId: organization.id,
      },
      select: {
        id: true,
        name: true,
        role: true,
        organizationId: true,
      },
    })

    const issued = worker && await prisma.$transaction(async tx => {
      await lockWorker(tx, worker.id)
      const current = await tx.worker.findUnique({ where: { id: worker.id, organizationId: organization.id, pin, archivedAt: null }, select: { id: true, name: true, role: true, organizationId: true } })
      return current && { ...await issuePinSession(tx, current.id), worker: current }
    })
    if (!issued) {
      recordFailedAttempt(rateLimitKey)
      return NextResponse.json(
        { error: 'Invalid PIN' },
        { status: 401 }
      )
    }

    // Success — clear failed attempts
    clearAttempts(rateLimitKey)

    const cookieStore = await cookies()
    cookieStore.set(PIN_SESSION_COOKIE, issued.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: PIN_SESSION_SECONDS,
      expires: issued.expiresAt, // iOS PWA needs explicit expires
    })

    return NextResponse.json({
      worker: issued.worker,
    })
  } catch (error) {
    console.error('Login error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
