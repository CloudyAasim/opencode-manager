import { Hono } from 'hono'
import { describe, it, expect, beforeEach, vi, type MockedFunction } from 'vitest'
import type { Database } from 'bun:sqlite'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'
import type { AssistantModeStatus, AssistantWorkspaceContents, Repo } from '@opencode-manager/shared/types'
import { createBffAssistantModeRoutes } from '../../src/routes/bff/assistant-mode'
import { resolveRepo } from '../../src/services/repo'
import {
  ensureAssistantMode,
  getAssistantModeStatus,
  listAssistantWorkspaceContents,
  resetAssistantWorkspace,
} from '../../src/services/assistant-mode'
import { ValidationError } from '../../src/utils/errors'
import { opencodeServerManager } from '../../src/services/opencode-single-server'

/**
 * The assistant's own workspace, behind the layer.
 *
 * Four doors, and all four of them are about one directory: the one the
 * assistant works in, which belongs to the person asking and is named after
 * them.
 *
 * They were the manager's own doors, under a project's number - and the number
 * was decoration. The browser always asked with the assistant's own number,
 * and the one door that reads the directory never looked at the number at all:
 * it answered about the assistant whichever project it was asked with. So the
 * question and the answer were two different things, and a door that answers
 * something other than what it was asked is a door that cannot be reasoned
 * about.
 *
 * So the question is the thing itself now: the assistant's workspace, of the
 * person asking. What these tests hold is the behaviour underneath - the same
 * services, the same arguments - in the layer's shape:
 *
 * - the answers come back under the name of what they are, the status and the
 *   contents, and not as a bare status the client has to learn twice;
 * - a refusal comes back in the layer's envelope, with the layer's own
 *   sentences, and never in the manager's flat `{"error": "..."}`;
 * - the service is asked about the caller's workspace, by the caller's name.
 *   That is the whole point of the move: the number used to stand in for the
 *   name, and the name is what says whose directory this is.
 * - and an account without a name is refused, because the one directory left
 *   for it is the server's - which is shared by every account without a name,
 *   and which the reset door deletes.
 */

const defaultPrepare = () => ({ get: vi.fn(), all: vi.fn(() => []), run: vi.fn() })

const mockDb = {
  prepare: vi.fn(defaultPrepare),
  exec: vi.fn(),
  close: vi.fn(),
  transaction: vi.fn(),
} as unknown as Database

vi.mock('../../src/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

// The layer does not manage the server - it never did, and the old door
// promised the same thing: writing the workspace does not restart the agent.
// The module is mocked so that the promise can be kept honest: a door that
// grew a restart would have to reach for this module to do it.
vi.mock('../../src/services/opencode-single-server', () => ({
  opencodeServerManager: {
    clearStartupError: vi.fn(),
    restart: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('../../src/services/assistant-mode', () => ({
  getAssistantModeStatus: vi.fn(),
  ensureAssistantMode: vi.fn(),
  listAssistantWorkspaceContents: vi.fn(),
  resetAssistantWorkspace: vi.fn(),
}))

/**
 * The project the assistant works in.
 *
 * It is not a row anybody owns: it is built for the person asking, because
 * the directory it points at belongs to them. The mock builds it the same
 * way, so the test can still ask "whose workspace is this?" and get an answer
 * that is about somebody.
 */
function assistantRepoFor(username?: string | null): Repo {
  return {
    id: ASSISTANT_REPO_ID,
    localPath: 'assistant',
    fullPath: `/workspace/users/${username ?? 'unnamed'}/setting/assistant`,
    defaultBranch: 'main',
    cloneStatus: 'ready',
    clonedAt: 0,
    isWorktree: false,
    isLocal: false,
  }
}

vi.mock('../../src/services/repo', () => ({
  resolveRepo: vi.fn((_database: unknown, id: number, principal?: { username?: string | null } | null) => {
    if (id !== ASSISTANT_REPO_ID) return null
    return assistantRepoFor(principal?.username)
  }),
}))

const getAssistantModeStatusMock = getAssistantModeStatus as MockedFunction<typeof getAssistantModeStatus>
const ensureAssistantModeMock = ensureAssistantMode as MockedFunction<typeof ensureAssistantMode>
const listAssistantWorkspaceContentsMock =
  listAssistantWorkspaceContents as MockedFunction<typeof listAssistantWorkspaceContents>
const resetAssistantWorkspaceMock = resetAssistantWorkspace as MockedFunction<typeof resetAssistantWorkspace>
const resolveRepoMock = resolveRepo as MockedFunction<typeof resolveRepo>

/** The envelope every refusal comes back in. */
type LayerError = {
  error: {
    code: string
    message: string
    details?: unknown
  }
}

type SessionUser = { id: string; role: 'admin' | 'user'; username: string | null }

/**
 * The status of somebody's workspace.
 *
 * The directory is named after the account, so the status is too - which is
 * what makes the answers comparable: two people asking get two different
 * directories, and that difference is the point.
 */
function statusFor(username: string): AssistantModeStatus {
  const directory = `/workspace/users/${username}/setting/assistant`
  return {
    repoId: ASSISTANT_REPO_ID,
    directory,
    relativePath: `users/${username}/assistant`,
    files: {
      agentsMd: { path: `${directory}/AGENTS.md`, exists: false, created: false },
      opencodeJson: { path: `${directory}/opencode.json`, exists: false, created: false },
    },
  }
}

function contentsFor(username: string): AssistantWorkspaceContents {
  return {
    directory: `/workspace/users/${username}/setting/assistant`,
    entries: [],
    totalSizeBytes: 0,
    truncated: false,
  }
}

/**
 * The layer, mounted the way the server mounts it: behind a session that names
 * a person, under `/api/bff/assistant-mode`.
 *
 * A request with no session is a request that cannot be placed on a person,
 * and the layer refuses it rather than answering it - so the session is a
 * choice here, not a detail.
 */
function createLayerApp(options: { user?: SessionUser | null } = {}): Hono {
  const {
    user = { id: 'u-1', role: 'user' as const, username: 'alice' },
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
  app.route('/api/bff/assistant-mode', createBffAssistantModeRoutes(mockDb))
  return app
}

beforeEach(() => {
  vi.clearAllMocks()
  // `clearAllMocks` forgets the calls but keeps the implementations, so a test
  // that makes one of these throw leaves it throwing for every test that runs
  // after it. The answers are put back here for the same reason.
  getAssistantModeStatusMock.mockResolvedValue(statusFor('alice'))
  ensureAssistantModeMock.mockResolvedValue(statusFor('alice'))
  listAssistantWorkspaceContentsMock.mockResolvedValue(contentsFor('alice'))
  resetAssistantWorkspaceMock.mockResolvedValue(statusFor('alice'))
})

describe('the assistant\'s own workspace, behind the layer', () => {
  describe('GET /assistant-mode', () => {
    it('answers the status under the name of what it is', async () => {
      const res = await createLayerApp().request('/api/bff/assistant-mode')

      expect(res.status).toBe(200)
      const body = await res.json() as { status: AssistantModeStatus }
      // Not a bare status: a bare status is a shape the client has to learn
      // twice - once here and once for every other family.
      expect(Object.keys(body)).toEqual(['status'])
      expect(body.status.repoId).toBe(ASSISTANT_REPO_ID)
      expect(body.status.relativePath).toBe('users/alice/assistant')
      expect(body.status.files.agentsMd.path).toBe('/workspace/users/alice/setting/assistant/AGENTS.md')
    })

    it('asks the service about the caller\'s own workspace', async () => {
      await createLayerApp().request('/api/bff/assistant-mode')

      // The question is the workspace of the person asking, so the service is
      // asked about that person - by name. The number the browser used to
      // send was decoration, and the name is the thing that says whose
      // directory this is.
      expect(resolveRepoMock).toHaveBeenCalledWith(
        mockDb,
        ASSISTANT_REPO_ID,
        expect.objectContaining({ username: 'alice' }),
      )
      expect(getAssistantModeStatusMock).toHaveBeenCalledTimes(1)
      expect(getAssistantModeStatusMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: ASSISTANT_REPO_ID, localPath: 'assistant' }),
        'alice',
      )
    })

    it('does not write the workspace', async () => {
      await createLayerApp().request('/api/bff/assistant-mode')

      expect(ensureAssistantModeMock).not.toHaveBeenCalled()
    })

    it('refuses when the assistant project cannot be resolved', async () => {
      // The old door answered 404 when the project it named was not there.
      // The layer names the assistant's own project, and if that one cannot
      // be resolved the answer is the same kind of answer: there is no such
      // project, so there is no workspace to talk about.
      resolveRepoMock.mockReturnValueOnce(null)

      const res = await createLayerApp().request('/api/bff/assistant-mode')

      expect(res.status).toBe(404)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toBe('No project is known under id 0')
      expect(getAssistantModeStatusMock).not.toHaveBeenCalled()
    })

    it('answers about the asker, and not about the last asker', async () => {
      // The same door, a different person: the answer follows the caller.
      // A door that answered about whoever asked last would be a door
      // answering about somebody else.
      getAssistantModeStatusMock.mockResolvedValue(statusFor('bob'))

      const res = await createLayerApp({ user: { id: 'u-2', role: 'user', username: 'bob' } })
        .request('/api/bff/assistant-mode')

      expect(res.status).toBe(200)
      const body = await res.json() as { status: AssistantModeStatus }
      expect(body.status.relativePath).toBe('users/bob/assistant')
      expect(getAssistantModeStatusMock).toHaveBeenCalledWith(expect.anything(), 'bob')
    })
  })

  describe('GET /assistant-mode/contents', () => {
    it('answers what is in the directory, under the name of what it is', async () => {
      const res = await createLayerApp().request('/api/bff/assistant-mode/contents')

      expect(res.status).toBe(200)
      const body = await res.json() as { contents: AssistantWorkspaceContents }
      expect(Object.keys(body)).toEqual(['contents'])
      expect(body.contents.directory).toBe('/workspace/users/alice/setting/assistant')
      expect(body.contents.entries).toEqual([])
      expect(body.contents.totalSizeBytes).toBe(0)
      expect(body.contents.truncated).toBe(false)
    })

    it('asks about the caller\'s own directory', async () => {
      await createLayerApp().request('/api/bff/assistant-mode/contents')

      expect(listAssistantWorkspaceContentsMock).toHaveBeenCalledTimes(1)
      expect(listAssistantWorkspaceContentsMock).toHaveBeenCalledWith('alice')
    })
  })

  describe('POST /assistant-mode', () => {
    it('writes the workspace and answers the status', async () => {
      const res = await createLayerApp().request('/api/bff/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwriteAgentsMd: true }),
      })

      expect(res.status).toBe(200)
      const body = await res.json() as { status: AssistantModeStatus }
      expect(Object.keys(body)).toEqual(['status'])
      expect(body.status.relativePath).toBe('users/alice/assistant')

      expect(ensureAssistantModeMock).toHaveBeenCalledTimes(1)
      expect(ensureAssistantModeMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: ASSISTANT_REPO_ID, localPath: 'assistant' }),
        { overwriteAgentsMd: true },
        'alice',
      )

      // The old door promised this one: writing the workspace is not a reason
      // to restart the agent, and the layer does not manage the server.
      expect(opencodeServerManager.restart).not.toHaveBeenCalled()
      expect(opencodeServerManager.clearStartupError).not.toHaveBeenCalled()
    })

    it('takes an empty body as a request that says nothing', async () => {
      // The browser sends no body at all when it only wants the workspace
      // written. An empty body is not a broken body - it is a request that
      // says "write it, and overwrite nothing".
      const res = await createLayerApp().request('/api/bff/assistant-mode', { method: 'POST' })

      expect(res.status).toBe(200)
      expect(ensureAssistantModeMock).toHaveBeenCalledWith(expect.anything(), {}, 'alice')
    })

    it('refuses a body that is not JSON', async () => {
      const res = await createLayerApp().request('/api/bff/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not json at all',
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The body must be a JSON object')
      expect(ensureAssistantModeMock).not.toHaveBeenCalled()
    })

    it('refuses a body that is json but not an object', async () => {
      // Three different bodies, three different facts - and the two that are
      // "this is not an object" are said the same way, because they are the
      // same fact: the door cannot read this body. The body that is an object
      // with the wrong fields in it is a different fact, and it says so.
      for (const body of ['"a string"', '[]', 'null']) {
        const res = await createLayerApp().request('/api/bff/assistant-mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        })

        expect(res.status, `body ${body} 竟没有被拒绝`).toBe(400)
        const answer = await res.json() as LayerError
        expect(answer.error.code).toBe('bad_request')
        expect(answer.error.message).toBe('The body must be a JSON object')
      }

      expect(ensureAssistantModeMock).not.toHaveBeenCalled()
    })

    it('refuses a body that does not say what to overwrite', async () => {
      const res = await createLayerApp().request('/api/bff/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overwriteAgentsMd: 'yes please' }),
      })

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The body must say what to overwrite')
      // The details say which field, so a client does not have to read
      // English to know what to fix.
      expect(Array.isArray(body.error.details)).toBe(true)
      const issues = body.error.details as Array<{ path: unknown[] }>
      expect(issues.length).toBeGreaterThan(0)
      expect(issues.map((issue) => issue.path.join('.'))).toContain('overwriteAgentsMd')
      expect(ensureAssistantModeMock).not.toHaveBeenCalled()
    })

    it('refuses when the assistant project cannot be resolved', async () => {
      // The write is refused for the same reason the read is: there is no
      // such project, so there is no workspace to write into.
      resolveRepoMock.mockReturnValueOnce(null)

      const res = await createLayerApp().request('/api/bff/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(404)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toBe('No project is known under id 0')
      expect(ensureAssistantModeMock).not.toHaveBeenCalled()
    })
  })

  describe('POST /assistant-mode/reset', () => {
    it('takes the directory away and answers the status', async () => {
      const res = await createLayerApp().request('/api/bff/assistant-mode/reset', { method: 'POST' })

      expect(res.status).toBe(200)
      const body = await res.json() as { status: AssistantModeStatus }
      expect(Object.keys(body)).toEqual(['status'])
      expect(body.status.relativePath).toBe('users/alice/assistant')

      expect(resetAssistantWorkspaceMock).toHaveBeenCalledTimes(1)
      expect(resetAssistantWorkspaceMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: ASSISTANT_REPO_ID, localPath: 'assistant' }),
        'alice',
      )
    })
  })

  describe('a request that cannot be placed on a person', () => {
    it('refuses rather than answering about somebody else\'s workspace', async () => {
      const res = await createLayerApp({ user: null }).request('/api/bff/assistant-mode')

      expect(res.status).toBe(403)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('forbidden')
      expect(body.error.message).toBe('Only a signed-in person may do this')
      expect(getAssistantModeStatusMock).not.toHaveBeenCalled()
    })

    it('refuses a session that carries no identity behind it', async () => {
      // "No session" and "a session with nobody in it" are two different
      // facts, but they leave the same thing behind: there is nobody to
      // narrow the request to.
      const res = await createLayerApp({ user: { id: '', role: 'user', username: 'alice' } })
        .request('/api/bff/assistant-mode')

      expect(res.status).toBe(403)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('forbidden')
      expect(body.error.message).toBe('Only a signed-in person may do this')
      expect(getAssistantModeStatusMock).not.toHaveBeenCalled()
    })
  })

  describe('an account without a name', () => {
    it('refuses rather than answering about the server\'s own directory', async () => {
      // The directory is named after the account, so an account without a name
      // has no directory of its own. The only one left is the server's - and
      // that one is shared by every account without a name, and the reset
      // door deletes it. So this refuses instead of answering about somebody
      // else's workspace: a workspace that is not yours is not yours to
      // read, and certainly not yours to delete.
      const nameless = { id: 'u-3', role: 'user' as const, username: null }

      const res = await createLayerApp({ user: nameless }).request('/api/bff/assistant-mode')

      expect(res.status).toBe(403)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('forbidden')
      expect(body.error.message).toBe('This account has no name, so it has no assistant workspace of its own')
      expect(getAssistantModeStatusMock).not.toHaveBeenCalled()
    })

    it('refuses the reset door too - the server\'s directory is not the caller\'s to delete', async () => {
      const nameless = { id: 'u-3', role: 'user' as const, username: null }

      const res = await createLayerApp({ user: nameless })
        .request('/api/bff/assistant-mode/reset', { method: 'POST' })

      expect(res.status).toBe(403)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('forbidden')
      expect(body.error.message).toBe('This account has no name, so it has no assistant workspace of its own')
      expect(resetAssistantWorkspaceMock).not.toHaveBeenCalled()
    })
  })

  describe('when the service fails', () => {
    it('answers the refusal the service said, in the layer\'s envelope', async () => {
      getAssistantModeStatusMock.mockRejectedValue(new ValidationError('the directory is not writable'))

      const res = await createLayerApp().request('/api/bff/assistant-mode')

      expect(res.status).toBe(400)
      const body = await res.json() as LayerError
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('the directory is not writable')
    })

    it('answers an unexpected failure of the read in the layer\'s envelope, not in the manager\'s', async () => {
      getAssistantModeStatusMock.mockRejectedValue(new Error('the disk is on fire'))

      const res = await createLayerApp().request('/api/bff/assistant-mode')

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      // The manager used to answer a flat {"error": "..."}, and a client had
      // to learn that dialect a second time. This layer has one way of saying
      // no, and it says which kind of no it is.
      expect(typeof body.error, '这还是 manager 那一套扁平的 {"error": "..."}').toBe('object')
      expect(body.error.code).toBe('internal_error')
      expect(body.error.message).toBe('Something went wrong')
    })

    it('answers an unexpected failure of the write in the layer\'s envelope, not in the manager\'s', async () => {
      ensureAssistantModeMock.mockRejectedValue(new Error('the disk is on fire'))

      const res = await createLayerApp().request('/api/bff/assistant-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })

      expect(res.status).toBe(500)
      const body = await res.json() as LayerError
      // The manager used to answer a flat {"error": "..."}, and a client had
      // to learn that dialect a second time. This layer has one way of saying
      // no, and it says which kind of no it is.
      expect(typeof body.error, '这还是 manager 那一套扁平的 {"error": "..."}').toBe('object')
      expect(body.error.code).toBe('internal_error')
      expect(body.error.message).toBe('Something went wrong')
    })
  })
})
