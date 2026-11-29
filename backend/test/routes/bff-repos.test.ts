import { Hono } from 'hono'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Database } from 'bun:sqlite'
import { createStubOpenCodeClient } from '../helpers/stub-opencode-client'
import * as db from '../../src/db/queries'
import * as repoService from '../../src/services/repo'
import { createBffRepoRoutes } from '../../src/routes/bff/repos'
import { createProjectAgentSide } from '../../src/services/repo/agent-side'
import { probeRepoDirectory } from '../../src/services/repo/directory-state'
import { buildAssistantRepo } from '../../src/services/assistant-mode'
import type { OpenCodeClient } from '../../src/services/opencode/client'
import type { GitAuthService } from '../../src/services/git-auth'
import type { ScheduleService } from '../../src/services/schedules'
import type { Repo } from '@opencode-manager/shared/types'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'

/**
 * The projects family, behind the layer.
 *
 * The doors moved here, so their tests moved with them. What is asserted
 * here is not the same thing as what was asserted at the manager's doors:
 *
 * - the answers come back under the name of what they are - the projects, the
 *   project, what was found on disk - and not as a bare list;
 * - a refusal comes back in the layer's envelope, and it says which kind of
 *   refusal it is;
 * - and a request that cannot be placed on a person is refused, rather than
 *   answered about everybody's projects.
 *
 * The behaviour underneath is the manager's - the same services, the same
 * arguments, the same order - so the assertions about *what was asked of the
 * manager* are carried over unchanged. What changed is the shape of the
 * answer, and that is the point of the knife.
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

vi.mock('../../src/db/queries', () => ({
  getRepoById: vi.fn(),
  listRepos: vi.fn(),
  updateRepoName: vi.fn(),
  getRepoGitCredentialId: vi.fn(),
  updateLastAccessed: vi.fn(),
}))

vi.mock('../../src/services/repo', () => ({
  cloneRepo: vi.fn(),
  deleteRepoFiles: vi.fn(),
  discoverLocalRepos: vi.fn(),
  getCurrentBranch: vi.fn(),
  initLocalRepo: vi.fn(),
  // Resolves like the real one does. A bare vi.fn() answers undefined, and the
  // door awaits it, so the mock would turn every project list request into a
  // TypeError instead of testing anything.
  reconcileUserRepos: vi.fn().mockResolvedValue({ registeredCount: 0, existingCount: 0, skipped: true, errors: [] }),
  // The project a number names. The assistant is a project too, and it is
  // built for the person who is asking - so the mock builds it the same way.
  resolveRepo: vi.fn((_database: unknown, id: number, principal?: { username?: string | null } | null) => {
    if (id === ASSISTANT_REPO_ID) return buildAssistantRepo(principal?.username)
    return db.getRepoById(mockDb, id) ?? null
  }),
  // The row, plus the two facts that are not in the row. The directory is
  // measured, not remembered - so the mock measures it too, or the test would
  // be measuring the mock.
  withRepoSettings: vi.fn((_database: unknown, repo: Repo) => ({
    ...repo,
    gitCredentialId: db.getRepoGitCredentialId(mockDb, repo.id) ?? undefined,
    directoryExists: probeRepoDirectory(repo.fullPath).directoryExists,
  })),
}))

const mockGetSettings = vi.fn()
const mockUpdateSettings = vi.fn()

vi.mock('../../src/services/settings', () => ({
  SettingsService: vi.fn().mockImplementation(() => ({
    getSettings: mockGetSettings,
    updateSettings: mockUpdateSettings,
  })),
}))

vi.mock('../../src/services/assistant-mode', () => ({
  buildAssistantRepo: vi.fn(),
}))

vi.mock('../../src/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

const mockGitAuthService = {
  getGitEnvironment: vi.fn().mockReturnValue({}),
} as unknown as GitAuthService

const mockPrepareRepoDelete = vi.fn()

const mockScheduleService = {
  prepareRepoDelete: mockPrepareRepoDelete,
} as unknown as ScheduleService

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
  }
}

type SessionUser = { id: string; role: 'admin' | 'user'; username: string }

/**
 * The layer, mounted the way the server mounts it.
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
      (c as unknown as { set: (key: string, value: unknown) => void }).set('user', user)
      await next()
    })
  }
  app.route(
    '/api/bff/repos',
    createBffRepoRoutes(
      mockDb,
      mockGitAuthService,
      mockScheduleService,
      createProjectAgentSide(mockDb, client),
    ),
  )
  return app
}

describe('the projects family, behind the layer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetSettings.mockReturnValue({
      preferences: { repoOrder: [], gitCredentials: [] },
      updatedAt: Date.now(),
    })
    mockUpdateSettings.mockReturnValue({
      preferences: { repoOrder: [] },
      updatedAt: Date.now(),
    })
    vi.mocked(db.getRepoGitCredentialId).mockReturnValue(null)
    vi.mocked(db.listRepos).mockReturnValue([])
    // The ownership the access check reads. A project with no owner row is
    // "not yours" - which is answered with the same sentence as "not there",
    // on purpose, but it is not what these tests are about.
    vi.mocked(mockDb.prepare).mockReturnValue({
      get: () => ({ user_id: 'u-1' }),
      all: () => [],
      run: () => undefined,
    } as never)
  })

  afterEach(() => {
    vi.mocked(mockDb.prepare).mockImplementation(defaultPrepare as never)
  })

  describe('GET /', () => {
    it('the projects come back under the name of what they are', async () => {
      const repo = createMockRepo({ id: 1 })
      vi.mocked(db.listRepos).mockReturnValue([repo])
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue('main')
      vi.mocked(db.getRepoGitCredentialId).mockReturnValue('cred-1')

      const res = await createLayerApp().request('/api/bff/repos', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as { repos: Array<Repo & { currentBranch?: string }> }
      // Not a bare array. A list that was refused and a list that was empty
      // looked the same, and the client read the refusal as "there are no
      // projects" - which is a different fact, and a much worse one.
      expect(Array.isArray(body)).toBe(false)
      expect(body.repos).toHaveLength(1)
      expect(body.repos[0]?.currentBranch).toBe('main')
      expect(body.repos[0]?.gitCredentialId).toBe('cred-1')
      expect(repoService.getCurrentBranch).toHaveBeenCalledTimes(1)
      expect(repoService.getCurrentBranch).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), {})
    })

    it('the assistant has no branch to report', async () => {
      const assistantRepo = createMockRepo({ id: ASSISTANT_REPO_ID, localPath: 'assistant', fullPath: '/tmp/repos/assistant' })
      vi.mocked(db.listRepos).mockReturnValue([assistantRepo])
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue('main')

      const res = await createLayerApp().request('/api/bff/repos', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as { repos: Array<Repo & { currentBranch?: string }> }
      expect(body.repos[0]?.currentBranch).toBeUndefined()
      expect(repoService.getCurrentBranch).not.toHaveBeenCalled()
    })

    it('registers repositories sitting in the projects folder before answering', async () => {
      // A repository the assistant or the user put there with anything other
      // than this app's API has no row. The list is where it has to show up -
      // reconciling after the read would mean it appears one refresh late, and
      // the user files it as "it is not detected".
      vi.mocked(repoService.reconcileUserRepos).mockClear()

      const res = await createLayerApp().request('/api/bff/repos', { method: 'GET' })

      expect(res.status).toBe(200)
      expect(repoService.reconcileUserRepos).toHaveBeenCalledTimes(1)

      const listOrder: string[] = []
      vi.mocked(db.listRepos).mockImplementation(() => {
        listOrder.push('listRepos')
        return []
      })
      vi.mocked(repoService.reconcileUserRepos).mockImplementation(async () => {
        listOrder.push('reconcile')
        return { registeredCount: 1, existingCount: 0, skipped: false, errors: [] }
      })
      await createLayerApp().request('/api/bff/repos', { method: 'GET' })
      expect(listOrder).toEqual(['reconcile', 'listRepos'])
    })

    it('still answers when the projects directory cannot be walked', async () => {
      // Reconciling is best-effort. A permission error or an unreadable
      // directory must not cost the user their project list.
      vi.mocked(db.listRepos).mockReturnValue([createMockRepo({ id: 1 })])
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue('main')
      vi.mocked(repoService.reconcileUserRepos).mockRejectedValue(new Error('EACCES'))

      const res = await createLayerApp().request('/api/bff/repos', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as { repos: Repo[] }
      expect(body.repos).toHaveLength(1)
    })

    it('a listing that throws is a failure, not an empty list', async () => {
      vi.mocked(db.listRepos).mockImplementation(() => {
        throw new Error('list failed')
      })

      const res = await createLayerApp().request('/api/bff/repos', { method: 'GET' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: { code: string; message: string } }
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('GET /:id', () => {
    it('the project comes back under the name of what it is', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 5 }))
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue('develop')

      const res = await createLayerApp().request('/api/bff/repos/5', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo & { currentBranch?: string } }
      expect(body.repo.id).toBe(5)
      expect(body.repo.currentBranch).toBe('develop')
    })

    it('a project that is not there says so once', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const res = await createLayerApp().request('/api/bff/repos/5', { method: 'GET' })

      expect(res.status).toBe(404)
      const body = await res.json() as { error: { code: string; message: string } }
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toBe('No project is known under id 5')
    })

    it('a number that is not a number is refused as what it is', async () => {
      const res = await createLayerApp().request('/api/bff/repos/abc', { method: 'GET' })

      expect(res.status).toBe(400)
      const body = await res.json() as { error: { code: string; message: string } }
      expect(body.error.message).toBe('The project id must be a number')
    })

    it('reading the branch fails as a failure', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 5 }))
      vi.mocked(repoService.getCurrentBranch).mockRejectedValue(new Error('branch failed'))

      const res = await createLayerApp().request('/api/bff/repos/5', { method: 'GET' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: { code: string } }
      expect(body.error.code).toBe('internal_error')
    })

    it('reports a checkout that really is on disk', async () => {
      // process.cwd() is the backend package root, which certainly exists. The
      // point of the field is that it is measured, not remembered.
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 5, fullPath: process.cwd() }))
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue('main')

      const res = await createLayerApp().request('/api/bff/repos/5', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo }
      expect(body.repo.directoryExists).toBe(true)
    })

    it('reports a missing directory even while cloneStatus still says ready', async () => {
      // package.json is a file, so a path below it can never be a checkout -
      // ENOTDIR, provably absent, and it does not depend on cleanup.
      vi.mocked(db.getRepoById).mockReturnValue(
        createMockRepo({ id: 5, fullPath: `${process.cwd()}/package.json/not-a-dir`, cloneStatus: 'ready' }),
      )
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue(null)

      const res = await createLayerApp().request('/api/bff/repos/5', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo }
      expect(body.repo.directoryExists).toBe(false)
    })
  })

  describe('POST /', () => {
    it('a body that names neither an address nor a folder is refused', async () => {
      const res = await createLayerApp().request('/api/bff/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as { error: { code: string; message: string } }
      expect(body.error.message).toBe(
        'Name where the project comes from: a repository address or a local folder',
      )
      expect(repoService.initLocalRepo).not.toHaveBeenCalled()
      expect(repoService.cloneRepo).not.toHaveBeenCalled()
    })

    it('a local project is made through initLocalRepo', async () => {
      const repo = createMockRepo()
      vi.mocked(repoService.initLocalRepo).mockResolvedValue(repo)

      const res = await createLayerApp().request('/api/bff/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: 'repos/test-repo', branch: 'main' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo }
      expect(body.repo.id).toBe(1)
      expect(repoService.initLocalRepo).toHaveBeenCalledWith(
        mockDb,
        mockGitAuthService,
        'repos/test-repo',
        'main',
        'u-1',
      )
    })

    it('a remote project is made through cloneRepo', async () => {
      const repo = createMockRepo({ repoUrl: 'https://github.com/test/remote' })
      vi.mocked(repoService.cloneRepo).mockResolvedValue(repo)

      const res = await createLayerApp().request('/api/bff/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: 'https://github.com/test/remote', directoryName: 'remote' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { repo: Repo }
      expect(body.repo.repoUrl).toBe('https://github.com/test/remote')
      expect(repoService.cloneRepo).toHaveBeenCalledWith(
        mockDb,
        mockGitAuthService,
        'https://github.com/test/remote',
        {
          branch: undefined,
          directoryName: 'remote',
          useWorktree: undefined,
          skipSSHVerification: undefined,
          baseBranch: undefined,
          userId: 'u-1',
        },
      )
    })

    it('a creation that throws is a failure', async () => {
      vi.mocked(repoService.initLocalRepo).mockRejectedValue(new Error('init failed'))

      const res = await createLayerApp().request('/api/bff/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: 'repos/test-repo' }),
      })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: { code: string } }
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('POST /discover', () => {
    it('a body without a folder is refused', async () => {
      const res = await createLayerApp().request('/api/bff/repos/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootPath: '' }),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as { error: { message: string } }
      expect(body.error.message).toBe('Name the folder to look in')
      expect(repoService.discoverLocalRepos).not.toHaveBeenCalled()
    })

    it('what was found comes back under the name of what it is', async () => {
      const discovery = { repos: [createMockRepo()], discoveredCount: 1, existingCount: 0, errors: [] }
      vi.mocked(repoService.discoverLocalRepos).mockResolvedValue(discovery)

      const res = await createLayerApp().request('/api/bff/repos/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootPath: '/tmp/repos', maxDepth: 2 }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { discovered: typeof discovery }
      expect(body.discovered.discoveredCount).toBe(1)
      // The fifth argument is the owner every row discovery creates is
      // attributed to. It used to be asserted as `null` - and a `NULL` owner is
      // not a neutral "shared" state: `canAccessRepoOwner` returns true for it
      // for every non-admin, so the repositories discovery had just registered
      // would be readable, listable and deletable by any other tenant.
      expect(repoService.discoverLocalRepos).toHaveBeenCalledWith(
        mockDb,
        mockGitAuthService,
        '/tmp/repos',
        2,
        'u-1',
      )
    })

    it('a discovery that throws is a failure', async () => {
      vi.mocked(repoService.discoverLocalRepos).mockRejectedValue(new Error('discover failed'))

      const res = await createLayerApp().request('/api/bff/repos/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootPath: '/tmp/repos' }),
      })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: { code: string } }
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('PUT /order', () => {
    it('an order that is not a list of numbers is refused', async () => {
      const res = await createLayerApp().request('/api/bff/repos/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: ['a', 'b'] }),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as { error: { message: string } }
      expect(body.error.message).toBe('The order must be a list of project numbers')
      expect(mockUpdateSettings).not.toHaveBeenCalled()
    })

    it('the order is written', async () => {
      const res = await createLayerApp().request('/api/bff/repos/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: [2, 1] }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { ordered: boolean }
      expect(body.ordered).toBe(true)
      // The owner matters: `updateSettings` defaults it to `'default'`, and
      // the listing reads the caller's own namespace, so a write without it
      // made the setting do nothing. The assertion used to pin the
      // one-argument call, which is the defect.
      expect(mockUpdateSettings).toHaveBeenCalledWith({ repoOrder: [2, 1] }, 'u-1')
    })

    it('a body that is not JSON is a refusal, not a crash', async () => {
      const res = await createLayerApp().request('/api/bff/repos/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json',
      })

      expect(res.status).toBe(400)
      const body = await res.json() as { error: { message: string } }
      expect(body.error.message).toBe('The order must be a list of project numbers')
    })

    it('writes under the caller, which is who reads it back', async () => {
      // The whole defect in one assertion: the write went to `'default'`
      // because `updateSettings` defaults its owner, while the listing reads
      // `principal?.id`. So the order never came back - the setting did
      // nothing - and every account's order landed in one shared row.
      //
      // `getSettings` is called on both paths, so comparing the two owners is
      // the round trip.
      const owners: (string | undefined)[] = []
      mockUpdateSettings.mockImplementation((_u: unknown, userId?: string) => {
        owners.push(userId)
        return {} as never
      })

      await createLayerApp().request('/api/bff/repos/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: [2, 1] }),
      })

      expect(owners).toEqual(['u-1'])
      expect(owners[0]).not.toBe('default')
    })
  })

  describe('DELETE /:id', () => {
    it('the assistant project cannot be changed', async () => {
      const client = createStubOpenCodeClient()

      const res = await createLayerApp({ client }).request('/api/bff/repos/0', { method: 'DELETE' })

      expect(res.status).toBe(403)
      const body = await res.json() as { error: { message: string } }
      expect(body.error.message).toBe('The assistant project cannot be changed')
      expect(client.getJson).not.toHaveBeenCalled()
      expect(repoService.deleteRepoFiles).not.toHaveBeenCalled()
    })

    it('a project that is not there says so once', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)
      const client = createStubOpenCodeClient()

      const res = await createLayerApp({ client }).request('/api/bff/repos/1', { method: 'DELETE' })

      expect(res.status).toBe(404)
      const body = await res.json() as { error: { message: string } }
      expect(body.error.message).toBe('No project is known under id 1')
      expect(client.getJson).not.toHaveBeenCalled()
      expect(repoService.deleteRepoFiles).not.toHaveBeenCalled()
    })

    it('prepares the delete and removes the checkout', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(repoService.deleteRepoFiles).mockResolvedValue({ filesRemoved: true })

      const res = await createLayerApp().request('/api/bff/repos/1', { method: 'DELETE' })

      expect(res.status).toBe(200)
      const body = await res.json() as {
        deleted: boolean
        sessionsDeleted: number
        sessionsPurgeIncomplete: boolean
        filesRemoved: boolean
      }
      expect(body.deleted).toBe(true)
      expect(body.filesRemoved).toBe(true)
      expect(mockPrepareRepoDelete).toHaveBeenCalledWith(1)
      expect(repoService.deleteRepoFiles).toHaveBeenCalledWith(mockDb, 1)
    })

    it('a removal that throws is a failure', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(repoService.deleteRepoFiles).mockRejectedValue(new Error('delete failed'))

      const res = await createLayerApp().request('/api/bff/repos/1', { method: 'DELETE' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: { code: string } }
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('DELETE /:id and the conversations', () => {
    // Conversations are filed under the checkout's working directory, so the
    // order of these two operations is the whole contract: purge first,
    // remove the directory second. Reversed, "no sessions came back" stops
    // being evidence of anything, and the conversations survive the delete.
    let callOrder: string[] = []

    beforeEach(() => {
      // vi.clearAllMocks() in the outer hook clears calls but leaves
      // implementations in place, so this block declares its own.
      vi.mocked(repoService.deleteRepoFiles).mockReset()
      vi.mocked(repoService.deleteRepoFiles).mockResolvedValue({ filesRemoved: true })
      callOrder = []
    })

    function setUp(options: {
      sessions?: unknown[]
      listError?: Error
      deleteNotOk?: string[]
    } = {}) {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo())
      vi.mocked(repoService.deleteRepoFiles).mockImplementation(async () => {
        callOrder.push('deleteRepoFiles')
        // The real function reports whether anything on disk went; a mock that
        // returns undefined reads as a crash, not as a clean delete.
        return { filesRemoved: true }
      })

      const client = createStubOpenCodeClient({
        // getJson is generic on OpenCodeClient and vi.fn's inference drops the
        // type parameter, so the spy is cast back onto the real signature.
        getJson: vi.fn(async (_path: string, _opts?: { directory?: string }) => {
          if (options.listError) throw options.listError
          callOrder.push('listSessions')
          return { data: options.sessions ?? [] }
        }) as unknown as OpenCodeClient['getJson'],
        forward: vi.fn(async (req) => {
          callOrder.push('deleteSession')
          const id = decodeURIComponent(req.path.replace(/^\/session\//, ''))
          return new Response(JSON.stringify({}), {
            status: options.deleteNotOk?.includes(id) ? 500 : 200,
          })
        }),
      })

      return { app: createLayerApp({ client }), client }
    }

    it('purges the conversations before it removes the checkout', async () => {
      const { app } = setUp({ sessions: [{ id: 'ses_a' }, { id: 'ses_b' }] })

      const res = await app.request('/api/bff/repos/1', { method: 'DELETE' })

      expect(res.status).toBe(200)
      expect(callOrder).toEqual(['listSessions', 'deleteSession', 'deleteSession', 'deleteRepoFiles'])
    })

    it('reports how many conversations went with the project', async () => {
      const { app } = setUp({ sessions: [{ id: 'ses_a' }, { id: 'ses_b' }] })

      const res = await app.request('/api/bff/repos/1', { method: 'DELETE' })
      const body = await res.json() as {
        deleted: boolean
        sessionsDeleted: number
        sessionsPurgeIncomplete: boolean
        filesRemoved: boolean
      }

      expect(body.deleted).toBe(true)
      expect(body.sessionsDeleted).toBe(2)
      expect(body.sessionsPurgeIncomplete).toBe(false)
      expect(body.filesRemoved).toBe(true)
    })

    it('says so when the checkout could not be removed', async () => {
      // A row whose stored path is refused still leaves the list, but its
      // files stay on disk. "Deleted" and "the files are still there" must not
      // look the same - that silence is the bug this whole path was built on.
      const { app } = setUp({ sessions: [] })
      vi.mocked(repoService.deleteRepoFiles).mockResolvedValue({
        filesRemoved: false,
        refusal: "Refusing to operate on '../victim'",
      })

      const res = await app.request('/api/bff/repos/1', { method: 'DELETE' })
      const body = await res.json() as {
        deleted: boolean
        filesRemoved: boolean
        refusal?: string
      }

      expect(res.status).toBe(200)
      expect(body.deleted).toBe(true)
      expect(body.filesRemoved).toBe(false)
      expect(body.refusal).toContain('../victim')
    })

    it('omits the refusal field on a clean delete', async () => {
      const { app } = setUp({ sessions: [] })

      const res = await app.request('/api/bff/repos/1', { method: 'DELETE' })
      const body = await res.json() as Record<string, unknown>

      expect(body.refusal).toBeUndefined()
    })

    it('scopes the purge to the checkout being deleted', async () => {
      const { app, client } = setUp({ sessions: [{ id: 'ses_a' }] })

      await app.request('/api/bff/repos/1', { method: 'DELETE' })

      expect(vi.mocked(client.getJson).mock.calls[0]?.[1]).toMatchObject({
        directory: '/tmp/repos/test-repo',
      })
      expect(vi.mocked(client.forward).mock.calls[0]?.[0]).toMatchObject({
        method: 'DELETE',
        path: '/session/ses_a',
        directory: '/tmp/repos/test-repo',
      })
    })

    it('flags an incomplete purge instead of reporting a clean delete', async () => {
      const { app } = setUp({
        sessions: [{ id: 'ses_a' }, { id: 'ses_stuck' }],
        deleteNotOk: ['ses_stuck'],
      })

      const res = await app.request('/api/bff/repos/1', { method: 'DELETE' })
      const body = await res.json() as { sessionsDeleted: number; sessionsPurgeIncomplete: boolean }

      expect(body.sessionsDeleted).toBe(1)
      expect(body.sessionsPurgeIncomplete).toBe(true)
    })

    it('flags an incomplete purge when the conversations cannot even be listed', async () => {
      const { app } = setUp({ listError: new Error('opencode is down') })

      const res = await app.request('/api/bff/repos/1', { method: 'DELETE' })
      const body = await res.json() as {
        deleted: boolean
        sessionsDeleted: number
        sessionsPurgeIncomplete: boolean
      }

      expect(res.status).toBe(200)
      expect(body.deleted).toBe(true)
      expect(body.sessionsDeleted).toBe(0)
      expect(body.sessionsPurgeIncomplete).toBe(true)
    })

    it('still removes the project when the conversations could not be cleared', async () => {
      const { app } = setUp({ listError: new Error('opencode is down') })

      await app.request('/api/bff/repos/1', { method: 'DELETE' })

      expect(repoService.deleteRepoFiles).toHaveBeenCalledWith(mockDb, 1)
    })
  })

  describe('a request that cannot be placed on a person', () => {
    // Both list endpoints used to read "no principal" as "no narrowing" and
    // answer about every account's projects. These are the cases that say so:
    // mounted bare, with no session to place the request on a person.
    it('refuses the project list rather than serving every project', async () => {
      const res = await createLayerApp({ user: null }).request('/api/bff/repos', { method: 'GET' })

      expect(res.status).toBe(403)
      const body = await res.json() as { error: { message: string } }
      expect(body.error.message).toBe('Only a signed-in person may do this')
    })

    it('refuses discovery rather than registering ownerless projects', async () => {
      const res = await createLayerApp({ user: null }).request('/api/bff/repos/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootPath: '/tmp/repos', maxDepth: 2 }),
      })

      expect(res.status).toBe(403)
      expect(repoService.discoverLocalRepos).not.toHaveBeenCalled()
    })

    it('refuses creation rather than registering an ownerless project', async () => {
      // A row with no owner is not a neutral "shared" state: `user_id IS NULL`
      // is how the Assistant is stored, so a project that lands without an
      // owner comes back into every account's list - and every account's
      // delete button - at once. Refused before anything is written.
      const res = await createLayerApp({ user: null }).request('/api/bff/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: 'repos/test-repo' }),
      })

      expect(res.status).toBe(403)
      expect(repoService.initLocalRepo).not.toHaveBeenCalled()
      expect(repoService.cloneRepo).not.toHaveBeenCalled()
    })

    it('refuses reordering rather than writing into the shared namespace', async () => {
      const res = await createLayerApp({ user: null }).request('/api/bff/repos/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: [2, 1] }),
      })

      expect(res.status).toBe(403)
      expect(mockUpdateSettings).not.toHaveBeenCalled()
    })
  })
})
