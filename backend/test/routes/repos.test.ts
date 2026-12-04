import { Hono } from 'hono'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { Database } from 'bun:sqlite'
import { createStubOpenCodeClient } from '../helpers/stub-opencode-client'

const defaultPrepare = () => ({ get: vi.fn(), all: vi.fn(() => []), run: vi.fn() })

const mockDb = {
  // auth/ownership.ts reads repo ownership through `db.prepare(...).get(...)`,
  // not through db/queries. This used to be a bare `vi.fn()`, so the access
  // guard threw a TypeError and answered 500 — the guard had no working
  // coverage at all, which is how the 403/404 existence split survived every
  // green run.
  prepare: vi.fn(defaultPrepare),
  exec: vi.fn(),
  close: vi.fn(),
  transaction: vi.fn(),
} as unknown as Database

vi.mock('bun:sqlite', () => ({
  Database: vi.fn(() => mockDb)
}))

vi.mock('../../src/db/queries', () => ({
  getRepoById: vi.fn(),
  updateLastAccessed: vi.fn(),
  listRepos: vi.fn(),
  getRepoGitCredentialId: vi.fn(),
  setRepoGitCredentialId: vi.fn(),
  updateRepoName: vi.fn(),
}))

// The route reads credentials out of the repository owner's settings
// namespace, so the test needs to observe which namespace it asked for.
vi.mock('../../src/services/repo', () => ({
  getCurrentBranch: vi.fn(),
  initLocalRepo: vi.fn(),
  cloneRepo: vi.fn(),
  discoverLocalRepos: vi.fn(),
  // Resolves like the real one does. A bare vi.fn() answers undefined, and the
  // route calls `.catch()` on the result, so the mock would turn every project
  // list request into a TypeError instead of testing anything.
  reconcileUserRepos: vi.fn().mockResolvedValue({ registeredCount: 0, existingCount: 0, skipped: true, errors: [] }),
  pullRepo: vi.fn(),
  switchBranch: vi.fn(),
  createBranch: vi.fn(),
  deleteRepoFiles: vi.fn(),
  getSiblingRepos: vi.fn(),
  // The project a number names, and the row plus the two facts that are not
  // in the row. They moved out of the door and into the service, and a mock
  // that leaves them out answers "there is no such export" instead of
  // answering the question - which is how a whole file of tests went red
  // without anybody noticing. They answer like the real ones do, so the tests
  // are still measuring the door rather than the mock.
  // The project a number names. The assistant is a project too, and it does
  // not always have a row of its own - so a number that names it is answered
  // with a project, the same way the real one answers it.
  resolveRepo: vi.fn((_database: unknown, id: number, principal?: { username?: string | null } | null) => {
    if (id === ASSISTANT_REPO_ID) {
      const username = principal?.username
      if (username) return buildAssistantRepo(username)
      return db.getRepoById(mockDb, id) ?? buildAssistantRepo()
    }
    return db.getRepoById(mockDb, id) ?? null
  }),
  withRepoSettings: vi.fn((_database: unknown, repo: Repo) => ({
    ...repo,
    gitCredentialId: db.getRepoGitCredentialId(mockDb, repo.id) ?? undefined,
  })),
}))

vi.mock('../../src/services/assistant-mode', () => ({
  getAssistantModeStatus: vi.fn(),
  ensureAssistantMode: vi.fn(),
  getAssistantModeDirectory: vi.fn(),
  buildAssistantOpenCodeConfig: vi.fn(),
  buildAssistantRepo: vi.fn(),
}))

vi.mock('../../src/services/archive', () => ({
  createRepoArchive: vi.fn(),
  getArchiveSize: vi.fn(),
  getArchiveStream: vi.fn(),
  deleteArchive: vi.fn(),
}))

const mockGetSettings = vi.fn()
const mockUpdateSettings = vi.fn()

vi.mock('../../src/services/settings', () => ({
  SettingsService: vi.fn().mockImplementation(() => ({
    getSettings: mockGetSettings,
    updateSettings: mockUpdateSettings,
  })),
}))

vi.mock('../../src/services/opencode-single-server', () => ({
  opencodeServerManager: {
    clearStartupError: vi.fn(),
    restart: vi.fn().mockResolvedValue(undefined),
  },
}))

import { Readable } from 'stream'
import * as db from '../../src/db/queries'
import * as repoService from '../../src/services/repo'
import * as archiveService from '../../src/services/archive'
import { createRepoRoutes } from '../../src/routes/repos'
import { opencodeServerManager } from '../../src/services/opencode-single-server'
import type { GitAuthService } from '../../src/services/git-auth'
import type { ScheduleService } from '../../src/services/schedules'
import type { AssistantModeStatus, Repo } from '@opencode-manager/shared/types'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'
import { getAssistantModeStatus, ensureAssistantMode, buildAssistantRepo } from '../../src/services/assistant-mode'

const mockGitAuthService = {
  getGitEnvironment: vi.fn().mockReturnValue({})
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

/**
 * A request the server can place on a person.
 *
 * The doors that used to refuse one they cannot - the listing and the
 * discovery - moved behind the layer with their tests, so the tests that
 * arrive as a real session now are about the doors that stayed: the access
 * marker, the work surfaces, the git operations.
 */
function asSession(app: Hono, user = { id: 'u-1', role: 'user', username: 'alice' }) {
  return new Hono<{ Variables: { user: { id: string; role: string; username: string } } }>()
    .use('*', async (c, next) => {
      c.set('user', user as never)
      await next()
    })
    .route('/', app)
}

/**
 * What is left of the manager's own surface for a project.
 *
 * The project itself - the listing, the read, the create, the rename, the
 * delete, the order, the siblings, the discovery - moved behind the layer,
 * and its tests moved with it into `bff-repos.test.ts`. What stayed here is
 * the rest of a project's surface: the access marker, the assistant mode,
 * the git operations, the work surfaces, the schedules.
 *
 * So this file is the manager's half of the family, and the other half is
 * the layer's - and the doors in between are gone: "the manager does not
 * serve the project doors any more" is asserted at the bottom of this file,
 * because a guard that sits over every path under a project id would
 * otherwise answer for doors that are not there.
 */
describe('Repo Routes', () => {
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
    // The two mocks the list route leans on, restored here for the same
    // reason the ones above are: `vi.clearAllMocks()` forgets recorded calls
    // but keeps implementations, so a test that makes one of these throw -
    // or reject - leaves it that way for every test that runs after it.
    // The 401 case then read a list that threw and answered 500 instead,
    // and it only did so when the shuffled order put the throwing test
    // first. `vi.mocked(db.updateLastAccessed).mockReset()` below is the
    // same lesson, already learned once in this file.
    vi.mocked(db.listRepos).mockReturnValue([])
    vi.mocked(repoService.reconcileUserRepos).mockResolvedValue({
      registeredCount: 0,
      existingCount: 0,
      skipped: true,
      errors: [],
    })
  })

  describe('POST /:id/access', () => {
    beforeEach(() => {
      // The 500 test in this block makes updateLastAccessed throw, and
      // vi.clearAllMocks() resets calls but not implementations - so the 200
      // test inherited the throw and got a 500 whenever it ran second.
      vi.mocked(db.updateLastAccessed).mockReset()
    })

    it('should return 404 when repo not found', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/access', { method: 'POST' })

      expect(res.status).toBe(404)
      const body = await res.json() as { error: string }
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 200 and call updateLastAccessed when repo exists', async () => {
      const mockRepo = {
        id: 1,
        repoUrl: 'https://github.com/test/repo',
        localPath: 'repos/test-repo',
        fullPath: '/Users/test/repos/test-repo',
        sourcePath: '/Users/test/repos/test-repo',
        branch: 'main',
        defaultBranch: 'main',
        cloneStatus: 'ready' as const,
        clonedAt: Date.now(),
        lastAccessedAt: Date.now()
      }
      vi.mocked(db.getRepoById).mockReturnValue(mockRepo)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/access', { method: 'POST' })

      expect(res.status).toBe(200)
      const body = await res.json() as { success: boolean }
      expect(body.success).toBe(true)
      expect(db.updateLastAccessed).toHaveBeenCalledWith(mockDb, 1)
    })

    it('should return 500 when updateLastAccessed throws', async () => {
      const mockRepo = {
        id: 1,
        repoUrl: 'https://github.com/test/repo',
        localPath: 'repos/test-repo',
        fullPath: '/Users/test/repos/test-repo',
        sourcePath: '/Users/test/repos/test-repo',
        branch: 'main',
        defaultBranch: 'main',
        cloneStatus: 'ready' as const,
        clonedAt: Date.now()
      }
      vi.mocked(db.getRepoById).mockReturnValue(mockRepo)
      vi.mocked(db.updateLastAccessed).mockImplementation(() => {
        throw new Error('Database error')
      })

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/access', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('Database error')
    })
  })

  describe('GET /:id/assistant-mode', () => {
    it('should return 404 when repo not found', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/assistant-mode', { method: 'GET' })

      expect(res.status).toBe(404)
      const body = await res.json() as { error: string }
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('should call getAssistantModeStatus and return status', async () => {
      const mockRepo = {
        id: 1,
        repoUrl: 'https://github.com/test/repo',
        localPath: 'repos/test-repo',
        fullPath: '/tmp/test-repo',
        sourcePath: '/tmp/test-repo/.git',
        branch: 'main',
        defaultBranch: 'main',
        cloneStatus: 'ready' as const,
        clonedAt: Date.now(),
        lastAccessedAt: Date.now(),
      }
      vi.mocked(db.getRepoById).mockReturnValue(mockRepo)

      const mockStatus: AssistantModeStatus = {
        repoId: 1,
        directory: '/tmp/workspace/repos/assistant',
        relativePath: 'repos/assistant',
        files: {
          agentsMd: { path: '/tmp/workspace/repos/assistant/AGENTS.md', exists: false, created: false },
          opencodeJson: { path: '/tmp/workspace/repos/assistant/opencode.json', exists: false, created: false },
        },
      }

      vi.mocked(getAssistantModeStatus).mockResolvedValue(mockStatus)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/assistant-mode', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as typeof mockStatus
      expect(body.repoId).toBe(1)
      expect(body.relativePath).toBe('repos/assistant')

      expect(ensureAssistantMode).not.toHaveBeenCalled()
    })
  })

  describe('POST /:id/assistant-mode', () => {
    it('should return 404 when repo not found', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(404)
      const body = await res.json() as { error: string }
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('should validate body and call ensureAssistantMode', async () => {
      const mockRepo = {
        id: 1,
        repoUrl: 'https://github.com/test/repo',
        localPath: 'repos/test-repo',
        fullPath: '/tmp/test-repo',
        sourcePath: '/tmp/test-repo/.git',
        branch: 'main',
        defaultBranch: 'main',
        cloneStatus: 'ready' as const,
        clonedAt: Date.now(),
        lastAccessedAt: Date.now(),
      }
      vi.mocked(db.getRepoById).mockReturnValue(mockRepo)

      const mockStatus: AssistantModeStatus = {
        repoId: 1,
        directory: '/tmp/workspace/repos/assistant',
        relativePath: 'repos/assistant',
        files: {
          agentsMd: { path: '/tmp/workspace/repos/assistant/AGENTS.md', exists: true, created: true },
          opencodeJson: { path: '/tmp/workspace/repos/assistant/opencode.json', exists: true, created: true },
        },
      }

      vi.mocked(ensureAssistantMode).mockResolvedValue(mockStatus)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwriteAgentsMd: true }),
      })

      expect(res.status).toBe(200)

      const body = await res.json() as typeof mockStatus
      expect(body).toEqual(mockStatus)

      expect(ensureAssistantMode).toHaveBeenCalledTimes(1)
      expect(ensureAssistantMode).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1, localPath: 'repos/test-repo' }),
        expect.objectContaining({ overwriteAgentsMd: true }),
      )

      expect(opencodeServerManager.clearStartupError).not.toHaveBeenCalled()
      expect(opencodeServerManager.restart).not.toHaveBeenCalled()
    })

    it('should handle errors from ensureAssistantMode', async () => {
      const mockRepo = {
        id: 1,
        repoUrl: 'https://github.com/test/repo',
        localPath: 'repos/test-repo',
        fullPath: '/tmp/test-repo',
        sourcePath: '/tmp/test-repo/.git',
        branch: 'main',
        defaultBranch: 'main',
        cloneStatus: 'ready' as const,
        clonedAt: Date.now(),
        lastAccessedAt: Date.now(),
      }
      vi.mocked(db.getRepoById).mockReturnValue(mockRepo)

      vi.mocked(ensureAssistantMode).mockRejectedValue(new Error('Test error'))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(500)
    })
  })

  describe('POST /:id/reset-permissions', () => {
    it('should return 404 when repo not found', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/reset-permissions', { method: 'POST' })

      expect(res.status).toBe(404)
    })

    it('should return 400 without disposing when repo has no directory', async () => {
      const mockRepo = {
        id: 1,
        repoUrl: undefined,
        localPath: 'assistant',
        fullPath: '',
        sourcePath: undefined,
        branch: undefined,
        defaultBranch: 'main',
        cloneStatus: 'ready' as const,
        clonedAt: Date.now(),
      }
      vi.mocked(db.getRepoById).mockReturnValue(mockRepo)

      const forward = vi.fn(async () => new Response(JSON.stringify(true), { status: 200 }))
      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient({ forward }))
      const res = await app.request('/1/reset-permissions', { method: 'POST' })

      expect(res.status).toBe(400)
      expect(forward).not.toHaveBeenCalled()
    })

    it('should dispose only the repo directory and return success', async () => {
      const mockRepo = {
        id: 1,
        repoUrl: 'https://github.com/test/repo',
        localPath: 'repos/test-repo',
        fullPath: '/tmp/test-repo',
        sourcePath: '/tmp/test-repo/.git',
        branch: 'main',
        defaultBranch: 'main',
        cloneStatus: 'ready' as const,
        clonedAt: Date.now(),
      }
      vi.mocked(db.getRepoById).mockReturnValue(mockRepo)

      const forward = vi.fn(async () => new Response(JSON.stringify(true), { status: 200 }))
      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient({ forward }))
      const res = await app.request('/1/reset-permissions', { method: 'POST' })

      expect(res.status).toBe(200)
      expect(forward).toHaveBeenCalledWith({
        method: 'POST',
        path: '/instance/dispose',
        directory: '/tmp/test-repo',
      })
    })
  })

  describe('PATCH /:id/git-credential', () => {
    it('should return 404 when the repo does not exist', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(404)
    })

    it('should return 400 when the credential is not in settings', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      mockGetSettings.mockReturnValue({ preferences: { repoOrder: [], gitCredentials: [] }, updatedAt: Date.now() })

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(400)
      expect(db.setRepoGitCredentialId).not.toHaveBeenCalled()
    })

    it('should set the credential and return the updated repo', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      mockGetSettings.mockReturnValue({
        preferences: { repoOrder: [], gitCredentials: [{ id: 'cred-1', name: 'test', host: 'github.com' }] },
        updatedAt: Date.now(),
      })
      vi.mocked(db.getRepoGitCredentialId).mockReturnValue('cred-1')

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as Repo
      expect(body.gitCredentialId).toBe('cred-1')
      expect(db.setRepoGitCredentialId).toHaveBeenCalledWith(mockDb, 1, 'cred-1')
    })

    it('should clear the credential when none is provided', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(db.getRepoGitCredentialId).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: '' }),
      })

      expect(res.status).toBe(200)
      expect(db.setRepoGitCredentialId).toHaveBeenCalledWith(mockDb, 1, null)
    })

    it('should return 500 when reading the repo throws', async () => {
      vi.mocked(db.getRepoById).mockImplementation(() => {
        throw new Error('repo failed')
      })

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(res.status).toBe(500)
    })
  })

  describe('POST /:id/pull', () => {
    it('should pull the repo and return the refreshed repo', async () => {
      const repo = createMockRepo({ id: 3 })
      vi.mocked(repoService.pullRepo).mockResolvedValue(undefined)
      vi.mocked(db.getRepoById).mockReturnValue(repo)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/3/pull', { method: 'POST' })

      expect(res.status).toBe(200)
      const body = await res.json() as Repo
      expect(body.id).toBe(3)
      expect(repoService.pullRepo).toHaveBeenCalledWith(mockDb, mockGitAuthService, 3)
    })

    it('should return 500 when pulling throws', async () => {
      vi.mocked(repoService.pullRepo).mockRejectedValue(new Error('pull failed'))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/3/pull', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('pull failed')
    })
  })

  describe('POST /:id/branch/switch', () => {
    it('should return 404 when the repo does not exist', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(404)
    })

    it('should return 400 when the branch is missing', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(400)
    })

    it('should switch the branch and return the current branch', async () => {
      const repo = createMockRepo({ id: 1 })
      vi.mocked(db.getRepoById).mockReturnValue(repo)
      vi.mocked(repoService.switchBranch).mockResolvedValue(undefined)
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue('feature')

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as Repo & { currentBranch?: string }
      expect(body.currentBranch).toBe('feature')
      expect(repoService.switchBranch).toHaveBeenCalledWith(mockDb, mockGitAuthService, 1, 'feature')
    })

    it('should return 500 when switching the branch throws', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(repoService.switchBranch).mockRejectedValue(new Error('switch failed'))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('switch failed')
    })
  })

  describe('POST /:id/branch/create', () => {
    it('should return 404 when the repo does not exist', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(404)
    })

    it('should return 400 when the branch is missing', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(400)
    })

    it('should create the branch and return the current branch', async () => {
      const repo = createMockRepo({ id: 1 })
      vi.mocked(db.getRepoById).mockReturnValue(repo)
      vi.mocked(repoService.createBranch).mockResolvedValue(undefined)
      vi.mocked(repoService.getCurrentBranch).mockResolvedValue('feature')

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as Repo & { currentBranch?: string }
      expect(body.currentBranch).toBe('feature')
      expect(repoService.createBranch).toHaveBeenCalledWith(mockDb, mockGitAuthService, 1, 'feature')
    })

    it('should return 500 when creating the branch throws', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(repoService.createBranch).mockRejectedValue(new Error('create failed'))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/branch/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch: 'feature' }),
      })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('create failed')
    })
  })

  describe('GET /:id/download', () => {
    it('should return 404 when the repo does not exist', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/download', { method: 'GET' })

      expect(res.status).toBe(404)
    })

    it('should stream the archive with the requested options', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1, fullPath: '/tmp/repos/test-repo' }))
      vi.mocked(archiveService.createRepoArchive).mockResolvedValue('/tmp/repo-archive.zip')
      vi.mocked(archiveService.getArchiveSize).mockResolvedValue(3)
      vi.mocked(archiveService.getArchiveStream).mockReturnValue(
        Readable.from(['zip']) as unknown as ReturnType<typeof archiveService.getArchiveStream>,
      )
      vi.mocked(archiveService.deleteArchive).mockResolvedValue(undefined)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/download?includeGit=true&includePaths=src,docs', { method: 'GET' })

      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('application/zip')
      // Both forms of the name, per RFC 6266: the quoted one for a client
      // that reads only that, and the extended one carrying the real name.
      expect(res.headers.get('Content-Disposition')).toBe(
        'attachment; filename="test-repo.zip"; filename*=UTF-8\'\'test-repo.zip',
      )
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
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      vi.mocked(archiveService.createRepoArchive).mockRejectedValue(new Error('archive failed'))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/1/download', { method: 'GET' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('archive failed')
    })
  })

  describe('POST /:id/reset-permissions upstream failure', () => {
    it('should return 500 when the upstream dispose fails', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      const forward = vi.fn(async () => new Response('nope', { status: 500 }))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient({ forward }))
      const res = await app.request('/1/reset-permissions', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('Failed to reset permissions')
    })

    it('should return 500 when forwarding throws', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 1 }))
      const forward = vi.fn(async () => {
        throw new Error('forward failed')
      })

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient({ forward }))
      const res = await app.request('/1/reset-permissions', { method: 'POST' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('forward failed')
    })
  })

  describe('assistant repo id 0', () => {
    const assistantRepo = createMockRepo({ id: 0, localPath: 'assistant', fullPath: '/tmp/repos/assistant' })

    it('should return assistant mode status for the assistant repo on GET', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)
      vi.mocked(buildAssistantRepo).mockReturnValue(assistantRepo)
      const status: AssistantModeStatus = {
        repoId: 0,
        directory: '/tmp/repos/assistant',
        relativePath: 'repos/assistant',
        files: {
          agentsMd: { path: '/tmp/repos/assistant/AGENTS.md', exists: true, created: false },
          opencodeJson: { path: '/tmp/repos/assistant/opencode.json', exists: true, created: false },
        },
      }
      vi.mocked(getAssistantModeStatus).mockResolvedValue(status)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/0/assistant-mode', { method: 'GET' })

      expect(res.status).toBe(200)
      const body = await res.json() as AssistantModeStatus
      expect(body.repoId).toBe(0)
      expect(getAssistantModeStatus).toHaveBeenCalledWith(assistantRepo)
    })

    it('should initialize assistant mode for the assistant repo on POST', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)
      vi.mocked(buildAssistantRepo).mockReturnValue(assistantRepo)
      const status: AssistantModeStatus = {
        repoId: 0,
        directory: '/tmp/repos/assistant',
        relativePath: 'repos/assistant',
        files: {
          agentsMd: { path: '/tmp/repos/assistant/AGENTS.md', exists: true, created: true },
          opencodeJson: { path: '/tmp/repos/assistant/opencode.json', exists: true, created: true },
        },
      }
      vi.mocked(ensureAssistantMode).mockResolvedValue(status)

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/0/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwriteAgentsMd: true }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as AssistantModeStatus
      expect(body.repoId).toBe(0)
      expect(ensureAssistantMode).toHaveBeenCalledWith(assistantRepo, { overwriteAgentsMd: true })
    })

    it('should return 500 when the assistant mode status throws', async () => {
      vi.mocked(db.getRepoById).mockReturnValue(null)
      vi.mocked(buildAssistantRepo).mockReturnValue(assistantRepo)
      vi.mocked(getAssistantModeStatus).mockRejectedValue(new Error('assistant failed'))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/0/assistant-mode', { method: 'GET' })

      expect(res.status).toBe(500)
      const body = await res.json() as { error: string }
      expect(body.error).toBe('assistant failed')
    })
  })

  describe('access guard 不泄露仓库是否存在', () => {
    it('a repo that exists but is not yours answers exactly like one that does not', async () => {
      // Same status for both, so sweeping ids reveals nothing about which
      // repositories are on this server. The guard used to answer 403 when the
      // row existed and 404 when it did not.
      //
      // It is asked on a door the manager still serves: the project's own
      // doors moved to the layer, and the guard lets those past - so asking
      // it about them would have tested nothing.
      const stranger = { id: 'stranger-1', role: 'user', username: 'stranger' }
      const mockOwnerRow = (row: { user_id: string } | undefined) => {
        vi.mocked(mockDb.prepare).mockReturnValue({ get: () => row, all: () => [], run: () => undefined } as never)
      }
      mockOwnerRow({ user_id: 'someone-else' })
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 42, userId: 'someone-else' }))
      mockOwnerRow({ user_id: 'someone-else' })

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const withSession = new Hono<{ Variables: { user: { id: string; role: string; username: string } } }>()
        .use('*', async (c, next) => {
          c.set('user', stranger as never)
          await next()
        })
        .route('/', app)

      const denied = await withSession.request('/42/access', { method: 'POST' })
      mockOwnerRow(undefined)
      const absent = await withSession.request('/99/access', { method: 'POST' })

      expect(denied.status, '存在的仓库与不存在的仓库必须给出同一个状态码').toBe(absent.status)
      expect(denied.status).toBe(404)
    })
  })
  describe('git 凭据按仓库归属人的命名空间校验', () => {
    it('a key saved under the owner is accepted for their repository', async () => {
      // The write path for credentials has always been per-user. This check
      // was the last place still reading the process-wide namespace, so every
      // key a person had saved was rejected here with "Credential not found" -
      // and the suite stayed green, because nothing set a credential through
      // this route for a non-default owner.
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 42, userId: 'owner-1' }))
      vi.mocked(db.setRepoGitCredentialId).mockReturnValue(undefined)
      mockGetSettings.mockReturnValue({
        preferences: { gitCredentials: [{ id: 'cred-1', name: 'k', host: 'github.com', token: 't' }] },
      })

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const res = await app.request('/42/git-credential', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credentialId: 'cred-1' }),
      })

      expect(mockGetSettings).toHaveBeenCalledWith('owner-1')
      expect(res.status, '用户自己存的凭据被判成不存在').toBe(200)
    })
  })

  describe('搬走的那几扇门不再是门', () => {
    // The project's own doors moved behind the layer, and the manager does
    // not serve them any more. It used to answer them anyway: the access
    // guard sits over every path under a project id, so it answered "no
    // project under that number" for a door that was already gone - and that
    // made one path answer two different ways, "404 Not Found" for a project
    // the caller could reach and the project's sentence for one they could
    // not. A path that answers two ways is saying something other than what
    // it means.
    //
    // So the manager says what is true of the door: there is no such door
    // here. Not the project's sentence - that sentence is about a project,
    // and these paths are not about a project any more.
    //
    // The requests carry a session and name a project that belongs to
    // somebody else, because that is the case where the guard speaks: with no
    // session it has nobody to narrow the request to, and with a project of
    // the caller's own it lets the request past anyway. Only here does the
    // guard answer - so only here can it be caught answering for a door that
    // is gone.
    const stranger = { id: 'stranger-1', role: 'user', username: 'stranger' }

    const MOVED: ReadonlyArray<readonly [string, string]> = [
      ['GET', '/'],
      ['POST', '/'],
      ['GET', '/1'],
      ['PATCH', '/1'],
      ['DELETE', '/1'],
      ['GET', '/1/siblings'],
      ['PUT', '/order'],
      ['POST', '/discover'],
      // The git family went with them. `/git-status-batch` is one segment, so
      // the guard reads it as a project number that is not a number and lets it
      // past - and what answers is the server's own "there is no such door",
      // which is the right answer for a door that is no longer here.
      ['GET', '/1/git/status'],
      ['POST', '/git-status-batch'],
      ['GET', '/1/git/diff?path=a'],
      ['GET', '/1/git/diff-full?path=a'],
      ['POST', '/1/git/fetch'],
      ['POST', '/1/git/pull'],
      ['POST', '/1/git/commit'],
      ['POST', '/1/git/push'],
      ['POST', '/1/git/stage'],
      ['POST', '/1/git/unstage'],
      ['POST', '/1/git/discard'],
      ['GET', '/1/git/commit/abc'],
      ['GET', '/1/git/commit/abc/diff?path=a'],
      ['GET', '/1/git/log'],
      ['POST', '/1/git/reset'],
      ['GET', '/1/git/branches'],
    ]

    for (const [method, path] of MOVED) {
      it(`${method} ${path} 答「没有这扇门」`, async () => {
        vi.mocked(mockDb.prepare).mockReturnValue({
          get: () => ({ user_id: 'someone-else' }),
          all: () => [],
          run: () => undefined,
        } as never)

        const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
        const res = await asSession(app, stranger).request(path, { method })
        const body = await res.text()

        expect(res.status, `${method} ${path} 应该答「没有这扇门」，而不是项目那句话`).toBe(404)
        expect(body, `${method} ${path} 不该拿项目那句话作答`).not.toContain('No project is known under id')
      })
    }

    it('留下的门还受护栏管着', async () => {
      // Letting the doors that left past the guard must not have let the rest
      // past it: the guard is the only thing standing between one person's
      // projects and another's reach. A door that stayed has to be answered by
      // the guard - with the project sentence - and not by whatever the door
      // itself would have said, so the sentence is what this checks rather than
      // the status alone.
      const stranger = { id: 'stranger-1', role: 'user', username: 'stranger' }
      vi.mocked(mockDb.prepare).mockReturnValue({
        get: () => ({ user_id: 'someone-else' }),
        all: () => [],
        run: () => undefined,
      } as never)
      vi.mocked(db.getRepoById).mockReturnValue(createMockRepo({ id: 42, userId: 'someone-else' }))

      const app = createRepoRoutes(mockDb, mockGitAuthService, mockScheduleService, createStubOpenCodeClient())
      const withSession = new Hono<{ Variables: { user: { id: string; role: string; username: string } } }>()
        .use('*', async (c, next) => {
          c.set('user', stranger as never)
          await next()
        })
        .route('/', app)

      const res = await withSession.request('/42/schedules')
      const body = await res.text()

      expect(res.status, '别人的项目不该被打开').toBe(404)
      expect(body, '留下的门该由护栏拿项目那句话作答').toContain('No project is known under id 42')
    })
  })
})
