import { Hono } from 'hono'
import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest'
import type { Database } from 'bun:sqlite'
import { Readable } from 'stream'
import type { GitAuthService } from '../../src/services/git-auth'
import type { OpenCodeClient } from '../../src/services/opencode/client'
import type { Repo } from '@opencode-manager/shared/types'
import { contentDispositionAttachment } from '@opencode-manager/shared/utils/download'
import { createBffRepoActionRoutes } from '../../src/routes/bff/repo-actions'
import { createProjectAgentSide } from '../../src/services/repo/agent-side'
import { createStubOpenCodeClient } from '../helpers/stub-opencode-client'
import * as db from '../../src/db/queries'
import * as repoService from '../../src/services/repo'
import * as archiveService from '../../src/services/archive'
import { canAccessRepo } from '../../src/auth/ownership'

/**
 * The work surface, behind the layer.
 *
 * The nine doors moved here, so their tests moved with them. What changed is
 * the shape of the answer and where it is mounted:
 *
 * - every answer comes back under the name of what it is - the visit, the
 *   workspace, the project - and not as a bare project or a bare `success`;
 * - a refusal comes back in the layer's envelope, and it says which kind of
 *   refusal it is;
 * - and the project is resolved through `resolveRepo` and narrowed with
 *   `canAccessRepo`, so the test app has to name a person.
 *
 * The behaviour underneath is the manager's - the same services, the same
 * arguments, the same order - so the assertions about what was asked of git,
 * of the archive and of the agent are carried over unchanged. Only the shape
 * of the answer, the mount and the paths changed.
 */

const defaultPrepare = () => ({ get: vi.fn(), all: vi.fn(() => []), run: vi.fn() })

const mockDb = {
  prepare: vi.fn(defaultPrepare),
  exec: vi.fn(),
  close: vi.fn(),
  transaction: vi.fn(),
} as unknown as Database

vi.mock('bun:sqlite', () => ({
  Database: vi.fn(() => mockDb),
}))

vi.mock('../../src/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

// The project is narrowed by hand here - the layer's own `projectOf` asks
// `canAccessRepo` - so these route-behaviour tests stand in an owner who can
// see everything, and the one test that is about somebody else's project
// says so.
vi.mock('../../src/auth/ownership', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/auth/ownership')>()
  return { ...actual, canAccessRepo: vi.fn().mockReturnValue(true) }
})

vi.mock('../../src/db/queries', () => ({
  getRepoById: vi.fn(),
  getRepoGitCredentialId: vi.fn(),
  setRepoGitCredentialId: vi.fn(),
  updateLastAccessed: vi.fn(),
}))

// The layer resolves the project through `resolveRepo` and reads the row
// through `withRepoSettings`. Both answer like the real ones do, so "a project
// the caller may have" is still "a project git is asked about".
vi.mock('../../src/services/repo', () => ({
  resolveRepo: vi.fn((database: unknown, id: number) => db.getRepoById(database as never, id) ?? null),
  withRepoSettings: vi.fn((_database: unknown, repo: Repo) => ({
    ...repo,
    gitCredentialId: db.getRepoGitCredentialId(mockDb, repo.id) ?? undefined,
  })),
  pullRepo: vi.fn(),
  switchBranch: vi.fn(),
  createBranch: vi.fn(),
  getCurrentBranch: vi.fn(),
}))

const mockGetSettings = vi.fn()

vi.mock('../../src/services/settings', () => ({
  SettingsService: vi.fn().mockImplementation(() => ({
    getSettings: mockGetSettings,
  })),
}))

vi.mock('../../src/services/archive', () => ({
  createRepoArchive: vi.fn(),
  getArchiveSize: vi.fn(),
  getArchiveStream: vi.fn(),
  deleteArchive: vi.fn(),
}))

const getRepoByIdMock = db.getRepoById as MockedFunction<typeof db.getRepoById>
const updateLastAccessedMock = db.updateLastAccessed as MockedFunction<typeof db.updateLastAccessed>
const setRepoGitCredentialIdMock = db.setRepoGitCredentialId as MockedFunction<typeof db.setRepoGitCredentialId>
const canAccessRepoMock = canAccessRepo as MockedFunction<typeof canAccessRepo>
const pullRepoMock = repoService.pullRepo as MockedFunction<typeof repoService.pullRepo>
const switchBranchMock = repoService.switchBranch as MockedFunction<typeof repoService.switchBranch>
const createBranchMock = repoService.createBranch as MockedFunction<typeof repoService.createBranch>
const getCurrentBranchMock = repoService.getCurrentBranch as MockedFunction<typeof repoService.getCurrentBranch>

const mockGitAuthService = {
  getGitEnvironment: vi.fn().mockReturnValue({}),
} as unknown as GitAuthService

function createMockRepo(overrides: Partial<Repo> = {}): Repo {
  return {
    id: 1,
    repoUrl: 'https://github.com/test/repo',
    localPath: 'repos/test-repo',
    fullPath: '/tmp/repos/test-repo',
    sourcePath: '/tmp/repos/test-repo/.git',
    branch: 'main',
    defaultBranch: 'main',
    cloneStatus: 'ready',
    clonedAt: Date.now(),
    lastAccessedAt: Date.now(),
    ...overrides,
  } as Repo
}

/** The envelope every refusal comes back in. */
type LayerError = {
  error: {
    code: string
    message: string
    details?: unknown
  }
}

type SessionUser = { id: string; role: 'admin' | 'user'; username: string }

/**
 * The layer, mounted the way the server mounts it: behind a session that names
 * a person, under `/api/bff/repos`.
 *
 * A request with no session is a request that cannot be placed on a person,
 * and the layer refuses it rather than answering it - so the session is a
 * choice here, not a detail.
 */
function createLayerApp(
  options: { user?: SessionUser | null; client?: OpenCodeClient } = {},
): Hono {
  const {
    user = { id: 'u-1', role: 'user' as const, username: 'alice' },
    client = createStubOpenCodeClient(),
  } = options

  const app = new Hono()
  if (user) {
    app.use('*', async (c, next) => {
      // The layer reads the person off the context, and the context's own
      // shape is the server's business - so the test puts it there the way
      // the server does.
      ;(c as unknown as { set: (key: string, value: unknown) => void }).set('user', user)
      await next()
    })
  }
  app.route(
    '/api/bff/repos',
    createBffRepoActionRoutes(
      mockDb,
      mockGitAuthService,
      createProjectAgentSide(mockDb, client),
    ),
  )
  return app
}

beforeEach(() => {
  vi.clearAllMocks()
  // `clearAllMocks` clears the calls but keeps the implementations, so the
  // narrowing is put back here rather than inherited from the last test.
  canAccessRepoMock.mockReturnValue(true)
  mockGetSettings.mockReturnValue({
    preferences: { repoOrder: [], gitCredentials: [] },
    updatedAt: Date.now(),
  })
  vi.mocked(db.getRepoGitCredentialId).mockReturnValue(null)
})

describe('the work surface, behind the layer', () => {
  describe('POST /:id/access', () => {
    it('should return 404 when repo not found', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/access', { method: 'POST' })

      expect(res.status).toBe(404)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 200 and call updateLastAccessed when repo exists', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))

      const res = await createLayerApp().request('/api/bff/repos/1/access', { method: 'POST' })

      expect(res.status).toBe(200)
      const body = await res.json() as { accessed: boolean }
      expect(body.accessed).toBe(true)
      expect(updateLastAccessedMock).toHaveBeenCalledWith(mockDb, 1)
    })

    it('should return 500 when updateLastAccessed throws', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      updateLastAccessedMock.mockImplementation(() => {
        throw new Error('Database error')
      })

      const res = await createLayerApp().request('/api/bff/repos/1/access', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('PATCH /:id/git-credential', () => {
    it('should return 404 when the repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(404)
    })

    it('should return 400 when the credential is not in settings', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      mockGetSettings.mockReturnValue({ preferences: { repoOrder: [], gitCredentials: [] }, updatedAt: Date.now() })

      const res = await createLayerApp().request('/api/bff/repos/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('No credential is known under "cred-1"')
      expect(setRepoGitCredentialIdMock).not.toHaveBeenCalled()
    })

    it('should set the credential and return the updated repo', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      mockGetSettings.mockReturnValue({
        preferences: { repoOrder: [], gitCredentials: [{ id: 'cred-1', name: 'test', host: 'github.com' }] },
        updatedAt: Date.now(),
      })
      vi.mocked(db.getRepoGitCredentialId).mockReturnValue('cred-1')

      const res = await createLayerApp().request('/api/bff/repos/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo }
      expect(body.repo.gitCredentialId).toBe('cred-1')
      expect(setRepoGitCredentialIdMock).toHaveBeenCalledWith(mockDb, 1, 'cred-1')
    })

    it('should clear the credential when none is provided', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(db.getRepoGitCredentialId).mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: '' }),
      })

      expect(res.status).toBe(200)
      expect(setRepoGitCredentialIdMock).toHaveBeenCalledWith(mockDb, 1, null)
    })

    it('should return 400 when the body does not name a credential', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))

      const res = await createLayerApp().request('/api/bff/repos/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 42 }),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The body must name the credential to use')
      expect(setRepoGitCredentialIdMock).not.toHaveBeenCalled()
    })

    it('should return 400 when there is no body at all', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))

      const res = await createLayerApp().request('/api/bff/repos/1/git-credential', {
        method: 'PATCH',
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The body must name the credential to use')
      expect(setRepoGitCredentialIdMock).not.toHaveBeenCalled()
    })

    it('should return 500 when reading the repo throws', async () => {
      getRepoByIdMock.mockImplementation(() => {
        throw new Error('repo failed')
      })

      const res = await createLayerApp().request('/api/bff/repos/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(500)
    })

    it('a key saved under the owner is accepted for their repository', async () => {
      // The write path for credentials has always been per-user. This check
      // was the last place still reading the process-wide namespace, so every
      // key a person had saved was rejected here with "Credential not found" -
      // and the suite stayed green, because nothing set a credential through
      // this route for a non-default owner.
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 42, userId: 'owner-1' }))
      mockGetSettings.mockReturnValue({
        preferences: { gitCredentials: [{ id: 'cred-1', name: 'k', host: 'github.com', token: 't' }] },
      })

      const res = await createLayerApp().request('/api/bff/repos/42/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(mockGetSettings).toHaveBeenCalledWith('owner-1')
      expect(res.status, '用户自己存的凭据被判成不存在').toBe(200)
    })
  })

  describe('POST /:id/workspaces', () => {
    it('should make the workspace through the agent and name it in the answer', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1, fullPath: '/tmp/repos/repo-a' }))
      const forward = vi.fn(async () =>
        new Response(JSON.stringify({ id: 'wrk_test', type: 'worktree', directory: '/tmp/wrk-test' }), { status: 200 }),
      )
      const client = createStubOpenCodeClient({ forward })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/workspaces', { method: 'POST' })

      expect(res.status).toBe(200)
      const body = await res.json() as { workspace: { id: string; type: string } }
      expect(body.workspace.id).toBe('wrk_test')
      expect(body.workspace.type).toBe('worktree')
      expect(forward).toHaveBeenCalledWith({
        method: 'POST',
        path: '/experimental/workspace',
        directory: '/tmp/repos/repo-a',
        headers: { 'Content-Type': 'application/json' },
        // The kind of worktree is asked for rather than left to the backend's
        // default: a workspace that is not a worktree is a different thing,
        // and the answer says which one it is.
        body: JSON.stringify({ type: 'worktree', branch: null }),
      })
    })

    it('should refuse a project that is not ready to be worked on', async () => {
      // A project that is still being cloned has no worktree to make. The
      // manager said "no project under that number" for it, and so does this:
      // to the person who asked, there is no project to work in.
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1, cloneStatus: 'cloning' }))

      const res = await createLayerApp().request('/api/bff/repos/1/workspaces', { method: 'POST' })

      expect(res.status).toBe(404)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('No project is known under id 1')
    })

    it('should return 400 for a non-numeric repo id', async () => {
      const res = await createLayerApp().request('/api/bff/repos/abc/workspaces', { method: 'POST' })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The project id must be a number')
    })

    it('should return 404 when the repo is missing', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/workspaces', { method: 'POST' })

      expect(res.status).toBe(404)
    })

    it('should forward an upstream error status', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      const client = createStubOpenCodeClient({
        forward: vi.fn(async () => new Response('boom', { status: 502 })),
      })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/workspaces', { method: 'POST' })

      expect(res.status).toBe(502)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('upstream_error')
      expect(body.error.message).toBe('The workspace could not be made')
      expect(body.error.details).toEqual({ detail: 'boom' })
    })

    it('should return 500 when the upstream body is not JSON', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      const client = createStubOpenCodeClient({
        forward: vi.fn(async () => new Response('not-json', { status: 200 })),
      })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/workspaces', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('upstream_error')
      expect(body.error.message).toBe('The workspace could not be made')
    })

    it('should return 500 when the upstream body is empty', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      const client = createStubOpenCodeClient({
        forward: vi.fn(async () => new Response('', { status: 200 })),
      })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/workspaces', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('upstream_error')
    })
  })

  describe('DELETE /:id/workspaces/:workspaceId', () => {
    it('should take the workspace away through the agent and say so', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1, fullPath: '/tmp/repos/repo-a' }))
      const forward = vi.fn(async () => new Response(JSON.stringify({ id: 'wrk_test' }), { status: 200 }))
      const client = createStubOpenCodeClient({ forward })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/workspaces/wrk_test', {
        method: 'DELETE',
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { deleted: boolean }
      expect(body.deleted).toBe(true)
      expect(forward).toHaveBeenCalledWith({
        method: 'DELETE',
        path: '/experimental/workspace/wrk_test',
        directory: '/tmp/repos/repo-a',
      })
    })

    it('should return 400 for a non-numeric repo id', async () => {
      const res = await createLayerApp().request('/api/bff/repos/abc/workspaces/wrk_test', {
        method: 'DELETE',
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The project id must be a number')
    })

    it('should refuse an id that does not name a worktree', async () => {
      // The ids of worktrees are this server's own, and they are what a client
      // hands back. An id that is not one of them does not name a worktree,
      // and the backend is never asked about something that was never there.
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1, fullPath: '/tmp/repos/repo-a' }))
      const forward = vi.fn(async () => new Response(JSON.stringify({ id: 'wrk_test' }), { status: 200 }))
      const client = createStubOpenCodeClient({ forward })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/workspaces/bad-id', {
        method: 'DELETE',
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The workspace id must name a worktree')
      expect(forward).not.toHaveBeenCalled()
    })

    it('should refuse a project that is not ready to be worked on', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1, cloneStatus: 'cloning' }))

      const res = await createLayerApp().request('/api/bff/repos/1/workspaces/wrk_test', {
        method: 'DELETE',
      })

      expect(res.status).toBe(404)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('No project is known under id 1')
    })

    it('should return 404 when the repo is missing', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/workspaces/wrk_test', {
        method: 'DELETE',
      })

      expect(res.status).toBe(404)
    })

    it('should forward an upstream error status', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      const client = createStubOpenCodeClient({
        forward: vi.fn(async () => new Response('bad request', { status: 400 })),
      })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/workspaces/wrk_test', {
        method: 'DELETE',
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('upstream_error')
      expect(body.error.message).toBe('The workspace could not be removed')
      expect(body.error.details).toEqual({ detail: 'bad request' })
    })

    it('should return 500 when reading the repo throws', async () => {
      getRepoByIdMock.mockImplementation(() => {
        throw new Error('repo failed')
      })

      const res = await createLayerApp().request('/api/bff/repos/1/workspaces/wrk_test', {
        method: 'DELETE',
      })

      expect(res.status).toBe(500)
    })
  })

  describe('POST /:id/pull', () => {
    it('should pull the repo and return the refreshed repo', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 3 }))
      pullRepoMock.mockResolvedValue(undefined)

      const res = await createLayerApp().request('/api/bff/repos/3/pull', { method: 'POST' })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo }
      expect(body.repo.id).toBe(3)
      expect(pullRepoMock).toHaveBeenCalledWith(mockDb, mockGitAuthService, 3)
    })

    it('should return 500 when pulling throws', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 3 }))
      pullRepoMock.mockRejectedValue(new Error('pull failed'))

      const res = await createLayerApp().request('/api/bff/repos/3/pull', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('internal_error')
      expect(body.error.message).toBe('A git operation failed.')
      expect(body.error.details).toMatchObject({ reason: 'UNKNOWN', detail: 'pull failed' })
    })
  })

  describe('POST /:id/branch/switch', () => {
    it('should return 404 when the repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(404)
    })

    it('should return 400 when the branch is missing', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))

      const res = await createLayerApp().request('/api/bff/repos/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The branch must be named')
      expect(Array.isArray(body.error.details)).toBe(true)
      expect(switchBranchMock).not.toHaveBeenCalled()
    })

    it('should switch the branch and return the current branch', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      switchBranchMock.mockResolvedValue(undefined)
      getCurrentBranchMock.mockResolvedValue('feature')

      const res = await createLayerApp().request('/api/bff/repos/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo & { currentBranch?: string } }
      expect(body.repo.currentBranch).toBe('feature')
      expect(switchBranchMock).toHaveBeenCalledWith(mockDb, mockGitAuthService, 1, 'feature')
    })

    it('should return 500 when switching the branch throws', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      switchBranchMock.mockRejectedValue(new Error('switch failed'))

      const res = await createLayerApp().request('/api/bff/repos/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('internal_error')
      expect(body.error.message).toBe('A git operation failed.')
      expect(body.error.details).toMatchObject({ reason: 'UNKNOWN', detail: 'switch failed' })
    })
  })

  describe('POST /:id/branch/create', () => {
    it('should return 404 when the repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(404)
    })

    it('should return 400 when the branch is missing', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))

      const res = await createLayerApp().request('/api/bff/repos/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The branch must be named')
      expect(createBranchMock).not.toHaveBeenCalled()
    })

    it('should create the branch and return the current branch', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      createBranchMock.mockResolvedValue(undefined)
      getCurrentBranchMock.mockResolvedValue('feature')

      const res = await createLayerApp().request('/api/bff/repos/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo & { currentBranch?: string } }
      expect(body.repo.currentBranch).toBe('feature')
      expect(createBranchMock).toHaveBeenCalledWith(mockDb, mockGitAuthService, 1, 'feature')
    })

    it('should return 500 when creating the branch throws', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      createBranchMock.mockRejectedValue(new Error('create failed'))

      const res = await createLayerApp().request('/api/bff/repos/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('internal_error')
      expect(body.error.message).toBe('A git operation failed.')
      expect(body.error.details).toMatchObject({ reason: 'UNKNOWN', detail: 'create failed' })
    })
  })

  describe('GET /:id/download', () => {
    it('should return 404 when the repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/download', { method: 'GET' })

      expect(res.status).toBe(404)
    })

    it('should stream the archive with the requested options', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1, fullPath: '/tmp/repos/test-repo' }))
      vi.mocked(archiveService.createRepoArchive).mockResolvedValue('/tmp/repo-archive.zip')
      vi.mocked(archiveService.getArchiveSize).mockResolvedValue(3)
      vi.mocked(archiveService.getArchiveStream).mockReturnValue(
        Readable.from(['zip']) as unknown as ReturnType<typeof archiveService.getArchiveStream>,
      )
      vi.mocked(archiveService.deleteArchive).mockResolvedValue(undefined)

      const res = await createLayerApp().request(
        '/api/bff/repos/1/download?includeGit=true&includePaths=src,docs',
        { method: 'GET' },
      )

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('application/zip')
      expect(res.headers.get('Content-Disposition')).toBe(contentDispositionAttachment('test-repo.zip'))
      expect(res.headers.get('Content-Length')).toBe('3')
      expect(archiveService.createRepoArchive).toHaveBeenCalledWith('/tmp/repos/test-repo', {
        includeGit: true,
        includePaths: ['src', 'docs'],
      })

      const body = await res.text()
      expect(body).toBe('zip')
      await vi.waitFor(() => {
        expect(archiveService.deleteArchive).toHaveBeenCalledWith('/tmp/repo-archive.zip')
      })
    })

    it('should return 500 when archive creation throws', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(archiveService.createRepoArchive).mockRejectedValue(new Error('archive failed'))

      const res = await createLayerApp().request('/api/bff/repos/1/download', { method: 'GET' })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('POST /:id/reset-permissions', () => {
    it('should return 404 when repo not found', async () => {
      getRepoByIdMock.mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/1/reset-permissions', { method: 'POST' })

      expect(res.status).toBe(404)
    })

    it('should return 400 without disposing when repo has no directory', async () => {
      getRepoByIdMock.mockReturnValue(
        createMockRepo({ id: 1, localPath: 'assistant', fullPath: '' }),
      )
      const forward = vi.fn(async () => new Response(JSON.stringify(true), { status: 200 }))
      const client = createStubOpenCodeClient({ forward })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/reset-permissions', {
        method: 'POST',
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.message).toBe('The project has no directory to reset')
      expect(forward).not.toHaveBeenCalled()
    })

    it('should dispose only the repo directory and return success', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1, fullPath: '/tmp/test-repo' }))
      const forward = vi.fn(async () => new Response(JSON.stringify(true), { status: 200 }))
      const client = createStubOpenCodeClient({ forward })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/reset-permissions', {
        method: 'POST',
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { permissionsReset: boolean }
      expect(body.permissionsReset).toBe(true)
      expect(forward).toHaveBeenCalledWith({
        method: 'POST',
        path: '/instance/dispose',
        directory: '/tmp/test-repo',
      })
    })

    it('should return 500 when the upstream dispose fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      const client = createStubOpenCodeClient({
        forward: vi.fn(async () => new Response('nope', { status: 500 })),
      })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/reset-permissions', {
        method: 'POST',
      })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('internal_error')
      expect(body.error.message).toBe('The permissions could not be reset')
      expect(body.error.details).toEqual({ detail: 'nope' })
    })

    it('should return 500 when forwarding throws', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      const client = createStubOpenCodeClient({
        forward: vi.fn(async () => {
          throw new Error('forward failed')
        }),
      })

      const res = await createLayerApp({ client }).request('/api/bff/repos/1/reset-permissions', {
        method: 'POST',
      })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('who is refused', () => {
    it('a request that cannot be placed on a person is refused', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))

      const res = await createLayerApp({ user: null }).request('/api/bff/repos/1/access', {
        method: 'POST',
      })

      expect(res.status).toBe(403)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('forbidden')
      expect(body.error.message).toBe('Only a signed-in person may do this')
    })

    it("a project that is not the caller's is not there, as far as the caller is concerned", async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 42, userId: 'someone-else' }))
      canAccessRepoMock.mockReturnValue(false)

      const res = await createLayerApp().request('/api/bff/repos/42/access', { method: 'POST' })

      expect(res.status).toBe(404)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toBe('No project is known under id 42')
    })

    it('a repo that exists but is not yours answers exactly like one that does not', async () => {
      // Same status for both, so sweeping ids reveals nothing about which
      // repositories are on this server. It used to answer 403 when the row
      // existed and 404 when it did not.
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 42, userId: 'someone-else' }))
      canAccessRepoMock.mockReturnValue(false)

      const app = createLayerApp()
      const denied = await app.request('/api/bff/repos/42/access', { method: 'POST' })

      getRepoByIdMock.mockReturnValue(null)
      const absent = await app.request('/api/bff/repos/99/access', { method: 'POST' })

      expect(denied.status, '存在的仓库与不存在的仓库必须给出同一个状态码').toBe(absent.status)
      expect(denied.status).toBe(404)
    })
  })

  describe('when git fails', () => {
    it("git's own reason travels in the details, and the sentence is git's own", async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo({ id: 1 }))
      pullRepoMock.mockRejectedValue(new Error('fatal: Authentication failed for https://example.test'))

      const res = await createLayerApp().request('/api/bff/repos/1/pull', { method: 'POST' })

      expect(res.status).toBe(401)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('unauthorized')
      expect(body.error.message).toBe(
        'Authentication failed. Check your credentials in Settings > Git Credentials.',
      )
      expect(body.error.details).toMatchObject({ reason: 'AUTH_FAILED' })
    })
  })
})
