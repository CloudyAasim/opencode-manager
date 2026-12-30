import { Hono, type Context } from 'hono'
import type { Database } from 'bun:sqlite'
import {
  BffAssistantModeStatusResponseSchema,
  BffAssistantWorkspaceContentsResponseSchema,
} from '@opencode-manager/shared/api/bff'
import { AssistantModeInitRequestSchema } from '@opencode-manager/shared/schemas'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'
import { fail, handle, ok } from '../api-v1/respond'
import { principalFrom, type Principal } from '../../auth/ownership'
import type { Session } from '../../auth'
import {
  ensureAssistantMode,
  getAssistantModeStatus,
  listAssistantWorkspaceContents,
  resetAssistantWorkspace,
} from '../../services/assistant-mode'
import { resolveRepo } from '../../services/repo'
import { ProjectNotFoundError, UnattributedRequestError } from '../../utils/errors'
import type { Repo } from '@opencode-manager/shared/types'

/**
 * The assistant's own workspace.
 *
 * Four doors, and all four of them are about one directory: the one the
 * assistant works in, which belongs to the person asking and is named after
 * them.
 *
 * They were the manager's own doors, under a project's number - and the number
 * was decoration. The browser always asked with the assistant's own number,
 * and the one door that reads the directory never looked at the number at
 * all: it answered about the assistant whichever project it was asked with.
 * So the question and the answer were two different things, and a door that
 * answers something other than what it was asked is a door that cannot be
 * reasoned about.
 *
 * Here the question is the thing itself: the assistant's workspace, of the
 * person asking. No project is named, so no project's access is at stake, and
 * the workspace is the caller's own - which is what the answers have always
 * been about.
 */
export function createBffAssistantModeRoutes(database: Database) {
  const app = new Hono<{ Variables: { session: Session['session']; user: Session['user'] } }>()

  /**
   * The workspace of the person asking.
   *
   * The directory is named after the account, so an account without a name has
   * no directory of its own. The only one left is the server's - and that one
   * is shared by every account without a name, and the reset door deletes it.
   * So this refuses instead of answering about somebody else's workspace: a
   * workspace that is not yours is not yours to read, and certainly not yours
   * to delete.
   */
  function workspaceOf(
    c: Context,
  ): { principal: Principal; username: string; repo: Repo } | { refusal: Response } {
    const user = (c as unknown as { get: (key: string) => Session['user'] | undefined }).get('user')
    const principal = principalFrom(user)
    if (!principal) {
      throw new UnattributedRequestError()
    }

    const username = principal.username
    if (!username) {
      return {
        refusal: fail(
          c,
          403,
          'forbidden',
          'This account has no name, so it has no assistant workspace of its own',
        ),
      }
    }

    // The assistant is a project too, and it is built for the person asking:
    // its directory belongs to them. So it is resolved the way every project is
    // - by its number - and it comes back already pointing at their own
    // directory.
    const repo = resolveRepo(database, ASSISTANT_REPO_ID, principal)
    if (!repo) {
      throw new ProjectNotFoundError(ASSISTANT_REPO_ID)
    }

    return { principal, username, repo }
  }

  /**
   * The status of the workspace: the files it holds, the skills it has, the
   * agent it was written for.
   */
  app.get('/', (c) =>
    handle(c, async () => {
      const workspace = workspaceOf(c)
      if ('refusal' in workspace) return workspace.refusal

      const status = await getAssistantModeStatus(workspace.repo, workspace.username)
      return ok(c, BffAssistantModeStatusResponseSchema, { status })
    }),
  )

  /**
   * What is in the directory.
   *
   * The assistant's directory is a sibling of the projects directory rather
   * than a child of the file browser's root, so the app had no way to show the
   * person what was in it or let them remove it.
   */
  app.get('/contents', (c) =>
    handle(c, async () => {
      const workspace = workspaceOf(c)
      if ('refusal' in workspace) return workspace.refusal

      const contents = await listAssistantWorkspaceContents(workspace.username)
      return ok(c, BffAssistantWorkspaceContentsResponseSchema, { contents })
    }),
  )

  /**
   * The workspace, written again.
   *
   * The body says what may be overwritten: the two files the app writes
   * itself. Everything the person wrote is kept unless they say otherwise.
   */
  app.post('/', (c) =>
    handle(c, async () => {
      const workspace = workspaceOf(c)
      if ('refusal' in workspace) return workspace.refusal

      const raw = await c.req.text()
      let body: unknown = {}
      if (raw.trim() !== '') {
        try {
          body = JSON.parse(raw)
        } catch {
          return fail(c, 400, 'bad_request', 'The body must be a JSON object')
        }
      }

      // Two different facts, and they are said apart: a body that is not an
      // object at all is not a body this door can read, and a body whose
      // fields are the wrong shape is a body about the wrong thing.
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return fail(c, 400, 'bad_request', 'The body must be a JSON object')
      }

      const parsed = AssistantModeInitRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'The body must say what to overwrite', parsed.error.issues)
      }

      const status = await ensureAssistantMode(workspace.repo, parsed.data, workspace.username)
      return ok(c, BffAssistantModeStatusResponseSchema, { status })
    }),
  )

  /**
   * The directory, taken away and written again.
   *
   * Everything the person put in it is gone, which is the point: it is the way
   * back from having edited the file that keeps the assistant working.
   */
  app.post('/reset', (c) =>
    handle(c, async () => {
      const workspace = workspaceOf(c)
      if ('refusal' in workspace) return workspace.refusal

      const status = await resetAssistantWorkspace(workspace.repo, workspace.username)
      return ok(c, BffAssistantModeStatusResponseSchema, { status })
    }),
  )

  return app
}
