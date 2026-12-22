import { Hono, type Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { Database } from 'bun:sqlite'
import {
  BffGitBranchListResponseSchema,
  BffGitCommitRequestSchema,
  BffGitCommitResponseSchema,
  BffGitDiffResponseSchema,
  BffGitDiscardRequestSchema,
  BffGitFailureDetailsSchema,
  BffGitLogResponseSchema,
  BffGitPathsRequestSchema,
  BffGitPushRequestSchema,
  BffGitResetRequestSchema,
  BffGitStatusBatchRequestSchema,
  BffGitStatusBatchResponseSchema,
  BffGitStatusResponseSchema,
} from '@opencode-manager/shared/api/bff'
import type { ApiErrorCode } from '@opencode-manager/shared/api/v1'
import { canAccessRepo, principalFrom } from '../../auth/ownership'
import type { Session } from '../../auth'
import { fail, handle, ok } from '../api-v1/respond'
import { projectIdOf, projectOf } from './project'
import { GitService } from '../../services/git/GitService'
import { SettingsService } from '../../services/settings'
import { CredentialProvider } from '../../services/credential-provider'
import type { GitAuthService } from '../../services/git-auth'
import { parseGitError } from '../../utils/git-errors'
import { logger } from '../../utils/logger'
import { CommitNotFoundError, UnattributedRequestError } from '../../utils/errors'

/**
 * The git family.
 *
 * A project's git state is not the project. It is what git says about the
 * checkout on this server's disk right now - which branch it is on, what has
 * changed, what the log says, what a diff looks like - and the browser used to
 * ask the manager for it in the manager's own shape: a bare object for the
 * status, a bare string for a diff, and git's own three-field refusal
 * `{"error": ..., "detail": ..., "code": ...}` for everything that went wrong.
 *
 * So the browser knew a second way of hearing "no" on the same screens where
 * every other family already answered in the layer's. And it could not show
 * that refusal without reading it, so it read it with sentences of its own:
 * it rewrote the server's sentence about a push with no upstream into advice
 * that contradicted it, and it turned every 404 into "Repository or file not
 * found" - which is wrong for a commit, wrong for a branch and wrong for a
 * project.
 *
 * So the family is here, in one place, answering in one shape: every answer
 * comes back under the name of what it is, a refusal is the layer's envelope,
 * and git's own reason travels in the envelope's details - because the layer's
 * vocabulary of codes is a coarse one, and "conflict" alone cannot tell a
 * rejected push from a locked index.
 */
/**
 * What the layer calls the kind of refusal git reported.
 *
 * Git's own vocabulary is finer than this layer's - it has fourteen reasons
 * and this has ten - so the reason itself travels in the details, and this
 * only says which kind of "no" it was. A client that has to tell a rejected
 * push from a locked index reads the reason; a client that only has to say
 * "that did not work" reads this.
 *
 * It is exported because the work surface answers git failures too, and a
 * client that meets one in either family has to read it the same way.
 */
export const LAYER_CODE_FOR_GIT_STATUS: Record<number, ApiErrorCode> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  504: 'upstream_error',
}

export function createBffRepoGitRoutes(database: Database, gitAuthService: GitAuthService) {
  const app = new Hono<{ Variables: { session: Session['session']; user: Session['user'] } }>()
  const settingsService = new SettingsService(database)
  const credentialProvider = new CredentialProvider(database)
  const git = new GitService(gitAuthService, settingsService, credentialProvider)

  /**
   * A git failure, in this layer's envelope.
   *
   * The sentence is git's own summary - it is the one that knows what git said
   * - and it is not rewritten here: a sentence that says a thing twice, once
   * on the server and once in the browser, is two sentences that can disagree.
   */
  function gitFailure(c: Context, error: unknown): Response {
    const info = parseGitError(error)
    return fail(
      c,
      info.statusCode as ContentfulStatusCode,
      LAYER_CODE_FOR_GIT_STATUS[info.statusCode] ?? 'internal_error',
      info.summary,
      BffGitFailureDetailsSchema.parse({ reason: info.code, detail: info.detail || undefined }),
    )
  }

  /**
   * A revision git does not have, said about the thing this door asked for.
   *
   * Git answers "unknown revision" - or "could not parse object" - for a
   * revision that is not there, and the reason that recognises it is the
   * branch's. A door that asked for a commit would otherwise answer "Branch
   * not found. Check the branch name and try again" about a commit: the wrong
   * thing, named. The door knows what it asked for, so it says that instead.
   */
  function commitMissing(error: unknown, hash: string): CommitNotFoundError | null {
    return parseGitError(error).code === 'BRANCH_NOT_FOUND' ? new CommitNotFoundError(hash) : null
  }

  /**
   * What a change to a project answers with.
   *
   * Every door that changes something ends by reading the status again, so a
   * client never has to guess what the change did to the project - and one
   * place says so, rather than each door deciding for itself what to answer.
   */
  async function afterGitChange(
    c: Context,
    id: number,
    change: () => Promise<unknown>,
    commitNamed?: string,
  ): Promise<Response> {
    try {
      await change()
      return ok(c, BffGitStatusResponseSchema, { status: await git.getStatus(id, database) })
    } catch (error) {
      if (commitNamed) {
        const missing = commitMissing(error, commitNamed)
        if (missing) throw missing
      }
      return gitFailure(c, error)
    }
  }

  /**
   * The status of one project.
   */
  app.get('/:id/git/status', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      try {
        return ok(c, BffGitStatusResponseSchema, { status: await git.getStatus(named.id, database) })
      } catch (error) {
        return gitFailure(c, error)
      }
    }),
  )

  /**
   * The statuses of many projects at once.
   *
   * This door does not sit under a project's number, so it is not covered by
   * the shape the manager's own access guard watches - it narrows by hand, and
   * a request it cannot place on a person is refused rather than answered with
   * everything. It used to read "no principal" as "no narrowing" and serve
   * every id asked for: a batch is precisely the shape that sweeps ids, so
   * that is the wrong default.
   *
   * The answer says which projects it could not read. A project that is not in
   * the map is a project this answer says nothing about, and a client that is
   * only handed the map cannot tell "git failed on this one" from "nothing
   * changed here" - which are not the same fact.
   */
  app.post('/git-status-batch', (c) =>
    handle(c, async () => {
      const body = await c.req.json().catch(() => undefined)
      const parsed = BffGitStatusBatchRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(
          c,
          400,
          'bad_request',
          'The body must name the projects by number',
          parsed.error.issues,
        )
      }

      const principal = principalFrom(c.get('user'))
      if (!principal) throw new UnattributedRequestError()

      const allowed = parsed.data.repoIds.filter((id) => canAccessRepo(database, id, principal))

      const BATCH_CONCURRENCY = 3
      const statuses: Record<string, unknown> = {}
      const unreadable: number[] = []
      for (let i = 0; i < allowed.length; i += BATCH_CONCURRENCY) {
        const batch = allowed.slice(i, i + BATCH_CONCURRENCY)
        const results = await Promise.all(
          batch.map(async (id) => {
            try {
              return { id, status: await git.getStatus(id, database) }
            } catch (error: unknown) {
              logger.error(`Failed to get git status for project ${id}:`, error)
              return { id, status: null }
            }
          }),
        )
        for (const result of results) {
          if (result.status === null) unreadable.push(result.id)
          else statuses[String(result.id)] = result.status
        }
      }

      return ok(c, BffGitStatusBatchResponseSchema, { statuses, unreadable })
    }),
  )

  /**
   * The patch text of one file.
   */
  app.get('/:id/git/diff', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const filePath = c.req.query('path')
      if (!filePath) return fail(c, 400, 'bad_request', 'The path to diff must be named')

      try {
        return ok(c, BffGitDiffResponseSchema, {
          diff: await git.getDiff(named.id, filePath, database),
        })
      } catch (error) {
        return gitFailure(c, error)
      }
    }),
  )

  /**
   * One file's diff, with what git counted in it.
   */
  app.get('/:id/git/diff-full', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const filePath = c.req.query('path')
      if (!filePath) return fail(c, 400, 'bad_request', 'The path to diff must be named')

      const includeStaged = c.req.query('includeStaged') === 'true'
      try {
        return ok(c, BffGitDiffResponseSchema, {
          diff: await git.getFullDiff(named.id, filePath, database, includeStaged),
        })
      } catch (error) {
        return gitFailure(c, error)
      }
    }),
  )

  /**
   * Fetching from the remote.
   */
  app.post('/:id/git/fetch', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      return afterGitChange(c, named.id, () => git.fetch(named.id, database))
    }),
  )

  /**
   * Pulling from the remote.
   */
  app.post('/:id/git/pull', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      return afterGitChange(c, named.id, () => git.pull(named.id, database))
    }),
  )

  /**
   * Making a commit.
   */
  app.post('/:id/git/commit', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffGitCommitRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'A commit needs a message', parsed.error.issues)
      }

      return afterGitChange(c, named.id, () =>
        git.commit(named.id, parsed.data.message, database, parsed.data.stagedPaths),
      )
    }),
  )

  /**
   * Pushing to the remote.
   */
  app.post('/:id/git/push', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => ({}))
      const parsed = BffGitPushRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(
          c,
          400,
          'bad_request',
          'The body does not say whether to set the upstream',
          parsed.error.issues,
        )
      }

      return afterGitChange(c, named.id, () =>
        git.push(named.id, { setUpstream: parsed.data.setUpstream ?? false }, database),
      )
    }),
  )

  /**
   * Staging paths.
   */
  app.post('/:id/git/stage', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffGitPathsRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'The paths to stage must be named', parsed.error.issues)
      }

      return afterGitChange(c, named.id, () => git.stageFiles(named.id, parsed.data.paths, database))
    }),
  )

  /**
   * Unstaging paths.
   */
  app.post('/:id/git/unstage', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffGitPathsRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(
          c,
          400,
          'bad_request',
          'The paths to unstage must be named',
          parsed.error.issues,
        )
      }

      return afterGitChange(c, named.id, () =>
        git.unstageFiles(named.id, parsed.data.paths, database),
      )
    }),
  )

  /**
   * Throwing changes away.
   */
  app.post('/:id/git/discard', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffGitDiscardRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(
          c,
          400,
          'bad_request',
          'The paths to discard must be named',
          parsed.error.issues,
        )
      }

      return afterGitChange(c, named.id, () =>
        git.discardChanges(named.id, parsed.data.paths, parsed.data.staged ?? false, database),
      )
    }),
  )

  /**
   * One commit, and the files it touched.
   */
  app.get('/:id/git/commit/:hash', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const hash = c.req.param('hash')
      if (!hash) return fail(c, 400, 'bad_request', 'The commit to read must be named')

      try {
        const commit = await git.getCommitDetails(named.id, hash, database)
        if (!commit) throw new CommitNotFoundError(hash)
        return ok(c, BffGitCommitResponseSchema, { commit })
      } catch (error) {
        if (error instanceof CommitNotFoundError) throw error
        const missing = commitMissing(error, hash)
        if (missing) throw missing
        return gitFailure(c, error)
      }
    }),
  )

  /**
   * One file's diff inside a commit.
   */
  app.get('/:id/git/commit/:hash/diff', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const hash = c.req.param('hash')
      if (!hash) return fail(c, 400, 'bad_request', 'The commit to read must be named')

      const filePath = c.req.query('path')
      if (!filePath) return fail(c, 400, 'bad_request', 'The path to diff must be named')

      try {
        return ok(c, BffGitDiffResponseSchema, {
          diff: await git.getCommitDiff(named.id, hash, filePath, database),
        })
      } catch (error) {
        const missing = commitMissing(error, hash)
        if (missing) throw missing
        return gitFailure(c, error)
      }
    }),
  )

  /**
   * The commits the log has.
   */
  app.get('/:id/git/log', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const limit = parseInt(c.req.query('limit') || '10', 10)
      const branch = c.req.query('branch') || undefined
      try {
        return ok(c, BffGitLogResponseSchema, {
          commits: await git.getLog(named.id, database, limit, branch),
        })
      } catch (error) {
        return gitFailure(c, error)
      }
    }),
  )

  /**
   * Resetting to a commit.
   */
  app.post('/:id/git/reset', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffGitResetRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(
          c,
          400,
          'bad_request',
          'The commit to reset to must be named',
          parsed.error.issues,
        )
      }

      return afterGitChange(
        c,
        named.id,
        () => git.resetToCommit(named.id, parsed.data.commitHash, database),
        parsed.data.commitHash,
      )
    }),
  )

  /**
   * The branches, and how far the current one is from its upstream.
   */
  app.get('/:id/git/branches', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal
      projectOf(c, database, named.id)

      try {
        const branches = await git.getBranches(named.id, database)
        const status = await git.getBranchStatus(named.id, database)
        return ok(c, BffGitBranchListResponseSchema, { branches, status })
      } catch (error) {
        return gitFailure(c, error)
      }
    }),
  )

  return app
}
