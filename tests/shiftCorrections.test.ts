import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import * as correction from '../lib/shiftCorrection'

const start = new Date('2026-11-03T14:00:00Z')
const end = new Date('2026-11-03T22:00:00.123Z')
const earlier = new Date('2026-11-03T13:00:00Z')

const routes = ['corrections', 'corrections/[id]', '[id]'].map(route => ts.transpileModule(
  readFileSync('app/api/shifts/' + route + '/route.ts', 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText)

function api(existingEnd: Date | null, requestedEnd: Date | null = null) {
  const shift = { id: 'shift', workerId: 'worker', startedAt: earlier, endedAt: existingEnd }
  const current = { id: 'request', shiftId: shift.id, workerId: shift.workerId, requestedStart: start, requestedEnd, status: 'PENDING' }
  const calls: [string, any][] = []
  const tx = {
    $executeRaw: async () => { calls.push(['lock', null]) },
    shift: {
      findUnique: async () => shift,
      findUniqueOrThrow: async () => { calls.push(['read shift', null]); return shift },
      findFirst: async ({ where }: any) => { calls.push(['overlap', where]); return null },
      update: async ({ data }: any) => { calls.push(['update shift', data]); return { ...shift, ...data } },
    },
    shiftCorrectionRequest: {
      findUniqueOrThrow: async () => current,
      findFirst: async () => null,
      create: async ({ data }: any) => { calls.push(['create request', data]); return data },
      update: async ({ data }: any) => { calls.push(['review request', data]); return data },
    },
  }
  const prisma = {
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    shift: { findFirst: async () => shift },
    shiftCorrectionRequest: { findFirst: async () => ({ workerId: shift.workerId }) },
  }
  const session = async () => ({ user: { id: 'owner', role: 'OWNER', workerId: shift.workerId, organizationId: 'org' } })
  const mocks: Record<string, unknown> = {
    'next/server': { NextResponse: { json: (body: unknown, { status = 200 } = {}) => ({ body, status }) } },
    '@/lib/prisma': { prisma },
    '@/lib/auth': { getSession: session, requireOwner: session },
    '@/lib/shiftCorrection': correction,
  }
  const [submit, review, edit] = routes.map(source => {
    const exports: any = {}
    new Function('require', 'exports', source)((name: string) => mocks[name], exports)
    return exports
  })
  const req = (body: unknown) => ({ json: async () => body })
  return {
    calls,
    submit: (proposedEnd?: Date) => submit.POST(req({ shiftId: shift.id, requestedStart: start.toISOString(), requestedEnd: proposedEnd?.toISOString() })),
    review: (action = 'APPROVED') => review.PATCH(req({ action }), { params: { id: current.id } }),
    edit: () => edit.PATCH(req({ startedAt: start.toISOString(), endedAt: null }), { params: Promise.resolve({ id: shift.id }) }),
  }
}

test('start-only submission checks overlap with the existing end and records the start-only intent', async () => {
  const a = api(end)
  const result = await a.submit()
  assert.equal(result.status, 201)
  assert.equal(result.body.request.requestedEnd, null)
  assert.equal(a.calls.find(([name]) => name === 'overlap')?.[1].startedAt.lt, end)
})

test('submission rejects missing, equal, or earlier effective ends before creating a request', async () => {
  for (const existing of [null, start, earlier]) {
    const a = api(existing)
    assert.equal((await a.submit()).status, 400)
    assert.deepEqual(a.calls.map(([name]) => name), ['lock'])
  }
  assert.equal((await api(null).submit(end)).status, 201)
  assert.equal((await api(end).submit(earlier)).status, 400)
})

test('approval reads the current shift under lock and keeps it complete', async () => {
  const a = api(end)
  assert.equal((await a.review()).status, 200)
  assert.deepEqual(a.calls.map(([name]) => name), ['lock', 'read shift', 'overlap', 'update shift', 'review request'])
  assert.equal(a.calls[2][1].startedAt.lt, end)
  assert.deepEqual(a.calls[3][1], { startedAt: start, endedAt: end, status: 'COMPLETED' })
})

test('approval rejects missing or now invalid ends and accepts an explicit valid end', async () => {
  for (const existing of [null, start, earlier]) {
    const a = api(existing)
    assert.equal((await a.review()).status, 409)
    assert.deepEqual(a.calls.map(([name]) => name), ['lock', 'read shift'])
  }
  const a = api(null, end)
  assert.equal((await a.review()).status, 200)
  assert.equal(a.calls.find(([name]) => name === 'update shift')?.[1].endedAt, end)
  assert.equal((await api(end, earlier).review()).status, 409)
  assert.equal((await api(null).review('REJECTED')).status, 200)
})

test('direct owner edits cannot remove the end or leave an end-less shift', async () => {
  const a = api(end)
  assert.equal((await a.edit()).status, 200)
  assert.deepEqual(a.calls.find(([name]) => name === 'update shift')?.[1], { startedAt: start, endedAt: end, status: 'COMPLETED' })
  assert.equal((await api(null).edit()).status, 400)
})

test('review UI displays the effective end with a retained-end label', () => {
  const ui = readFileSync('app/timesheet/TimesheetClient.tsx', 'utf8')
  assert.match(ui, /effectiveCorrectionEnd<string>\(c.requestedEnd, c.shift.endedAt\)/)
  assert.match(ui, /formatTimeInTz\(effectiveEnd, timezone\).*keeps recorded end/)
})
