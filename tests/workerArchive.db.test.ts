import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Opt in with a migrated, disposable Postgres database on localhost.
const testDb = process.env.WORKER_ARCHIVE_TEST_DATABASE_URL

test('worker archive/restore preserves attribution and revokes both forms of session', { skip: !testDb }, async () => {
  const url = new URL(testDb!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  assert.equal(url.pathname, '/worker_archive_test')
  process.env.DATABASE_URL = testDb
  const { prisma } = await import('../lib/prisma')
  const { changeWorkerArchive } = await import('../lib/workerArchive')
  const { issuePinSession, hashPinSession, lockWorker } = await import('../lib/workerPinSession')
  const id = randomUUID()
  const org = await prisma.organization.create({ data: { name: 'Archive Test', slug: id } })
  const other = await prisma.organization.create({ data: { name: 'Other Test', slug: id + '-other' } })
  const actor = { id: 'operator', role: 'OWNER', organizationId: org.id }
  try {
    const target = await prisma.worker.create({ data: { organizationId: org.id, name: 'Test worker', pin: '0123', role: 'SUPERVISOR' } })
    const owner = await prisma.worker.create({ data: { organizationId: org.id, name: 'Test owner', pin: '0124', role: 'OWNER' } })
    const user = await prisma.user.create({ data: { organizationId: org.id, role: 'SUPERVISOR', workerId: target.id, workerPin: target.pin } })
    const authSession = await prisma.session.create({ data: { userId: user.id, sessionToken: id, expires: new Date(Date.now() + 60000) } })
    const pinSession = await prisma.$transaction(tx => issuePinSession(tx, target.id))
    const archive = { kind: 'archive' } as const
    const restore = (pin: unknown) => ({ kind: 'restore', pin } as const)

    assert.equal((await changeWorkerArchive({ ...actor, role: 'SUPERVISOR' }, target.id, archive)).status, 403)
    assert.equal((await changeWorkerArchive({ ...actor, organizationId: other.id }, target.id, archive)).status, 404)
    assert.equal((await changeWorkerArchive({ ...actor, workerId: target.id }, target.id, archive)).status, 403)
    assert.equal((await changeWorkerArchive(actor, owner.id, archive)).status, 403)
    await prisma.user.update({ where: { id: user.id }, data: { role: 'OWNER' } })
    assert.equal((await changeWorkerArchive(actor, target.id, archive)).status, 403)
    await prisma.user.update({ where: { id: user.id }, data: { role: 'SUPERVISOR' } })

    // Simulate clock-in winning the shared lock and committing before archive can proceed.
    let signal!: () => void
    const locked = new Promise<void>(resolve => { signal = resolve })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const clockIn = prisma.$transaction(async tx => {
      await lockWorker(tx, target.id)
      signal()
      await gate
      return tx.shift.create({ data: { workerId: target.id } })
    })
    await locked
    const archiveWhileActive = changeWorkerArchive(actor, target.id, archive)
    release()
    const shift = await clockIn
    assert.equal((await archiveWhileActive).status, 409)
    assert.equal(await prisma.workerPinSession.count({ where: { workerId: target.id } }), 1)
    await prisma.shift.update({ where: { id: shift.id }, data: { status: 'COMPLETED', endedAt: new Date() } })
    const reminder = await prisma.reminder.create({ data: { organizationId: org.id, message: 'Test', intervalMinutes: 5 } })
    const assignment = await prisma.workerReminder.create({ data: { workerId: target.id, reminderId: reminder.id } })
    const recipe = await prisma.recipe.create({ data: { name: 'Test recipe', organizationId: org.id } })
    const batch = await prisma.batch.create({ data: { name: 'Test batch', recipeId: recipe.id, organizationId: org.id } })
    const message = await prisma.batchMessage.create({ data: { workerId: target.id, batchId: batch.id, message: 'Test activity' } })

    assert.equal((await changeWorkerArchive(actor, target.id, archive)).status, 200)
    assert.equal((await changeWorkerArchive(actor, target.id, archive)).status, 409)
    assert.equal(await prisma.worker.findUnique({ where: { pin: '0123', archivedAt: null } }), null)
    assert.equal(await prisma.worker.count({ where: { organizationId: org.id, archivedAt: null } }), 1)
    assert.equal(await prisma.workerPinSession.findUnique({ where: { tokenHash: hashPinSession(pinSession.token) } }), null)
    assert.equal(await prisma.session.findUnique({ where: { id: authSession.id } }), null)
    assert.equal((await prisma.shift.findUniqueOrThrow({ where: { id: shift.id } })).workerId, target.id)
    assert.equal((await prisma.batchMessage.findUniqueOrThrow({ where: { id: message.id }, include: { worker: true } })).worker.name, target.name)
    assert.equal((await prisma.workerReminder.findUniqueOrThrow({ where: { id: assignment.id } })).workerId, target.id)

    assert.equal((await changeWorkerArchive(actor, target.id, restore(1234))).status, 400)
    assert.equal((await changeWorkerArchive(actor, target.id, restore('0123'))).status, 400)
    assert.equal((await changeWorkerArchive(actor, target.id, restore('0124'))).status, 409)
    assert.equal((await changeWorkerArchive(actor, target.id, restore('0125'))).status, 200)
    assert.equal((await prisma.worker.findUniqueOrThrow({ where: { pin: '0125', archivedAt: null } })).id, target.id)
    assert.equal(await prisma.worker.findUnique({ where: { pin: '0123' } }), null)
    assert.equal(await prisma.workerPinSession.count({ where: { workerId: target.id } }), 0)
    assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0)
    const fresh = await prisma.$transaction(tx => issuePinSession(tx, target.id))
    assert.notEqual(fresh.token, pinSession.token)
  } finally {
    await prisma.user.deleteMany({ where: { organizationId: org.id } })
    await prisma.batch.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.deleteMany({ where: { id: { in: [org.id, other.id] } } })
    await prisma.$disconnect()
  }
})
