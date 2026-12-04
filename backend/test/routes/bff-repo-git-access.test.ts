import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { join } from 'node:path'
import { migrate } from '../../src/db/migration-runner'
import { allMigrations } from '../../src/db/migrations'
import { createRepo } from '../../src/db/queries'
import { createBffRepoGitRoutes } from '../../src/routes/bff/repo-git'
import type { GitAuthService } from '../../src/services/git-auth'

/**
 * Who the git family refuses.
 *
 * The doors moved into the layer, and the layer carries its own access rule:
 * `projectOf` resolves the project through `resolveRepo` and narrows it with
 * `canAccessRepo`, and it answers "not there" and "not yours" with one sentence
 * and one status - because a status that told the two apart would let anybody
 * sweep the numbers and learn which projects are on this server.
 *
 * `POST /git-status-batch` does not sit under a project's number, so it narrows
 * by hand: a request it cannot place on a person is refused rather than answered
 * with everything, and an id the caller may not have is simply absent from the
 * answer - a batch is precisely the shape that sweeps ids, so the answer must not
 * be an oracle for which projects exist.
 *
 * These run the real `resolveRepo` and the real `canAccessRepo` against a real
 * database, and they stand a spy in for git so that "the handler was never
 * entered" is something a test can say.
 */

vi.mock('../../src/utils/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const gitCall = vi.hoisted(() => vi.fn())

vi.mock('../../src/services/git/GitService', () => {
  const method = (name: string) => (...args: unknown[]) => {
    gitCall(name, ...args)
    if (name === 'getStatus') return Promise.resolve(statusFor(args[0] as number))
    return Promise.resolve(undefined)
  }

  return {
    GitService: class {
      getStatus = method('getStatus')
      getDiff = method('getDiff')
      getFullDiff = method('getFullDiff')
      fetch = method('fetch')
      pull = method('pull')
      commit = method('commit')
      push = method('push')
      stageFiles = method('stageFiles')
      unstageFiles = method('unstageFiles')
      discardChanges = method('discardChanges')
      getCommitDetails = method('getCommitDetails')
      getCommitDiff = method('getCommitDiff')
      getLog = method('getLog')
      resetToCommit = method('resetToCommit')
      getBranches = method('getBranches')
      getBranchStatus = method('getBranchStatus')
    },
  }
})

vi.mock('../../src/utils/process', () => ({
  executeCommand: vi.fn().mockResolvedValue(''),
  execWithTimeout: vi.fn().mockResolvedValue({ output: '', timedOut: false }),
  spawnWithTimeout: vi.fn().mockReturnValue({ output: '', timedOut: false }),
}))

vi.mock('@opencode-manager/shared/config/env', () => ({
  getReposPath: vi.fn(() => '/tmp/ocm-git-access/repos'),
  getWorkspacePath: vi.fn(() => '/tmp/ocm-git-access'),
  getUserWorkspacePath: vi.fn((u: string) => `/tmp/ocm-git-access/${u}`),
  getUserSettingPath: vi.fn((u: string) => `/tmp/ocm-git-access/${u}/setting`),
  getDatabasePath: vi.fn(() => ':memory:'),
  ENV: {
    SERVER: { PORT: 5003, HOST: '0.0.0.0', NODE_ENV: 'test' },
    WORKSPACE: { BASE_PATH: '/tmp/ocm-git-access', REPOS_DIR: 'repos' },
  },
}))

const gitAuth = { getGitEnvironment: vi.fn().mockReturnValue({}) } as unknown as GitAuthService

let db: Database

/** What git says about a project. A test that wants one unreadable says so. */
let statusFor: (repoId: number) => unknown = () => ({
  branch: 'main',
  ahead: 0,
  behind: 0,
  files: [],
  hasChanges: false,
})

function addRepo(userId: string, name: string): number {
  return createRepo(db, {
    repoUrl: `https://github.com/${userId}/${name}.git`,
    localPath: name,
    sourcePath: join('/tmp/ocm-git-access', userId, name),
    branch: 'main',
    defaultBranch: 'main',
    cloneStatus: 'ready',
    clonedAt: 1,
    userId,
  } as never).id
}

/** The routes as the server mounts them: behind a session that names a person. */
function appAs(user: { id: string; role: 'admin' | 'user'; username: string } | null): Hono {
  const app = new Hono()
  if (user) {
    app.use('*', async (c, next) => {
      ;(c as unknown as { set: (k: string, v: unknown) => void }).set('user', user)
      await next()
    })
  }
  app.route('/api/bff/repos', createBffRepoGitRoutes(db, gitAuth))
  return app
}

async function batch(app: Hono, repoIds: number[]): Promise<Response> {
  return app.request('/api/bff/repos/git-status-batch', {
    method: 'POST',
    headers: { 'Content-type': 'application/json' },
    body: JSON.stringify({ repoIds }),
  })
}

interface Door {
  method: 'GET' | 'POST'
  path: string
  body?: (repoId: number) => unknown
}

/**
 * Every door that sits under a project's number. The refusals are answered
 * before the body or the query is read, so the bodies here are only what a
 * caller would have sent.
 */
const projectDoors: Door[] = [
  { method: 'GET', path: '/:id/git/status' },
  { method: 'GET', path: '/:id/git/diff?path=file.ts' },
  { method: 'GET', path: '/:id/git/diff-full?path=file.ts' },
  { method: 'POST', path: '/:id/git/fetch' },
  { method: 'POST', path: '/:id/git/pull' },
  { method: 'POST', path: '/:id/git/commit', body: () => ({ message: 'Test' }) },
  { method: 'POST', path: '/:id/git/push', body: () => ({}) },
  { method: 'POST', path: '/:id/git/stage', body: () => ({ paths: ['file1.ts'] }) },
  { method: 'POST', path: '/:id/git/unstage', body: () => ({ paths: ['file1.ts'] }) },
  { method: 'POST', path: '/:id/git/discard', body: () => ({ paths: ['file1.ts'] }) },
  { method: 'GET', path: '/:id/git/commit/:hash' },
  { method: 'GET', path: '/:id/git/commit/:hash/diff?path=file.ts' },
  { method: 'GET', path: '/:id/git/log' },
  { method: 'POST', path: '/:id/git/reset', body: () => ({ commitHash: 'abc123' }) },
  { method: 'GET', path: '/:id/git/branches' },
]

/** The sixteenth door. It names projects in its body rather than in its path. */
const batchDoor: Door = {
  method: 'POST',
  path: '/git-status-batch',
  body: (repoId) => ({ repoIds: [repoId] }),
}

async function call(app: Hono, door: Door, repoId: number): Promise<Response> {
  const path = door.path.replace(':id', String(repoId)).replace(':hash', 'abc123')
  return app.request(`/api/bff/repos${path}`, {
    method: door.method,
    headers: { 'content-type': 'application/json' },
    body: door.method === 'POST' ? JSON.stringify(door.body ? door.body(repoId) : {}) : undefined,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  statusFor = () => ({ branch: 'main', ahead: 0, behind: 0, files: [], hasChanges: false })
  db = new Database(':memory:')
  migrate(db, allMigrations)
})

describe('POST /git-status-batch', () => {
  it('does not describe another tenant\'s repository', async () => {
    const theirs = addRepo('u-mira', 'secret')
    const sam = { id: 'u-sam', role: 'user' as const, username: 'sam' }

    const res = await batch(appAs(sam), [theirs])

    expect(res.status).toBe(200)
    const body = await res.json() as { statuses: Record<string, unknown>; unreadable: number[] }
    // Absent from both halves: a project the caller may not have is not a
    // project this answer says anything about, and naming it in `unreadable`
    // would be the same oracle with different words.
    expect(body.statuses).toEqual({})
    expect(body.unreadable).toEqual([])
  })

  it('answers with only the caller\'s own repository in a mixed batch', async () => {
    const theirs = addRepo('u-mira', 'secret')
    const mine = addRepo('u-sam', 'mine')
    const sam = { id: 'u-sam', role: 'user' as const, username: 'sam' }

    const res = await batch(appAs(sam), [theirs, mine])

    expect(res.status).toBe(200)
    const body = await res.json() as { statuses: Record<string, unknown>; unreadable: number[] }
    // The batch endpoint's whole purpose is refusing some of what was asked
    // for, so the refusals are visible in the shape of the answer.
    expect(Object.keys(body.statuses)).toEqual([String(mine)])
    expect(body.unreadable).toEqual([])
  })

  it('refuses a request it cannot place on a person, rather than serving every id', async () => {
    const repoId = addRepo('u-mira', 'secret')

    const res = await batch(appAs(null), [repoId])

    expect(res.status).toBe(403)
    const body = await res.json() as { error: { code: string; message: string } }
    expect(body.error.code).toBe('forbidden')
    expect(body.error.message).toBe('Only a signed-in person may do this')
    expect(gitCall).not.toHaveBeenCalled()
  })

  it('still sweeps ids for an ordinary user without widening the answer', async () => {
    // A batch is the shape that probes ids, so a wide one must come back
    // narrowed rather than refused - the check is per id, not per request.
    const ids = [addRepo('u-mira', 'a'), addRepo('u-mira', 'b'), addRepo('u-mira', 'c')]
    const sam = { id: 'u-sam', role: 'user' as const, username: 'sam' }

    const res = await batch(appAs(sam), ids)

    expect(res.status).toBe(200)
    const body = await res.json() as { statuses: Record<string, unknown>; unreadable: number[] }
    expect(body.statuses).toEqual({})
    expect(body.unreadable).toEqual([])
  })

  it('names the project whose status git could not read', async () => {
    // A project that is not in the map is a project this answer says nothing
    // about, and "git failed on this one" is not "nothing changed here" - so
    // the one that failed is named rather than left to look clean.
    const mine = addRepo('u-sam', 'mine')
    const broken = addRepo('u-sam', 'broken')
    const sam = { id: 'u-sam', role: 'user' as const, username: 'sam' }
    statusFor = (repoId) => {
      if (repoId === broken) throw new Error('Git operation failed')
      return { branch: 'main', ahead: 0, behind: 0, files: [], hasChanges: false }
    }

    const res = await batch(appAs(sam), [mine, broken])

    expect(res.status).toBe(200)
    const body = await res.json() as { statuses: Record<string, unknown>; unreadable: number[] }
    expect(Object.keys(body.statuses)).toEqual([String(mine)])
    expect(body.unreadable).toEqual([broken])
  })
})

describe('the layer answers "not there" for a project the caller may not have', () => {
  for (const door of projectDoors) {
    it(`${door.method} ${door.path} refuses another tenant's repository`, async () => {
      const theirs = addRepo('u-mira', 'secret')
      const sam = { id: 'u-sam', role: 'user' as const, username: 'sam' }

      const res = await call(appAs(sam), door, theirs)

      expect(res.status).toBe(404)
      const body = await res.json() as { error: { code: string; message: string } }
      expect(body.error.code).toBe('not_found')
      // The same sentence as "it is not there", on purpose.
      expect(body.error.message).toBe(`No project is known under id ${theirs}`)
      // The point is that the handler was never entered.
      expect(gitCall).not.toHaveBeenCalled()
    })
  }
})

describe('the layer refuses a request it cannot place on a person', () => {
  for (const door of [...projectDoors, batchDoor]) {
    it(`${door.method} ${door.path} refuses a request with nobody behind it`, async () => {
      const theirs = addRepo('u-mira', 'secret')

      const res = await call(appAs(null), door, theirs)

      expect(res.status).toBe(403)
      const body = await res.json() as { error: { code: string; message: string } }
      expect(body.error.code).toBe('forbidden')
      expect(body.error.message).toBe('Only a signed-in person may do this')
      expect(gitCall).not.toHaveBeenCalled()
    })
  }
})

describe('the layer still serves the owner', () => {
  it('asks git about the caller\'s own project', async () => {
    const mine = addRepo('u-sam', 'mine')
    const sam = { id: 'u-sam', role: 'user' as const, username: 'sam' }

    const res = await appAs(sam).request(`/api/bff/repos/${mine}/git/status`)

    expect(res.status).toBe(200)
    expect(gitCall).toHaveBeenCalled()
  })
})
