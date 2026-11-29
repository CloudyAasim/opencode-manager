import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest'
import { Hono } from 'hono'
import type { Database } from 'bun:sqlite'
import type { GitAuthService } from '../../src/services/git-auth'
import { createRepoGitRoutes } from '../../src/routes/repo-git'
import * as db from '../../src/db/queries'

vi.mock('bun:sqlite', () => ({
  Database: vi.fn(),
}))

vi.mock('../../src/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
  },
}))

// The batch endpoint narrows by hand rather than through the parent
// `/:id/*` guard, so these route-behaviour tests stand in an owner who can see
// everything. `repo-git-access.test.ts` covers who is actually refused.
vi.mock('../../src/auth/ownership', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/auth/ownership')>()
  return { ...actual, canAccessRepo: vi.fn().mockReturnValue(true) }
})

vi.mock('../../src/db/queries', () => ({
  getRepoById: vi.fn(),
}))

vi.mock('../../src/utils/process', () => ({
  executeCommand: vi.fn(),
}))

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

describe('Repo Git Routes', () => {
  let app: Hono
  let bareApp: Hono
  let mockDatabase: Database
  let mockGitAuthService: GitAuthService

  beforeEach(() => {
    vi.clearAllMocks()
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
    // The batch endpoint refuses a request it cannot place on a person, so the
    // mount has to supply one. `bareApp` below is the other half.
    bareApp = createRepoGitRoutes(mockDatabase, mockGitAuthService)
    app = new Hono()
    app.use('*', async (c, next) => {
      ;(c as unknown as { set: (k: string, v: unknown) => void }).set('user', { id: 'me', role: 'admin', username: 'me' })
      await next()
    })
    app.route('/', bareApp)
  })

  describe('POST /git-status-batch', () => {
    it('returns 400 when repoIds is not an array', async () => {
      const response = await app.request('/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: 'not-an-array' }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(400)
      expect(body).toHaveProperty('error', 'repoIds must be an array of numbers')
    })

    it('returns 400 when repoIds contains non-numbers', async () => {
      const response = await app.request('/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 'two', 3] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(400)
      expect(body).toHaveProperty('error', 'repoIds must be an array of numbers')
    })

    it('returns empty object when no repos found', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await app.request('/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 2, 3] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(200)
      expect(body).toEqual({})
    })

    it('returns status for multiple repos', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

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

      const response = await app.request('/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 2] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(200)
      expect(body).toHaveProperty('1')
      expect(body).toHaveProperty('2')
    })

    it('skips repos that fail and continues with others', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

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

      const response = await app.request('/git-status-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoIds: [1, 2] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(200)
      expect(body).toHaveProperty('1')
      expect(body).not.toHaveProperty('2')
    })
  })

  describe('GET /:id/git/diff-full', () => {
    it('returns 400 when path parameter is missing', async () => {
      const response = await app.request('/1/git/diff-full')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(400)
      expect(body).toHaveProperty('error', 'path query parameter is required')
    })

    it('returns 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await app.request('/999/git/diff-full?path=file.ts')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(404)
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('returns diff with includeStaged=true', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      getRepoByIdMock.mockReturnValue({ id: 1, localPath: 'test-repo', fullPath: '/repos/test-repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('status')) return Promise.resolve('M  file.ts')
        if (args.includes('rev-parse')) return Promise.resolve('abc123')
        if (args.includes('diff')) return Promise.resolve('+added line')
        return Promise.resolve('')
      })

      const response = await app.request('/1/git/diff-full?path=file.ts&includeStaged=true')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(200)
      expect(body).toHaveProperty('path')
      expect(body).toHaveProperty('diff')
      expect(body).toHaveProperty('additions')
      expect(body).toHaveProperty('deletions')
    })

    it('returns diff with includeStaged=false', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      getRepoByIdMock.mockReturnValue({ id: 1, localPath: 'test-repo', fullPath: '/repos/test-repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('status')) return Promise.resolve('M  file.ts')
        if (args.includes('rev-parse')) return Promise.resolve('abc123')
        if (args.includes('diff')) return Promise.resolve('-removed line')
        return Promise.resolve('')
      })

      const response = await app.request('/1/git/diff-full?path=file.ts&includeStaged=false')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(200)
      expect(body).toHaveProperty('deletions')
    })

    it('returns 500 when diff operation fails', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      getRepoByIdMock.mockReturnValue({ id: 1, localPath: 'test-repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('status')) return Promise.resolve('M  file.ts')
        if (args.includes('rev-parse')) return Promise.resolve('abc123')
        if (args.includes('diff')) return Promise.reject(new Error('Diff failed'))
        return Promise.resolve('')
      })

      const response = await app.request('/1/git/diff-full?path=file.ts')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('GET /:id/git/branches', () => {
    it('returns 404 when repo does not exist', async () => {
      getRepoByIdMock.mockReturnValue(null)
      const response = await app.request('/999/git/branches')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(404)
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('returns branches and status', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      getRepoByIdMock.mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      executeCommandMock.mockImplementation((args) => {
        if (args.includes('rev-parse')) return Promise.resolve('main')
        if (args.includes('branch')) return Promise.resolve('* main abc123 [origin/main] Initial commit')
        if (args.includes('rev-list')) return Promise.resolve('0 0')
        return Promise.resolve('')
      })

      const response = await app.request('/1/git/branches')
      const body = await response.json() as { branches?: unknown[]; status?: string }

      expect(response.status).toBe(200)
      expect(body).toHaveProperty('branches')
      expect(body).toHaveProperty('status')
      expect(Array.isArray(body.branches)).toBe(true)
    })

    it('returns 500 when branch operation fails', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      getRepoByIdMock.mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))

      const response = await app.request('/1/git/branches')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(500)
      expect(body).toHaveProperty('error')
    })
  })

  describe('POST /:id/git/discard', () => {
    it('should return 404 when repo does not exist', async () => {
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue(null)
      const response = await app.request('/999/git/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: ['file1.ts'] }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(404)
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when paths is not an array', async () => {
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1 } as any)
      const response = await app.request('/1/git/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: 'not-an-array' }),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(400)
      expect(body).toHaveProperty('error', 'paths is required and must be an array')
    })

    it('should return 400 when paths is missing', async () => {
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1 } as any)
      const response = await app.request('/1/git/discard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const body = await response.json() as { error: string }

      expect(response.status).toBe(400)
      expect(body).toHaveProperty('error', 'paths is required and must be an array')
    })

    it('should return 500 when git operation fails', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      // State the failure here instead of inheriting it: vi.clearAllMocks()
      // resets calls but not implementations, so this used to pass only
      // because an earlier test had left a rejecting executeCommand behind.
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))
      const response = await app.request('/1/git/discard', {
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
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue(null)
      const response = await app.request('/999/git/commit/abc123')

      expect(response.status).toBe(404)
      const body = await response.json() as { error: string }
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when hash is missing', async () => {
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1 } as any)
      const response = await app.request('/1/git/commit/')

      expect(response.status).toBeGreaterThanOrEqual(400)
    })

    it('should return 500 when git operation fails', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      // Without a rejecting executeCommand, GitService.getCommitDetails()
      // reads the empty output left by an earlier mockImplementation and
      // returns null - a 404, not the 500 this test is about.
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))
      const response = await app.request('/1/git/commit/abc123')

      expect(response.status).toBe(500)
      const body = await response.json() as { error: string }
      expect(body).toHaveProperty('error')
    })
  })

  describe('GET /:id/git/commit/:hash/diff', () => {
    it('should return 404 when repo does not exist', async () => {
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue(null)
      const response = await app.request('/999/git/commit/abc123/diff?path=file.ts')

      expect(response.status).toBe(404)
      const body = await response.json() as { error: string }
      expect(body.error).toMatch(/^No project is known under id \d+$/)
    })

    it('should return 400 when hash is missing', async () => {
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1 } as any)
      const response = await app.request('/1/git/commit//diff?path=file.ts')

      expect(response.status).toBeGreaterThanOrEqual(400)
    })

    it('should return 400 when path query parameter is missing', async () => {
      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1 } as any)
      const response = await app.request('/1/git/commit/abc123/diff')
      const body = await response.json() as { error: string }

      expect(response.status).toBe(400)
      expect(body).toHaveProperty('error', 'path query parameter is required')
    })

    it('should return 500 when git operation fails', async () => {
      const { executeCommand } = await import('../../src/utils/process')
      const executeCommandMock = executeCommand as MockedFunction<typeof executeCommand>

      ;(db.getRepoById as MockedFunction<typeof db.getRepoById>).mockReturnValue({ id: 1, fullPath: '/path/to/repo' } as any)
      // Same story as the commit-details test above: a stale successful
      // mockImplementation let getCommitDiff() build a diff and return 200.
      executeCommandMock.mockRejectedValue(new Error('Git operation failed'))
      const response = await app.request('/1/git/commit/abc123/diff?path=file.ts')

      expect(response.status).toBe(500)
      const body = await response.json() as { error: string }
      expect(body).toHaveProperty('error')
    })
  })
})
