import { Hono, type Context } from 'hono'
import type { Database } from 'bun:sqlite'
import {
  BffRepoDeleteResponseSchema,
  BffRepoDiscoverResponseSchema,
  BffRepoListResponseSchema,
  BffRepoOrderRequestSchema,
  BffRepoOrderResponseSchema,
  BffRepoResponseSchema,
  BffRepoSiblingsResponseSchema,
} from '@opencode-manager/shared/api/bff'
import {
  CreateRepoRequestSchema,
  DiscoverReposRequestSchema,
  PROJECT_SOURCE_REQUIRED,
  UpdateRepoRequestSchema,
} from '@opencode-manager/shared/schemas'
import { canAccessRepo, canAccessRepoOwner, principalFrom } from '../../auth/ownership'
import type { Session } from '../../auth'
import { fail, handle, ok } from '../api-v1/respond'
import { getRepoById, listRepos, updateRepoName } from '../../db/queries'
import { SettingsService } from '../../services/settings'
import {
  cloneRepo,
  deleteRepoFiles,
  discoverLocalRepos,
  getCurrentBranch,
  initLocalRepo,
  reconcileUserRepos,
  resolveRepo,
  withRepoSettings,
} from '../../services/repo'
import type { ProjectAgentSide } from '../../services/repo/agent-side'
import type { GitAuthService } from '../../services/git-auth'
import type { ScheduleService } from '../../services/schedules'
import { logger } from '../../utils/logger'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'
import {
  ProjectNotFoundError,
  ProjectNotYoursError,
  UnattributedRequestError,
} from '../../utils/errors'

/**
 * The assistant project is not a project of anybody's.
 *
 * It is the directory the agent keeps its own notes in, and it is shared by
 * every account on the server - which is why renaming it or deleting it is
 * refused with the same sentence both times: it is one rule, and a rule that
 * was said two ways would have been two rules to read.
 */
const ASSISTANT_PROJECT_UNCHANGEABLE = 'The assistant project cannot be changed'

/**
 * The projects.
 *
 * A project is the thing the browser calls a project: a checkout it can open
 * a conversation in. The browser used to ask the manager for them itself -
 * twenty doors, in the manager's own shape: a bare array for the listing, and
 * a flat `{"error": "..."}` for everything that went wrong.
 *
 * So the browser knew two ways of hearing "no" about the same kind of thing,
 * and the sentences it heard were the manager's. Worse, the listing came back
 * as a bare array - so a list that was refused and a list that was empty
 * looked the same, and the client read the refusal as "there are no
 * projects", which is a different fact and a much worse one.
 *
 * And "there is no project under that number" was said six different ways in
 * this server - "Repo not found", "Repository not found", "Repository with
 * id 5 not found", "Repo not found: 5" and two more. Six sentences for one
 * fact, on one screen, from one server.
 *
 * So the family is here now, in one place, answering in one shape:
 *
 * - the answers come back under the name of what they are - the projects,
 *   the project, the other checkouts, what was found on disk;
 * - a refusal is a refusal, in the layer's envelope, and it says which kind
 *   of refusal it is;
 * - and the sentence that says a project is not there says it once, for
 *   every door in this server that has to say it.
 *
 * Where a project actually sits on the disk is the manager's business, and
 * this layer does not know it: it is supposed to say the same thing to every
 * backend.
 */
export function createBffRepoRoutes(
  database: Database,
  gitAuthService: GitAuthService,
  scheduleService: ScheduleService,
  agentSide: ProjectAgentSide,
) {
  const app = new Hono<{
    Variables: {
      session: Session['session']
      user: Session['user']
    }
  }>()

  /**
   * Which project the client named.
   *
   * A number that is not a number is a question that cannot be answered -
   * said here, once, rather than left to whatever happens to happen when it
   * is read as one.
   */
  function projectIdOf(
    c: Context,
    raw: string | undefined,
  ): { id: number } | { refusal: Response } {
    if (raw === undefined || !/^\d+$/.test(raw)) {
      return { refusal: fail(c, 400, 'bad_request', 'The project id must be a number') }
    }

    return { id: Number(raw) }
  }

  /**
   * The project a number names, if the caller may have it.
   *
   * There are two reasons there might not be one: it is not here, or it is
   * not the caller's. They are answered with the same sentence and the same
   * status, because a status code that told them apart would let anybody
   * sweep the numbers and learn which projects are on this server - and the
   * assistant's number is a constant, so its existence needed no probing at
   * all. "No project is known under id 5" is true in both cases: to the
   * person who asked, there is none.
   */
  function projectOf(c: Context, id: number) {
    const principal = principalFrom(c.get('user'))
    if (!principal) throw new UnattributedRequestError()

    const repo = resolveRepo(database, id, principal)
    if (!repo || !canAccessRepo(database, id, principal)) {
      throw new ProjectNotFoundError(id)
    }

    return { principal, repo }
  }

  /**
   * The projects.
   *
   * A list that cannot be attributed has no tenant to be filtered against,
   * and reading it as "the default account" is how a request ends up answered
   * with somebody else's projects.
   */
  app.get('/', (c) =>
    handle(c, async () => {
      const principal = principalFrom(c.get('user'))
      if (!principal) throw new UnattributedRequestError()

      // Before the read, not after: a repository that the assistant or the
      // user put in the projects directory by any means other than this app's
      // own API has no row, and it belongs in this answer rather than the
      // next one. Rate-limited, so navigating the app does not walk the disk.
      await reconcileUserRepos(database, gitAuthService, principal).catch((error: unknown) => {
        logger.warn('Failed to reconcile the projects directory:', error)
      })

      const settingsService = new SettingsService(database)
      const settings = settingsService.getSettings(principal.id)
      const allRepos = listRepos(database, settings.preferences.repoOrder)
      const repos = allRepos.filter((repo) => canAccessRepoOwner(repo.userId ?? null, principal))

      const gitEnv = gitAuthService.getGitEnvironment()
      const withBranches = await Promise.all(
        repos.map(async (repo) => ({
          ...withRepoSettings(database, repo),
          currentBranch:
            repo.id === ASSISTANT_REPO_ID
              ? undefined
              : ((await getCurrentBranch(repo, gitEnv)) ?? undefined),
        })),
      )

      return ok(c, BffRepoListResponseSchema, { repos: withBranches })
    }),
  )

  /**
   * One project.
   */
  app.get('/:id', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      const { repo } = projectOf(c, named.id)

      const currentBranch =
        named.id === ASSISTANT_REPO_ID
          ? undefined
          : ((await getCurrentBranch(repo, gitAuthService.getGitEnvironment())) ?? undefined)

      return ok(c, BffRepoResponseSchema, {
        repo: { ...withRepoSettings(database, repo), currentBranch },
      })
    }),
  )

  /**
   * A project that is made.
   *
   * A project comes from an address or from a folder, and a body that says
   * neither has not named a project - it has named a wish. That refusal is
   * the shape's own sentence, so the shape and the door say the same thing.
   */
  app.post('/', (c) =>
    handle(c, async () => {
      const body = await c.req.json().catch(() => undefined)
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return fail(c, 400, 'bad_request', 'The body is not a project to make')
      }

      const parsed = CreateRepoRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', PROJECT_SOURCE_REQUIRED, parsed.error.issues)
      }

      const principal = principalFrom(c.get('user'))
      if (!principal) throw new UnattributedRequestError()

      logger.info(
        `Creating a project - URL: ${parsed.data.repoUrl ?? ''}, Provider: ${parsed.data.provider || 'auto-detect'}`,
      )

      // Refused before anything is written, the same way `/discover` refuses.
      // A row with no owner is not a neutral "shared" state: `user_id IS NULL`
      // is how the Assistant is stored, so a project that lands without an
      // owner comes back into every account's list at once - and every
      // account can delete it.
      const repo = parsed.data.localPath
        ? await initLocalRepo(
            database,
            gitAuthService,
            parsed.data.localPath,
            parsed.data.branch,
            principal.id,
          )
        : await cloneRepo(database, gitAuthService, parsed.data.repoUrl!, {
            branch: parsed.data.branch,
            directoryName: parsed.data.directoryName,
            useWorktree: parsed.data.useWorktree,
            skipSSHVerification: parsed.data.skipSSHVerification,
            baseBranch: parsed.data.baseBranch,
            userId: principal.id,
          })

      // The row was written with the caller's own id, so this holds - and if
      // it ever does not, the project would have landed in every account's
      // list at once, which is the one outcome this family cannot allow.
      if (!canAccessRepo(database, repo.id, principal)) {
        throw new ProjectNotYoursError()
      }

      return ok(c, BffRepoResponseSchema, { repo: withRepoSettings(database, repo) })
    }),
  )

  /**
   * A project that is named again.
   */
  app.patch('/:id', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      if (named.id === ASSISTANT_REPO_ID) {
        return fail(c, 403, 'forbidden', ASSISTANT_PROJECT_UNCHANGEABLE)
      }

      const { repo } = projectOf(c, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = UpdateRepoRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'That is not a name to write on a project', parsed.error.issues)
      }

      const name = parsed.data.name?.trim()
      updateRepoName(database, named.id, name && name.length > 0 ? name : null)

      const updated = getRepoById(database, named.id)
      return ok(c, BffRepoResponseSchema, {
        repo: withRepoSettings(database, updated ?? repo),
      })
    }),
  )

  /**
   * A project that is no longer there.
   *
   * The delete still happened and the person still asked for it, so it is not
   * a failure. But "deleted, and the conversations are definitely gone" and
   * "deleted, and some conversations are still on disk" must not look the
   * same - the whole bug was silence. Same for a row whose stored path was
   * refused: it leaves the list, and the files it pointed at stay.
   */
  app.delete('/:id', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      if (named.id === ASSISTANT_REPO_ID) {
        return fail(c, 403, 'forbidden', ASSISTANT_PROJECT_UNCHANGEABLE)
      }

      const { repo } = projectOf(c, named.id)

      scheduleService.prepareRepoDelete(named.id)

      // Before the checkout goes away, not after. See session-purge.ts: a
      // directory that no longer exists is exactly the case where "no chats
      // came back" is worth nothing as an answer.
      const purge = await agentSide.purgeConversations(repo.fullPath)

      const outcome = await deleteRepoFiles(database, named.id)

      return ok(c, BffRepoDeleteResponseSchema, {
        deleted: true,
        sessionsDeleted: purge.deleted,
        sessionsPurgeIncomplete: purge.truncated || purge.failed.length > 0,
        filesRemoved: outcome.filesRemoved,
        ...(outcome.refusal ? { refusal: outcome.refusal } : {}),
      })
    }),
  )

  /**
   * The order the projects are in.
   */
  app.put('/order', (c) =>
    handle(c, async () => {
      const principal = principalFrom(c.get('user'))
      if (!principal) throw new UnattributedRequestError()

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffRepoOrderRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'The order must be a list of project numbers', parsed.error.issues)
      }

      // `updateSettings` defaults its owner to `'default'`, so omitting it
      // here wrote every account's order into one shared row while the
      // listing read the caller's own - which made the setting do nothing at
      // all, and left the last writer's order in a namespace nobody reads
      // per-user. Same shape as the git-credential namespace bug: one
      // identity, written under one spelling and read under another.
      const settingsService = new SettingsService(database)
      settingsService.updateSettings({ repoOrder: parsed.data.order }, principal.id)

      return ok(c, BffRepoOrderResponseSchema, { ordered: true })
    }),
  )

  /**
   * The other checkouts of the same project.
   *
   * The agent's own worktrees sit next to them, so this is not only
   * checkouts - and the answer says which is which.
   */
  app.get('/:id/siblings', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      const { principal } = projectOf(c, named.id)

      const siblings = await agentSide.siblings(
        named.id,
        principal,
        gitAuthService.getGitEnvironment(),
      )

      return ok(c, BffRepoSiblingsResponseSchema, { siblings })
    }),
  )

  /**
   * The projects that were found on disk.
   *
   * The scan registers what it finds, so it is refused before it starts if
   * there is no person to register them for.
   */
  app.post('/discover', (c) =>
    handle(c, async () => {
      const principal = principalFrom(c.get('user'))
      if (!principal) throw new UnattributedRequestError()

      const body = await c.req.json().catch(() => undefined)
      const parsed = DiscoverReposRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'Name the folder to look in', parsed.error.issues)
      }

      // Before the scan, not after it. `discoverLocalRepos` *registers* what
      // it finds, attributing each row to the userId it is handed - and a
      // `NULL` owner is not a neutral "shared" state, it is one
      // `canAccessRepoOwner` answers true for every non-admin. So an
      // unattributable request has to be refused before anything is written.
      //
      // The same default as `/git-status-batch` and `/api/logs`, which all
      // used to read "no principal" as "no narrowing" - a filter that does not
      // filter.
      const discovery = await discoverLocalRepos(
        database,
        gitAuthService,
        parsed.data.rootPath,
        parsed.data.maxDepth,
        principal.id,
      )

      return ok(c, BffRepoDiscoverResponseSchema, {
        discovered: {
          ...discovery,
          repos: discovery.repos.filter((repo) => canAccessRepoOwner(repo.userId ?? null, principal)),
        },
      })
    }),
  )

  return app
}
