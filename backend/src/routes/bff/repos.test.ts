import { describe, it, expect, beforeEach, afterEach, mock } from 'bun:test'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { migrate } from '../../db/migration-runner'
import { allMigrations } from '../../db/migrations'
import { createBffRepoRoutes } from './repos'
import { createProjectAgentSide } from '../../services/repo/agent-side'
import { createRepo, getRepoById } from '../../db/queries'
import { createStubOpenCodeClient } from '../../../test/helpers/stub-opencode-client'
import type { GitAuthService } from '../../services/git-auth'
import type { OpenCodeClient } from '../../services/opencode/client'
import { getReposPath, getUserWorkspacePath } from '@opencode-manager/shared/config/env'
import path from 'path'

/**
 * The projects family, behind the layer.
 *
 * The doors moved here, so the tests moved with them: the answers come back
 * under the name of what they are, and the refusals say which kind of
 * refusal they are.
 */

let workspaceRoot = ''
let previousWorkspacePath: string | undefined

beforeEach(() => {
  workspaceRoot = mkdtempSync(path.join(tmpdir(), 'ocm-bff-repos-'))
  previousWorkspacePath = process.env.WORKSPACE_PATH
  process.env.WORKSPACE_PATH = workspaceRoot

  mock.module('../../services/project-id-resolver', () => ({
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
 * The layer refuses a request it cannot attribute, so every app here answers
 * for a person. The administrator's tenant roots are the whole workspace,
 * which is what the sibling list is measured against.
 */
const SIGNED_IN_ADMIN = { id: 'admin-test', role: 'admin' as const, username: 'admin' }

function createTestApp(
  db: Database,
  openCodeClient: OpenCodeClient = createStubOpenCodeClient({
    getJson: mock(async () => []) as any,
  }),
  user: { id: string; role: 'admin' | 'user'; username: string | null } = SIGNED_IN_ADMIN,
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
  app.use('*', async (c, next) => {
    (c as unknown as { set: (key: string, value: unknown) => void }).set('user', user)
    await next()
  })
  app.route('/api/bff/repos', createBffRepoRoutes(
    db,
    stubGitAuthService,
    scheduleService,
    createProjectAgentSide(db, openCodeClient),
  ))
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

describe('GET /api/bff/repos/:id/siblings', () => {
  let db: Database
  let app: Hono

  const asAdmin = (appDb: Database, client?: OpenCodeClient): Hono => createTestApp(
    appDb,
    client ?? createStubOpenCodeClient({ getJson: mock(async () => []) as any }),
    SIGNED_IN_ADMIN,
  )

  beforeEach(() => {
    db = createTestDb()
    app = asAdmin(db)
  })

  afterEach(() => {
    db.close()
  })

  it('returns siblings including self with currentBranch', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: ((path: string) => Promise.resolve(
        path.includes('repo-unrelated') ? 'commit-B' : 'commit-A'
      )) as any,
      isGitMainCheckout: (() => Promise.resolve(false)) as any,
    }))

    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    createRepo(db, { localPath: 'repo-b', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    createRepo(db, { localPath: 'repo-c', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    createRepo(db, { localPath: 'repo-unrelated', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    // The listing comes back under the name of what it is, like everything
    // else in this layer - and the server checks its own answer against its
    // own shape before it leaves.
    const data = await res.json() as { siblings: Array<{ id: number; currentBranch?: string }> }
    expect(data.siblings).toHaveLength(3)
    expect(data.siblings.map((d) => d.id).sort((a, b) => a - b)).toEqual([1, 2, 3])
  })

  it('includes OpenCode workspaces that are not manager repo rows', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: (() => Promise.resolve('commit-A')) as any,
      isGitMainCheckout: (() => Promise.resolve(false)) as any,
    }))

    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    // Inside the caller's own tenant. The sibling list is measured against the
    // caller's tenant scope - the administrator's project surface is narrowed
    // like anybody else's - so a worktree directory outside it is not a
    // sibling of their project. The directory has to exist: the canonicaliser
    // resolves symlinks and a missing one throws.
    const workspaceDir = path.join(getUserWorkspacePath('admin'), 'plugin-workspace')
    mkdirSync(workspaceDir, { recursive: true })
    app = asAdmin(db, createStubOpenCodeClient({
      getJson: mock(async () => ([{
        id: 'wrk_test',
        type: 'worktree',
        name: 'plugin-workspace',
        branch: 'plugin-branch',
        directory: workspaceDir,
        projectID: 'commit-A',
      }])) as any,
    }))

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    const data = await res.json() as { siblings: Array<{ id: number; workspaceId?: string; currentBranch?: string }> }
    expect(data.siblings).toHaveLength(2)
    expect(data.siblings[1]).toMatchObject({
      id: -1,
      workspaceId: 'wrk_test',
      currentBranch: 'plugin-branch',
    })
  })

  it('deduplicates OpenCode workspaces with the same directory', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: (() => Promise.resolve('commit-A')) as any,
      isGitMainCheckout: (() => Promise.resolve(false)) as any,
    }))

    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const duplicateDir = path.join(getUserWorkspacePath('admin'), 'duplicate-workspace')
    mkdirSync(duplicateDir, { recursive: true })
    app = asAdmin(db, createStubOpenCodeClient({
      getJson: mock(async () => ([
        {
          id: 'wrk_first',
          type: 'worktree',
          name: 'duplicate-workspace',
          branch: 'duplicate-branch',
          directory: duplicateDir,
          projectID: 'commit-A',
        },
        {
          id: 'wrk_second',
          type: 'worktree',
          name: 'duplicate-workspace',
          branch: 'duplicate-branch',
          directory: `${duplicateDir}/`,
          projectID: 'commit-A',
        },
      ])) as any,
    }))

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    const data = await res.json() as { siblings: Array<{ workspaceId?: string }> }
    expect(data.siblings.filter((entry) => entry.workspaceId)).toHaveLength(1)
    expect(data.siblings.some((entry) => entry.workspaceId === 'wrk_first')).toBe(true)
  })

  it('excludes a workspace pointing at the repo directory so it cannot be deleted', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: (() => Promise.resolve('commit-A')) as any,
      isGitMainCheckout: (() => Promise.resolve(false)) as any,
    }))

    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    const repoDirectory = path.join(getReposPath(), 'repo-a')
    app = asAdmin(db, createStubOpenCodeClient({
      getJson: mock(async () => ([{
        id: 'wrk_self',
        type: 'worktree',
        name: 'self-workspace',
        branch: 'main',
        directory: `${repoDirectory}/`,
        projectID: 'commit-A',
      }])) as any,
    }))

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    const data = await res.json() as { siblings: Array<{ id: number; workspaceId?: string }> }
    expect(data.siblings).toHaveLength(1)
    expect(data.siblings.some((d) => d.workspaceId === 'wrk_self')).toBe(false)
  })

  it('excludes a workspace that is a git main checkout so the main repo cannot be deleted', async () => {
    // Both directories are inside the caller's tenant on purpose: the scope
    // check happens before the git check, so a directory outside the scope
    // would be dropped by the wrong rule and this case would stop testing
    // what it says it tests.
    const mainCheckout = path.join(getUserWorkspacePath('admin'), 'main-repo')
    const featureWorktree = path.join(getUserWorkspacePath('admin'), 'worktrees', 'feature-x')
    mkdirSync(mainCheckout, { recursive: true })
    mkdirSync(featureWorktree, { recursive: true })

    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: (() => Promise.resolve('commit-A')) as any,
      isGitMainCheckout: ((dir: string) =>
        Promise.resolve(dir === mainCheckout)) as any,
    }))

    createRepo(db, { localPath: 'repo-wt', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    app = asAdmin(db, createStubOpenCodeClient({
      getJson: mock(async () => ([
        {
          id: 'wrk_main',
          type: 'worktree',
          name: 'main-checkout',
          branch: 'dev',
          directory: mainCheckout,
          projectID: 'commit-A',
        },
        {
          id: 'wrk_linked',
          type: 'worktree',
          name: 'feature',
          branch: 'feature/x',
          directory: featureWorktree,
          projectID: 'commit-A',
        },
      ])) as any,
    }))

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    const data = await res.json() as { siblings: Array<{ workspaceId?: string }> }
    expect(data.siblings.some((d) => d.workspaceId === 'wrk_main')).toBe(false)
    expect(data.siblings.some((d) => d.workspaceId === 'wrk_linked')).toBe(true)
  })

  it('excludes repos with non-matching projectID', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: ((path: string) => Promise.resolve(
        path.includes('repo-only') ? 'commit-X' : 'commit-Y'
      )) as any,
      isGitMainCheckout: (() => Promise.resolve(false)) as any,
    }))

    createRepo(db, { localPath: 'repo-only', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    createRepo(db, { localPath: 'repo-other', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    const data = await res.json() as { siblings: Array<{ id: number }> }
    expect(data.siblings).toHaveLength(1)
    expect(data.siblings[0]!.id).toBe(1)
  })

  it('returns empty when target has no projectID', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: (() => null) as any,
    }))

    createRepo(db, { localPath: 'repo-no-project', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    const data = await res.json() as { siblings: unknown[] }
    expect(data.siblings).toEqual([])
  })

  it('returns empty when target cloneStatus !== ready', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: (() => 'commit-A') as any,
      isGitMainCheckout: (() => Promise.resolve(false)) as any,
    }))

    createRepo(db, { localPath: 'repo-cloning', defaultBranch: 'main', cloneStatus: 'cloning', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(200)
    const data = await res.json() as { siblings: unknown[] }
    expect(data.siblings).toEqual([])
  })

  it('answers 404 for a project that is not there', async () => {
    mock.module('../../services/project-id-resolver', () => ({
      resolveProjectId: (() => 'commit-A') as any,
      isGitMainCheckout: (() => Promise.resolve(false)) as any,
    }))

    const res = await app.request('/api/bff/repos/9999/siblings')

    // Was `200 []`. The refusal now happens before the listing, and a row
    // that is not there is not one anybody owns, so it answers 404. That is
    // the point of the change: `[]` used to come back both for "no such
    // project" and for "a project you may not see", which is exactly the
    // pair a caller should not be able to tell apart.
    expect(res.status).toBe(404)
    const data = await res.json() as { error: { code: string; message: string } }
    expect(data.error.code).toBe('not_found')
    expect(data.error.message).toBe('No project is known under id 9999')
  })

  it('answers 400 for an id that is not a number', async () => {
    const res = await app.request('/api/bff/repos/abc/siblings')
    expect(res.status).toBe(400)
    const data = await res.json() as { error: { code: string; message: string } }
    expect(data.error.message).toBe('The project id must be a number')
  })

  it('answers 500 when listing siblings throws', async () => {
    const res = await asAdmin(createThrowingDb()).request('/api/bff/repos/1/siblings')
    expect(res.status).toBe(500)
  })
})

describe('PATCH /api/bff/repos/:id', () => {
  let db: Database
  let app: Hono

  beforeEach(() => {
    db = createTestDb()
    app = createTestApp(db)
  })

  afterEach(() => {
    db.close()
  })

  it('sets a custom name on a ready repo', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos/1', { method: 'PATCH', body: JSON.stringify({ name: 'My Fork' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(200)
    const data = await res.json() as { repo: { name?: string } }
    expect(data.repo.name).toBe('My Fork')

    const stored = getRepoById(db, 1)
    expect(stored?.name).toBe('My Fork')
  })

  it('clears a custom name (reverts to derived)', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })
    await app.request('/api/bff/repos/1', { method: 'PATCH', body: JSON.stringify({ name: 'My Fork' }), headers: { 'Content-Type': 'application/json' } })

    const res = await app.request('/api/bff/repos/1', { method: 'PATCH', body: JSON.stringify({ name: '' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(200)
    const data = await res.json() as { repo: { name?: string } }
    expect(data.repo.name).toBeUndefined()

    const stored = getRepoById(db, 1)
    expect(stored?.name).toBeUndefined()
  })

  it('trims whitespace from the name', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos/1', { method: 'PATCH', body: JSON.stringify({ name: '  Spaced  ' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(200)
    const data = await res.json() as { repo: { name?: string } }
    expect(data.repo.name).toBe('Spaced')
  })

  it('answers 404 for a project that is not there', async () => {
    const res = await app.request('/api/bff/repos/999999', { method: 'PATCH', body: JSON.stringify({ name: 'Test' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(404)
    const data = await res.json() as { error: { message: string } }
    expect(data.error.message).toBe('No project is known under id 999999')
  })

  it('refuses to rename the assistant project', async () => {
    const res = await app.request('/api/bff/repos/0', { method: 'PATCH', body: JSON.stringify({ name: 'Test' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(403)
    const data = await res.json() as { error: { code: string; message: string } }
    expect(data.error.code).toBe('forbidden')
    expect(data.error.message).toBe('The assistant project cannot be changed')
  })

  it('answers 400 for name exceeding 100 characters', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const longName = 'a'.repeat(101)
    const res = await app.request('/api/bff/repos/1', { method: 'PATCH', body: JSON.stringify({ name: longName }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(400)
  })

  it('answers 400 for a non-numeric project id', async () => {
    const res = await app.request('/api/bff/repos/abc', { method: 'PATCH', body: JSON.stringify({ name: 'new-name' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(400)
    const data = await res.json() as { error: { message: string } }
    expect(data.error.message).toBe('The project id must be a number')
  })

  it('answers 400 for an invalid body', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos/1', { method: 'PATCH', body: JSON.stringify({}), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(400)
  })

  it('answers 500 when reading the repo throws', async () => {
    const res = await createTestApp(createThrowingDb()).request('/api/bff/repos/1', { method: 'PATCH', body: JSON.stringify({ name: 'new-name' }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(500)
  })
})

describe('GET /api/bff/repos', () => {
  let db: Database
  let app: Hono

  beforeEach(() => {
    db = createTestDb()
    app = createTestApp(db)
  })

  afterEach(() => {
    db.close()
  })

  it('comes back under the name of what it is, not as a bare array', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const res = await app.request('/api/bff/repos')
    expect(res.status).toBe(200)
    const data = await res.json() as { repos: Array<{ id: number }> }
    expect(Array.isArray(data.repos)).toBe(true)
    expect(data.repos).toHaveLength(1)
    expect(data.repos[0]!.id).toBe(1)
  })

  it('refuses a request it cannot attribute', async () => {
    createRepo(db, { localPath: 'repo-a', defaultBranch: 'main', cloneStatus: 'ready', clonedAt: Date.now(), isLocal: true })

    const anonymous = new Hono()
    anonymous.route('/api/bff/repos', createBffRepoRoutes(
      db,
      stubGitAuthService,
      { prepareRepoDelete: () => {} } as any,
      createProjectAgentSide(db, createStubOpenCodeClient({ getJson: mock(async () => []) as any })),
    ))

    const res = await anonymous.request('/api/bff/repos')
    expect(res.status).toBe(403)
    const data = await res.json() as { error: { message: string } }
    expect(data.error.message).toBe('Only a signed-in person may do this')
  })
})
