import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest'
import { Hono } from 'hono'
import type { Database } from 'bun:sqlite'
import type { GitAuthService } from '../../src/services/git-auth'
import type { Repo } from '../../../shared/src/types'
import { createBffRepoGitRoutes } from '../../src/routes/bff/repo-git'
import * as db from '../../src/db/queries'
import { executeCommand } from '../../src/utils/process'

/**
 * The git family, behind the layer.
 *
 * The doors moved here, so their tests moved with them. What changed is the
 * shape of the answer, and where it is mounted:
 *
 * - every answer comes back under the name of what it is - the status, the
 *   statuses, the diff, the commit, the commits, the branches;
 * - a refusal comes back in the layer's envelope, and it says which kind of
 *   refusal it is;
 * - and the project is resolved through `resolveRepo` and narrowed with
 *   `canAccessRepo`, so the test app has to name a person.
 *
 * The behaviour underneath is the manager's - the same service, the same
 * arguments, the same order - so the assertions about what was asked of git are
 * carried over unchanged. `bff-repo-git-access.test.ts` covers who is actually
 * refused; these stand in an owner who can see everything.
 */

vi.mock('bun:sqlite', () => ({
  Database: vi.fn(),
}))

vi.mock('../../src/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

// The batch door narrows by hand rather than through a parent guard, so these
// route-behaviour tests stand in an owner who can see everything.
vi.mock('../../src/auth/ownership', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/auth/ownership')>()
  return { ...actual, canAccessRepo: vi.fn().mockReturnValue(true) }
})

vi.mock('../../src/db/queries', () => ({
  getRepoById: vi.fn(),
}))

// The layer resolves the project through `resolveRepo`; the manager's doors
// read the row straight from `getRepoById`. One row, one answer: the mock
// resolves the way the real one does, so "a project the caller may have" is
// still "a project git is asked about".
vi.mock('../../src/services/repo', () => ({
  resolveRepo: vi.fn((database: unknown, id: number) => db.getRepoById(database as never, id) ?? null),
}))

// The tests that came from `git.test.ts` let git really run and fail on a path
// that is not there; the ones that came from `repo-git.test.ts` stand a fake in
// its place. Both live in this file, so the default is the real command and a
// test that wants a fake says so.
const realProcess = vi.hoisted(() => ({
  executeCommand: undefined as ((args: string[], options?: unknown) => Promise<unknown>) | undefined,
}))

vi.mock('../../src/utils/process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils/process')>()
  realProcess.executeCommand = actual.executeCommand as never
  return { ...actual, executeCommand: vi.fn(actual.executeCommand) }
})

vi.mock('@opencode-manager/shared/config/env', () => ({
  getReposPath: vi.fn(() => '/repos'),
  getWorkspacePath: vi.fn(() => '/tmp/test-workspace'),
  ENV: {
    OPENCODE: { PORT: 5551, HOST: '127.0.0.1' },
    SERVER: { PORT: 5001, HOST: '0.0.0.0', CORS_ORIGIN: '*', NODE_ENV: 'test' },
    AUTH: { SECRET: 'test-secret' },
  },
}))

vi.mock('@opencode-manager/shared/config', () => ({
  DEFAULTS: {
    SSE: {
      RECONNECT_DELAY_MS: 1000,
      MAX_RECONNECT_DELAY_MS: 30000,
      IDLE_GRACE_PERIOD_MS: 120000,
    },
  },
}))

vi.mock('eventsource', () => ({
  EventSource: vi.fn(),
}))

const getRepoByIdMock = db.getRepoById as MockedFunction<typeof db.getRepoById>
const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

const createMockRepo = (overrides: Partial<Repo> = {}): Repo => ({
  id: 1,
  localPath: 'test-repo',
  fullPath: '/nonexistent/path',
  defaultBranch: 'main',
  cloneStatus: 'ready' as const,
  clonedAt: Date.now(),
  ...overrides,
} as Repo)

let mockDatabase: Database
let mockGitAuthService: GitAuthService

beforeEach(() => {
  vi.clearAllMocks()
  // `clearAllMocks` clears calls but not implementations, so the command goes
  // back to the real one here rather than inheriting the last test's fake.
  executeCommandMock.mockReset()
  executeCommandMock.mockImplementation(realProcess.executeCommand as typeof executeCommand)
  mockDatabase = {
    run: vi.fn(),
    prepare: vi.fn(() => ({
      run: vi.fn(),
      get: vi.fn(),
      all: vi.fn(),
      iterate: vi.fn(),
      values: vi.fn(),
    })),
    exec: vi.fn(),
    query: vi.fn(),
    inTransaction: vi.fn(),
    close: vi.fn(),
  } as unknown as Database
  mockGitAuthService = {
    getGitEnvironment: vi.fn().mockReturnValue({}),
  } as unknown as GitAuthService
})

/**
 * The layer, mounted the way the server mounts it: behind a session that names
 * a person, under `/api/bff/repos`.
 */
function createLayerApp(): Hono {
  const app = new Hono()
  app.use('*', async (c, next) => {
    ;(c as unknown as { set: (key: string, value: unknown) => void }).set('user', {
      id: 'me',
      role: 'admin',
      username: 'me',
    })
    await next()
  })
  app.route('/api/bff/repos', createBffRepoGitRoutes(mockDatabase, mockGitAuthService))
  return app
}

describe('Git Routes', () => {
  describe('GET /:id/git/status', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/status')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 500 when git operation fails for non-existent path', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/status')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/fetch', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/fetch', { method: 'POST' })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/fetch', { method: 'POST' })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/pull', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/pull', { method: 'POST' })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/pull', { method: 'POST' })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/push', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/push', { method: 'POST' })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should accept setUpstream parameter', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setUpstream: true }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should work without setUpstream parameter', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/commit', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Test' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when message is missing', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('A commit needs a message')
    })

    it('should accept message and stagedPaths', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Test commit', stagedPaths: ['file1.ts'] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Test' }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/stage', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts'] }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when paths is not an array', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: 'not-an-array' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The paths to stage must be named')
    })

    it('should return 400 when paths is missing', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The paths to stage must be named')
    })

    it('should accept array of paths', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts', 'file2.ts'] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/stage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts'] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/unstage', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/unstage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts'] }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when paths is not an array', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/unstage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: 'not-an-array' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The paths to unstage must be named')
    })

    it('should return 400 when paths is missing', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/unstage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The paths to unstage must be named')
    })

    it('should accept array of paths', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/unstage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts', 'file2.ts'] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/unstage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts'] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('GET /:id/git/log', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/log')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should use default limit when not provided', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/log')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should use custom limit when provided', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/log?limit=5')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/log')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('GET /:id/git/diff', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/diff?path=file.ts')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when path parameter is missing', async () => {
      // The layer names the project before it reads the query, so this door
      // needs a project the caller may have to reach the refusal it is about.
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/diff')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The path to diff must be named')
    })

    it('should accept path parameter', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/diff?path=file.ts')
      await response.text()

      expect([200, 500]).toContain(response.status)
    })

    it('should handle special characters in path', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request(
        '/api/bff/repos/1/git/diff?path=src%2Fcomponents%2FButton.tsx',
      )
      expect([200, 500]).toContain(response.status)
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/diff?path=file.ts')
      expect([200, 500]).toContain(response.status)
    })
  })

  describe('POST /:id/git/reset', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commitHash: 'abc123' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when commitHash is missing', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The commit to reset to must be named')
    })

    it('should accept commitHash parameter', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commitHash: 'abc123' }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue(createMockRepo())
      const response = await createLayerApp().request('/api/bff/repos/1/git/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commitHash: 'abc123' }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })
})

describe('Repo Git Routes', () => {
  describe('POST /git-status-batch', () => {
    it('returns 400 when repoIds is not an array', async () => {
      const response = await createLayerApp().request('/api/bff/repos/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: 'not-an-array' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The body must name the projects by number')
    })

    it('returns 400 when repoIds contains non-numbers', async () => {
      const response = await createLayerApp().request('/api/bff/repos/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 'two', 3] }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The body must name the projects by number')
    })

    it('returns empty object when no repos found', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 2, 3] }),
      })
      const body = await response.json() as { statuses: Record<string, unknown> }

      expect(response.status).toBe(200)
      expect(body.statuses).toEqual({})
    })

    it('returns status for multiple repos', async () => {
      getRepoByIdMock.mockImplementation((_, id) => {
        if (id === 1) return { id: 1, fullPath: '/repo1' } as any
        if (id === 2) return { id: 2, fullPath: '/repo2' } as any
        return null
      })

      executeCommandMock.mockImplementation((args) => {
        if (args.includes('rev-parse')) return Promise.resolve('main')
        if (args.includes('rev-list')) return Promise.resolve('0 0')
        if (args.includes('status')) return Promise.resolve('')
        return Promise.resolve('')
      })

      const response = await createLayerApp().request('/api/bff/repos/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 2] }),
      })
      const body = await response.json() as { statuses: Record<string, unknown> }

      expect(response.status).toBe(200)
      expect(body.statuses).toHaveProperty('1')
      expect(body.statuses).toHaveProperty('2')
    })

    it('skips repos that fail and continues with others', async () => {
      getRepoByIdMock.mockImplementation((_, id) => {
        if (id === 1) return { id: 1, fullPath: '/repo1' } as any
        if (id === 2) return null
        return null
      })

      executeCommandMock.mockImplementation((args) => {
        if (args.includes('rev-parse')) return Promise.resolve('main')
        if (args.includes('rev-list')) return Promise.resolve('0 0')
        if (args.includes('status')) return Promise.resolve('')
        return Promise.resolve('')
      })

      const response = await createLayerApp().request('/api/bff/repos/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 2] }),
      })
      const body = await response.json() as { statuses: Record<string, unknown> }

      expect(response.status).toBe(200)
      expect(body.statuses).toHaveProperty('1')
      expect(body.statuses).not.toHaveProperty('2')
    })
  })

  describe('GET /:id/git/diff-full', () => {
    it('returns 400 when path parameter is missing', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, localPath: 'test-repo', fullPath: '/repos/test-repo' } as any)
      const response = await createLayerApp().request('/api/bff/repos/1/git/diff-full')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The path to diff must be named')
    })

    it('returns 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/diff-full?path=file.ts')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('returns diff with includeStaged=true', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, localPath: 'test-repo', fullPath: '/repos/test-repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('status')) return Promise.resolve('M  file.ts')
        if (args.includes('rev-parse')) return Promise.resolve('abc123')
        if (args.includes('diff')) return Promise.resolve('+added line')
        return Promise.resolve('')
      })

      const response = await createLayerApp().request(
        '/api/bff/repos/1/git/diff-full?path=file.ts&includeStaged=true',
      )
      const body = await response.json() as { diff: Record<string, unknown> }

      expect(response.status).toBe(200)
      expect(body.diff).toHaveProperty('path')
      expect(body.diff).toHaveProperty('diff')
      expect(body.diff).toHaveProperty('additions')
      expect(body.diff).toHaveProperty('deletions')
    })

    it('returns diff with includeStaged=false', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, localPath: 'test-repo', fullPath: '/repos/test-repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('status')) return Promise.resolve('M  file.ts')
        if (args.includes('rev-parse')) return Promise.resolve('abc123')
        if (args.includes('diff')) return Promise.resolve('-removed line')
        return Promise.resolve('')
      })

      const response = await createLayerApp().request(
        '/api/bff/repos/1/git/diff-full?path=file.ts&includeStaged=false',
      )
      const body = await response.json() as { diff: Record<string, unknown> }

      expect(response.status).toBe(200)
      expect(body.diff).toHaveProperty('deletions')
    })

    it('returns 500 when diff operation fails', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, localPath: 'test-repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('status')) return Promise.resolve('M  file.ts')
        if (args.includes('rev-parse')) return Promise.resolve('abc123')
        if (args.includes('diff')) return Promise.reject(new Error('Diff failed'))
        return Promise.resolve('')
      })

      const response = await createLayerApp().request('/api/bff/repos/1/git/diff-full?path=file.ts')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('GET /:id/git/branches', () => {
    it('returns 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/branches')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('returns branches and status', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('rev-parse')) return Promise.resolve('main')
        if (args.includes('branch')) return Promise.resolve('* main abc123 [origin/main] Initial commit')
        if (args.includes('rev-list')) return Promise.resolve('0 0')
        return Promise.resolve('')
      })

      const response = await createLayerApp().request('/api/bff/repos/1/git/branches')
      const body = await response.json() as { branches?: unknown[]; status?: string }

      expect(response.status).toBe(200)
      expect(body).toHaveProperty('branches')
      expect(body).toHaveProperty('status')
      expect(Array.isArray(body.branches)).toBe(true)
    })

    it('returns 500 when branch operation fails', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))

      const response = await createLayerApp().request('/api/bff/repos/1/git/branches')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/discard', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts'] }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when paths is not an array', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1 } as any)
      const response = await createLayerApp().request('/api/bff/repos/1/git/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: 'not-an-array' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The paths to discard must be named')
    })

    it('should return 400 when paths is missing', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1 } as any)
      const response = await createLayerApp().request('/api/bff/repos/1/git/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The paths to discard must be named')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      // State the failure here instead of inheriting it: vi.clearAllMocks()
      // resets calls but not implementations, so this used to pass only
      // because an earlier test had left a rejecting executeCommand behind.
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))
      const response = await createLayerApp().request('/api/bff/repos/1/git/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts'], staged: false }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('GET /:id/git/commit/:hash', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/commit/abc123')

      expect(response.status).toBe(404)
      const body = await response.json() as { error: { code: string; message: string } }
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when hash is missing', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1 } as any)
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit/')

      expect(response.status).toBeGreaterThanOrEqual(400)
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      // Without a rejecting executeCommand, GitService.getCommitDetails()
      // reads the empty output left by an earlier mockImplementation and
      // returns null - a 404, not the 500 this test is about.
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit/abc123')

      expect(response.status).toBe(500)
      const body = await response.json() as { error: string }
      expect(body).toHaveProperty('error')
    })
  })

  describe('GET /:id/git/commit/:hash/diff', () => {
    it('should return 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await createLayerApp().request('/api/bff/repos/999/git/commit/abc123/diff?path=file.ts')

      expect(response.status).toBe(404)
      const body = await response.json() as { error: { code: string; message: string } }
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when hash is missing', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1 } as any)
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit//diff?path=file.ts')

      expect(response.status).toBeGreaterThanOrEqual(400)
    })

    it('should return 400 when path query parameter is missing', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1 } as any)
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit/abc123/diff')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The path to diff must be named')
    })

    it('should return 500 when git operation fails', async () => {
      getRepoByIdMock.mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      // Same story as the commit-details test above: a stale successful
      // mockImplementation let getCommitDiff() build a diff and return 200.
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))
      const response = await createLayerApp().request('/api/bff/repos/1/git/commit/abc123/diff?path=file.ts')

      expect(response.status).toBe(500)
      const body = await response.json() as { error: string }
      expect(body).toHaveProperty('error')
    })
  })
})
