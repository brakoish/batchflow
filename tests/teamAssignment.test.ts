import test from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { readFileSync } from 'node:fs'
import { assignmentSummary } from '../lib/assignmentSummary'

type W = { id: string; name: string; role: string; organizationId: string; archivedAt: Date | null }
const person = (id: string, role = 'WORKER', archived = false): W => ({ id, name: id, role, organizationId: 'org', archivedAt: archived ? new Date() : null })

// Mirrors the reported setup: a saved team that holds an owner and people archived later.
function setup() {
  const workers = [person('amy'), person('ben', 'SUPERVISOR'), person('old', 'WORKER', true), person('boss', 'OWNER'), person('other'), person('oldOther', 'WORKER', true)]
  const team = { id: 'team', name: 'Excelsior', organizationId: 'org', members: ['amy', 'ben', 'old', 'boss'] }
  const source = { id: 'source', recipeId: 'recipe', organizationId: 'org', targetQuantity: 10, productId: null, variationId: null, steps: [], assignments: ['amy', 'ben', 'old'].map(workerId => ({ workerId })) }
  const matches = (w: W, where: any = {}): boolean => Object.entries(where).every(([key, value]: [string, any]) => {
    if (key === 'OR') return value.some((part: any) => matches(w, part))
    if (key === 'workTeamMemberships') return value.some.teamId === team.id && team.members.includes(w.id)
    const actual = (w as any)[key]
    return value && typeof value === 'object' && value.in ? value.in.includes(actual) : actual === value
  })
  const created: any[] = []
  const byId = (id: string) => workers.find(w => w.id === id)!
  const memberRows = (where?: any) => team.members.map(byId).filter(w => matches(w, where?.worker)).map(worker => ({ workerId: worker.id, worker }))
  const prisma: any = {
    recipe: { findMany: async () => [], findUnique: async () => ({ id: 'recipe', baseUnit: 'jars', units: [], steps: [{ id: 'pack', order: 1, name: 'Pack', type: 'COUNT' }] }) },
    product: { findMany: async () => [] },
    worker: { findMany: async ({ where }: any) => workers.filter(w => matches(w, where)), count: async ({ where }: any) => workers.filter(w => matches(w, where)).length },
    workTeam: {
      findMany: async (arg: any) => [{ id: team.id, name: team.name, members: memberRows((arg.select || arg.include).members.where) }],
      findFirst: async () => ({ id: team.id }), update: async () => ({}),
      findUniqueOrThrow: async (arg: any) => ({ id: team.id, name: team.name, members: memberRows(arg.include.members.where) }),
    },
    workTeamMember: {
      deleteMany: async ({ where }: any) => { team.members = team.members.filter(id => !matches(byId(id), where.worker)) },
      createMany: async ({ data }: any) => { for (const row of data) { assert.ok(!team.members.includes(row.workerId), 'duplicate member'); team.members.push(row.workerId) } },
    },
    batch: {
      findMany: async () => [],
      findFirst: async () => ({ ...source, recipe: { products: [] }, product: null }),
      create: async ({ data }: any) => { created.push(data); return { id: 'new' } },
    },
  }
  const session = { id: 'ben', workerId: 'ben', role: 'SUPERVISOR', organizationId: 'org' }
  const load = (path: string) => {
    const exports: any = {}
    const mocks: Record<string, any> = {
      'next/server': { NextResponse: { json: (body: any, options: any = {}) => ({ body, status: options.status || 200 }) } },
      'next/navigation': { redirect: (to: string) => { throw new Error(`redirect ${to}`) } },
      '@/lib/prisma': { prisma },
      '@/lib/session': { getSession: async () => session },
      '@/lib/auth': { requireSupervisorOrOwner: async () => ({ user: session }), requireSession: async () => ({ user: session }) },
      '@/lib/operationalLock': { withOperationalLock: async (_org: string, fn: any) => fn(prisma) },
      '@/lib/assignmentSummary': { assignmentSummary },
      '@/lib/materialUnits': { MATERIAL_WEIGHT_UNITS: ['g'], convertMaterialQuantity: () => null },
      './BatchCreator': { default: 'BatchCreator' }, './ManageBatchClient': { default: 'ManageBatchClient' }, '@/app/components/AppShell': { default: 'AppShell' },
    }
    const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: false } }).outputText
    const React = { createElement: (type: any, props: any, ...children: any[]) => ({ type, props: props || {}, children }) }
    new Function('require', 'exports', 'React', code)((name: string) => mocks[name] || {}, exports, React)
    return exports
  }
  const find = (node: any, type: string): any => !node || typeof node !== 'object' ? null : node.type === type ? node : (node.children || []).map((child: any) => find(child, type)).find(Boolean)
  const post = (body: any) => load('app/api/batches/route.ts').POST({ json: async () => ({ recipeId: 'recipe', name: 'Batch', targetQuantity: 10, ...body }) })
  const assigned = () => (created[0].assignments?.create || []).map((a: any) => a.workerId)
  return { load, find, post, created, assigned, team }
}

test('applying a team that includes an owner or archived person creates the batch', async () => {
  const s = setup()
  const page = await s.load('app/batches/new/page.tsx').default()
  const ids = s.find(page, 'BatchCreator').props.teams[0].members.map((m: any) => m.workerId)
  assert.deepEqual(ids, ['amy', 'ben'])
  const response = await s.post({ workerIds: ids })
  assert.equal(response.status, 200)
  assert.deepEqual(s.assigned(), ['amy', 'ben'])
})

test('the manage page offers the same assignable team members', async () => {
  const s = setup()
  const page = await s.load('app/batches/[id]/manage/page.tsx').default({ params: Promise.resolve({ id: 'source' }), searchParams: Promise.resolve({}) })
  assert.deepEqual(s.find(page, 'ManageBatchClient').props.teams[0].members.map((m: any) => m.workerId), ['amy', 'ben'])
})

test('copying a batch leaves off people archived since, including an archived lead', async () => {
  const s = setup()
  const response = await s.post({ workerIds: ['amy', 'ben', 'old'], leadWorkerId: 'old', sourceBatchId: 'source' })
  assert.equal(response.status, 200)
  assert.deepEqual(s.assigned(), ['amy', 'ben'])
  assert.equal(s.created[0].leadWorkerId, null)
})

test('people who cannot be assigned are still refused', async () => {
  for (const body of [{ workerIds: ['amy', 'boss'] }, { workerIds: ['amy', 'old'] }, { workerIds: ['amy', 'missing'] }, { workerIds: ['amy', 'oldOther'], sourceBatchId: 'source' }]) {
    const s = setup()
    const response = await s.post(body)
    assert.equal(response.status, 400)
    assert.equal(s.created.length, 0)
  }
})

test('a team that includes an owner can still be edited, and the owner and archived members stay', async () => {
  const s = setup()
  const save = (workerIds: string[]) => s.load('app/api/teams/[id]/route.ts').PATCH({ json: async () => ({ name: 'Excelsior', workerIds }) }, { params: Promise.resolve({ id: 'team' }) })
  assert.equal((await save(['amy', 'ben', 'boss', 'other'])).status, 200)
  assert.deepEqual([...s.team.members].sort(), ['amy', 'ben', 'boss', 'old', 'other'])
  assert.equal((await save(['amy', 'oldOther'])).status, 400)
})

test('batches show the team name whether or not archived people and owners are on them', async () => {
  const s = setup()
  const { summarizeBatchAssignments } = s.load('lib/batchAssignmentSummary.ts')
  const batch = (...ids: string[]) => ({ assignments: ids.map(id => ({ worker: { id, name: id } })) })
  const labels = (await summarizeBatchAssignments([batch('amy', 'ben'), batch('amy', 'ben', 'old'), batch('amy', 'old'), batch('amy', 'ben', 'other')], 'org')).map((b: any) => b.assignmentLabel)
  assert.deepEqual(labels, ['Excelsior', 'Excelsior', 'amy, old', 'amy, ben, other'])
})
