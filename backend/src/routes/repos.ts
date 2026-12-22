import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { Database } from 'bun:sqlite'
import type { Repo } from '@opencode-manager/shared/types'
import { AssistantModeInitRequestSchema } from '@opencode-manager/shared/schemas'
import { canAccessRepo, principalFrom, type Principal } from '../auth/ownership'
import type { Session } from '../auth'
import * as repoService from '../services/repo'
import { logger } from '../utils/logger'
import { projectNotFoundResponse } from '../utils/errors'
import { getErrorMessage, getStatusCode } from '../utils/error-utils'
import { createScheduleRoutes } from './schedules'
import type { ScheduleService } from '../services/schedules'
import { ensureAssistantMode, getAssistantModeStatus, listAssistantWorkspaceContents, resetAssistantWorkspace } from '../services/assistant-mode'

/**
 * The doors that left for the layer, by the tail of their path.
 *
 * The access guard answers for the paths the manager still serves. For the
 * paths that left it must not: "there is no project under that number" is a
 * fact about a project, and a path that is no longer about a project must not
 * be answered with it - the server's own "there is no such door here" is the
 * honest answer for a door that is gone.
 *
 * The shapes are spelled out rather than matched by a prefix, because a prefix
 * cannot tell `/:id/git-credential` (the manager's) from `/:id/git/status`
 * (the layer's).
 *
 * They are exported so that a gate can check the other way round: every door
 * the manager still has must be covered by the guard, or a door added later
 * would have no guard at all.
 */
export const MOVED_DOOR_TAILS: ReadonlyArray<string> = [
  /** The project itself. */
  '',
  '/siblings',
  '/access',
  '/git-credential',
  '/pull',
  '/download',
  '/reset-permissions',
  '/workspaces',
  '/branch/switch',
  '/branch/create',
]

/**
 * The git family moved as a whole, so every path under `/git/` went with it -
 * and a worktree door names the worktree after it.
 *
 * A prefix, because that family has a door per git operation and the list of
 * them would be a copy of the layer's door list.
 */
export const MOVED_DOOR_PREFIXES: ReadonlyArray<string> = ['/git/', '/workspaces/']

export function isMovedDoorTail(tail: string): boolean {
  return (
    MOVED_DOOR_TAILS.includes(tail) ||
    MOVED_DOOR_PREFIXES.some((prefix) => tail.startsWith(prefix))
  )
}

export function createRepoRoutes(
  database: Database,
  scheduleService: ScheduleService,
) {
  const app = new Hono()

  const currentPrincipal = (c: Parameters<MiddlewareHandler>[0]): Principal | null =>
    principalFrom((c as unknown as { get: (key: string) => Session['user'] | undefined }).get('user'))

  const repoAccessGuard: MiddlewareHandler = async (c, next) => {
    const raw = c.req.param('id')
    const id = Number(raw)
    if (!raw || !Number.isFinite(id)) {
      await next()
      return
    }
    // The doors that left for the layer are not answered for here either: the
    // guard used to say "no project under that number" for a door that was
    // already gone, which made one path answer two ways - "404 Not Found" for
    // a project the caller could reach and "no project under that number" for
    // one they could not - and a path that answers two ways is saying
    // something other than what it means.
    //
    // The guard is still there for every path that *is* the manager's: the
    // work surfaces and the schedules. Only the doors that left are let past,
    // and what answers them is the server's own "not found" - the same answer
    // the manager gives for every path it does not serve.
    const path = c.req.path
    const marker = `/${raw}`
    const at = path.lastIndexOf(marker)
    const tail = at === -1 ? null : path.slice(at + marker.length)
    if (tail !== null && isMovedDoorTail(tail)) {
      await next()
      return
    }
    const principal = currentPrincipal(c)
    if (principal !== null && !canAccessRepo(database, id, principal)) {
      // 404 for both cases, deliberately. Answering 403 when the row exists and
      // 404 when it does not turns the status code into an oracle: a stranger
      // could sweep ids and learn which repositories exist on this server, and
      // the assistant id is a constant, so its existence needed no probing at
      // all. "No project is known under id 5" is one answer to one question:
      // to the person who asked, there is none.
      return projectNotFoundResponse(c, id)
    }
    await next()
  }

  app.use('/:id', repoAccessGuard)
  app.use('/:id/*', repoAccessGuard)

  app.route('/:id/schedules', createScheduleRoutes(scheduleService, database))

  app.get('/:id/assistant-mode', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))

      const repo: Repo | null = repoService.resolveRepo(database, id, currentPrincipal(c))

      if (!repo) {
        return projectNotFoundResponse(c, id)
      }

      const username = currentPrincipal(c)?.username
      const status = username
        ? await getAssistantModeStatus(repo, username)
        : await getAssistantModeStatus(repo)
      return c.json(status)
    } catch (error: unknown) {
      logger.error('Failed to get assistant mode status:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.get('/:id/assistant-mode/contents', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))

      const repo: Repo | null = repoService.resolveRepo(database, id, currentPrincipal(c))

      if (!repo) {
        return projectNotFoundResponse(c, id)
      }

      const username = currentPrincipal(c)?.username
      const contents = await listAssistantWorkspaceContents(username)
      return c.json(contents)
    } catch (error: unknown) {
      logger.error('Failed to list assistant workspace contents:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.post('/:id/assistant-mode/reset', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))

      const repo: Repo | null = repoService.resolveRepo(database, id, currentPrincipal(c))

      if (!repo) {
        return projectNotFoundResponse(c, id)
      }

      const username = currentPrincipal(c)?.username
      const status = await resetAssistantWorkspace(repo, username)
      logger.info(`Reset the assistant workspace for ${username ? `user ${username}` : 'the server'}`)
      return c.json(status)
    } catch (error: unknown) {
      logger.error('Failed to reset the assistant workspace:', error)
      return c.json({ error: getErrorMessage(error) }, getStatusCode(error) as ContentfulStatusCode)
    }
  })

  app.post('/:id/assistant-mode', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))

      const repo: Repo | null = repoService.resolveRepo(database, id, currentPrincipal(c))

      if (!repo) {
        return projectNotFoundResponse(c, id)
      }

      const body = await c.req.json().catch(() => ({}))
      const options = AssistantModeInitRequestSchema.parse(body)

      const username = currentPrincipal(c)?.username
      const status = username
        ? await ensureAssistantMode(repo, options, username)
        : await ensureAssistantMode(repo, options)
      return c.json(status)
    } catch (error: unknown) {
      logger.error('Failed to initialize assistant mode:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  return app
}
