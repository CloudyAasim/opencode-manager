import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { migrate } from '../db/migration-runner'
import { allMigrations } from '../db/migrations'
import { createRepoRoutes } from './repos'
import { createRepo } from '../db/queries'
import { createStubOpenCodeClient } from '../../test/helpers/stub-opencode-client'
import type { GitAuthService } from '../services/git-auth'
import type { OpenCodeClient } from '../services/opencode/client'
import path from 'path'

/**
 * A workspace of this process's own.
 *
 * The paths under the workspace are what the access scope measures against,
 * and the scope is resolved from the session, so the test has to point the
 * workspace somewhere it can write. A temporary directory keeps the suite
 * from leaving directories in a real workspace.
 */
let workspaceRoot = ''
let previousWorkspacePath: string | undefined

beforeEach(() => {
  workspaceRoot = mkdtempSync(path.join(tmpdir(), 'ocm-repos-'))
  previousWorkspacePath = process.env.WORKSPACE_PATH
  process.env.WORKSPACE_PATH = workspaceRoot

  mock.module('../services/project-id-resolver', () => ({
    resolveProjectId: (() => null) as any,
    isGitMainCheckout: (() => Promise.resolve(false)) as any,
  }))
})

afterEach(() => {
  mock.restore()
  if (previousWorkspacePath === undefined) {
    delete process.env.WORKSPACE_PATH
  } else {
    process.env.WORKSPACE_PATH = previousWorkspacePath
  }
  rmSync(workspaceRoot, { recursive: true, force: true })
})

const stubGitAuthService = {
  getGitEnvironment: () => ({}),
  getGitCredentials: async () => [],
} as unknown as GitAuthService

/**
 * Who these requests are from.
 *
 * The session middleware that sets `user` in production is not mounted here,
 * and the remaining describes assert against what these routes do with no
 * principal on the context - so the caller is a parameter rather than a
 * blanket default, because giving them one changes answers that have nothing
 * to do with this change.
 *
 * The projects family - the listing, the rename, the sibling list - moved
 * behind the layer with its own tests, in `bff/repos.test.ts`.
 */

function createTestApp(
  db: Database,
  openCodeClient: OpenCodeClient = createStubOpenCodeClient({
    getJson: mock(async () => []) as any,
  }),
  user?: { id: string; role: 'admin' | 'user'; username: string | null },
): Hono {
  const app = new Hono()
  const scheduleService = {
    createSchedule: () => {},
    getScheduleById: () => null,
    listSchedules: () => [],
    updateSchedule: () => {},
    deleteSchedule: () => {},
    prepareRepoDelete: () => {},
  } as any
  if (user) {
    app.use('*', async (c, next) => {
      (c as unknown as { set: (key: string, value: unknown) => void }).set('user', user)
      await next()
    })
  }
  app.route('/repos', createRepoRoutes(db, stubGitAuthService, scheduleService, openCodeClient))
  return app
}

function createTestDb(): Database {
  const db = new Database(':memory:')
  migrate(db, allMigrations)
  return db
}

function createThrowingDb(): Database {
  return {
    prepare: () => {
      throw new Error('repo failed')
    },
    query: () => {
      throw new Error('repo failed')
    },
  } as unknown as Database
}

describe('DELETE /api/repos/:id/workspaces/:workspaceId', () => {
  let db: Database
  let captured: { path: string; directory?: string } | null

  beforeEach(() => {
    db = createTestDb()
    captured = null
  })

  afterEach(() => {
    db.close()
  })

  it('forwards workspace delete to OpenCode with repo directory', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const forward = mock(async (req: Parameters<OpenCodeClient['forward']>[0]) => {
      captured = { path: req.path, directory: req.directory }
      return new Response(JSON.stringify({ id: 'wrk_test' }), { status: 200 })
    })
    const app = createTestApp(db, createStubOpenCodeClient({
      forward,
    }))

    const res = await app.request('/repos/1/workspaces/wrk_test', { method: 'DELETE' })

    expect(res.status).toBe(200)
    expect(captured?.path).toBe('/experimental/workspace/wrk_test')
    expect(captured?.directory?.endsWith(path.join('repos', 'repo-a'))).toBe(true)
  })

  it('returns 400 for a non-numeric repo id', async () => {
    const app = createTestApp(db)
    const res = await app.request('/repos/abc/workspaces/wrk_test', { method: 'DELETE' })

    expect(res.status).toBe(400)
  })

  it('returns 404 when the repo is missing or not ready', async () => {
    const app = createTestApp(db)

    const missing = await app.request('/repos/1/workspaces/wrk_test', { method: 'DELETE' })
    expect(missing.status).toBe(404)

    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'cloning', clonedAt: Date.now(), isLocal: true })
    const notReady = await app.request('/repos/1/workspaces/wrk_test', { method: 'DELETE' })
    expect(notReady.status).toBe(404)
  })

  it('returns 400 for an invalid workspace id', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const app = createTestApp(db)
    const res = await app.request('/repos/1/workspaces/bad-id', { method: 'DELETE' })

    expect(res.status).toBe(400)
  })

  it('forwards an upstream error status', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const app = createTestApp(db, createStubOpenCodeClient({
      forward: mock(async () => new Response('bad request', { status: 400 })) as any,
    }))
    const res = await app.request('/repos/1/workspaces/wrk_test', { method: 'DELETE' })

    expect(res.status).toBe(400)
    const data = await res.json() as { error: string }
    expect(data.error).toBe('bad request')
  })

  it('returns 500 when reading the repo throws', async () => {
    const res = await createTestApp(createThrowingDb()).request('/repos/1/workspaces/wrk_test', { method: 'DELETE' })

    expect(res.status).toBe(500)
  })
})

describe('POST /api/repos/:id/workspaces', () => {
  let db: Database
  let captured: { path: string; directory?: string; body?: string } | null

  beforeEach(() => {
    db = createTestDb()
    captured = null
  })

  afterEach(() => {
    db.close()
  })

  it('forwards workspace creation to OpenCode with repo directory', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const forward = mock(async (req: Parameters<OpenCodeClient['forward']>[0]) => {
      captured = { path: req.path, directory: req.directory, body: req.body }
      return new Response(JSON.stringify({ id: 'wrk_test', type: 'worktree', directory: '/tmp/wrk-test' }), { status: 200 })
    })
    const app = createTestApp(db, createStubOpenCodeClient({
      forward,
    }))

    const res = await app.request('/repos/1/workspaces', { method: 'POST' })

    expect(res.status).toBe(200)
    expect(captured?.path).toBe('/experimental/workspace')
    expect(captured?.directory?.endsWith(path.join('repos', 'repo-a'))).toBe(true)
    expect(JSON.parse(captured?.body ?? '{}')).toEqual({ type: 'worktree', branch: null })
    expect(await res.json()).toMatchObject({ id: 'wrk_test', type: 'worktree' })
  })

  it('returns 400 for a non-numeric repo id', async () => {
    const app = createTestApp(db)
    const res = await app.request('/repos/abc/workspaces', { method: 'POST' })

    expect(res.status).toBe(400)
  })

  it('returns 404 when the repo is missing or not ready', async () => {
    const app = createTestApp(db)

    const missing = await app.request('/repos/1/workspaces', { method: 'POST' })
    expect(missing.status).toBe(404)

    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'cloning', clonedAt: Date.now(), isLocal: true })
    const notReady = await app.request('/repos/1/workspaces', { method: 'POST' })
    expect(notReady.status).toBe(404)
  })

  it('forwards an upstream error status', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const app = createTestApp(db, createStubOpenCodeClient({
      forward: mock(async () => new Response('boom', { status: 502 })) as any,
    }))
    const res = await app.request('/repos/1/workspaces', { method: 'POST' })

    expect(res.status).toBe(502)
    const data = await res.json() as { error: string }
    expect(data.error).toBe('boom')
  })

  it('returns 500 when the upstream body is not JSON', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const app = createTestApp(db, createStubOpenCodeClient({
      forward: mock(async () => new Response('not-json', { status: 200 })) as any,
    }))
    const res = await app.request('/repos/1/workspaces', { method: 'POST' })

    expect(res.status).toBe(500)
    const data = await res.json() as { error: string }
    expect(data.error).toBe('Failed to create workspace')
  })

  it('returns success for an empty upstream response body', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const app = createTestApp(db, createStubOpenCodeClient({
      forward: mock(async () => new Response('', { status: 200 })) as any,
    }))
    const res = await app.request('/repos/1/workspaces', { method: 'POST' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
  })
})
