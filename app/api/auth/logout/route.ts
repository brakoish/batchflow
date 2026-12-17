import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { PIN_SESSION_COOKIE, hashPinSession } from '@/lib/workerPinSession'

const AUTH_COOKIE_NAMES = [
  'workerId', // Legacy cookie; no longer authenticates.
  PIN_SESSION_COOKIE,
  'next-auth.session-token',
  '__Secure-next-auth.session-token',
  'next-auth.csrf-token',
  '__Host-next-auth.csrf-token',
  'next-auth.callback-url',
  '__Secure-next-auth.callback-url',
]

async function logoutResponse(request: NextRequest) {
  const token = request.cookies.get(PIN_SESSION_COOKIE)?.value
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    await prisma.workerPinSession.deleteMany({ where: { tokenHash: hashPinSession(token) } })
  }
  const response = request.method === 'POST'
    ? new NextResponse(null, { status: 204 })
    : NextResponse.redirect(new URL('/', request.url))
  const expires = new Date(0)

  AUTH_COOKIE_NAMES.forEach((name) => {
    response.cookies.set(name, '', {
      path: '/',
      secure: name.startsWith('__Secure-') || name.startsWith('__Host-'),
      expires,
      maxAge: 0,
    })
  })

  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate')
  response.headers.set('Clear-Site-Data', '"cache"')
  return response
}

export async function POST(request: NextRequest) {
  return logoutResponse(request)
}

export async function GET(request: NextRequest) {
  return logoutResponse(request)
}
