import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const source = (path: string) => readFileSync(path, 'utf8')

test('sign-in only offers organization PINs, including old login links', () => {
  assert.doesNotMatch(source('app/page.tsx'), /email|google|href="\/login"/i)
  for (const page of ['login', 'login/verify']) {
    assert.match(source(`app/${page}/page.tsx`), /redirect\('\/'\)/)
  }
  assert.equal(existsSync('app/api/auth/[...nextauth]/route.ts'), false)
  for (const file of ['lib/session.ts', 'lib/auth.ts']) {
    assert.doesNotMatch(source(file), /getServerSession|next-auth/)
  }
})

test('worker invites use the same PIN session as organization login', () => {
  assert.doesNotMatch(source('app/join/[slug]/page.tsx'), /document\.cookie|sessionToken/)
  assert.match(source('app/api/organizations/join/route.ts'), /export \{ POST \} from '@\/app\/api\/auth\/login\/route'/)
})
