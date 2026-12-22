import { Hono, type Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { Database } from 'bun:sqlite'
import {
  BffGitFailureDetailsSchema,
  BffRepoAccessedResponseSchema,
  BffRepoBranchRequestSchema,
  BffRepoGitCredentialRequestSchema,
  BffRepoPermissionsResetResponseSchema,
  BffRepoResponseSchema,
  BffRepoWorkspaceDeletedResponseSchema,
  BffRepoWorkspaceResponseSchema,
} from '@opencode-manager/shared/api/bff'
import { fail, handle, ok } from '../api-v1/respond'
import { getRepoById, setRepoGitCredentialId, updateLastAccessed } from '../../db/queries'
import { projectIdOf, projectOf } from './project'
import { LAYER_CODE_FOR_GIT_STATUS } from './repo-git'
import { SettingsService } from '../../services/settings'
import {
  createBranch,
  getCurrentBranch,
  pullRepo,
  switchBranch,
  withRepoSettings,
} from '../../services/repo'
import { AgentRefusalError, type ProjectAgentSide } from '../../services/repo/agent-side'
import type { GitAuthService } from '../../services/git-auth'
import { parseGitError } from '../../utils/git-errors'
import { ProjectNotFoundError } from '../../utils/errors'
import { contentDispositionAttachment, downloadFileName } from '@opencode-manager/shared/utils/download'
import { createRepoArchive, getArchiveSize, getArchiveStream, deleteArchive } from '../../services/archive'
import { logger } from '../../utils/logger'
import path from 'path'

/**
 * The work surface: what you do to a project, besides looking at its git state.
 *
 * These nine doors were the manager's own, in the manager's own shape: a bare
 * project for the answers, `{"success": true}` for the two that only say they
 * did it, and a flat `{"error": "..."}` for every refusal - six sentences for
 * six facts, none of which said which fact it was.
 *
 * So they answer here, in one shape: the answers come back under the name of
 * what they are, a refusal is the layer's envelope, and the fact a refusal is
 * about is named in it.
 *
 * Three of them are about work that belongs to the agent - a worktree made or
 * taken away, the permissions a project runs with - so they are asked through
 * the manager's answer rather than named here. The layer asks for the work; it
 * does not know which backend does it.
 */
export function createBffRepoActionRoutes(
  database: Database,
  gitAuthService: GitAuthService,
  agentSide: ProjectAgentSide,
) {
  const app = new Hono()
  const settingsService = new SettingsService(database)

  /**
   * What the backend said it could not do.
   *
   * The sentence is this layer's - the layer is a layer for every backend, so
   * it cannot say "the agent refused" - and what the backend said goes with it
   * in the details.
   */
  function refusal(c: Context, error: AgentRefusalError, sentence: string): Response {
    const status = error.status >= 400 && error.status < 600 ? error.status : 500
    return fail(c, status as ContentfulStatusCode, 'upstream_error', sentence, {
      detail: error.detail,
    })
  }

  /**
   * A git failure, in this layer's envelope.
   *
   * Git's own reasons are finer than this layer's codes - a rejected push and
   * a locked index are both "conflict" here - so the reason travels in the
   * details, where a client can tell them apart, and the sentence a person
   * reads is git's own.
   *
   * The coarse code is the same one the git family answers with for the same
   * status: a client that meets a git failure in either family has to be able
   * to read it the same way.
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
   * The project, in the shape this layer answers in.
   */
  function projectAnswer(c: Context, repo: ReturnType<typeof getRepoById>, currentBranch?: string) {
    return ok(c, BffRepoResponseSchema, {
      repo: { ...withRepoSettings(database, repo!), currentBranch },
    })
  }

  /**
   * A visit that was recorded.
   *
   * The door exists so that the list of projects knows which ones were opened
   * and when. It has nothing else to say, and it says that.
   */
  app.post('/:id/access', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      projectOf(c, database, named.id)
      updateLastAccessed(database, named.id)

      return ok(c, BffRepoAccessedResponseSchema, { accessed: true })
    }),
  )

  /**
   * The git credential this project uses.
   */
  app.patch('/:id/git-credential', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      const { repo } = projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffRepoGitCredentialRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(
          c,
          400,
          'bad_request',
          'The body must name the credential to use',
          parsed.error.issues,
        )
      }

      const credentialId =
        typeof parsed.data.credentialId === 'string' && parsed.data.credentialId.trim() !== ''
          ? parsed.data.credentialId.trim()
          : null

      if (credentialId) {
        const settings = settingsService.getSettings(repo.userId ?? 'default')
        const known = (settings.preferences.gitCredentials ?? []).some(
          (credential) => credential.id === credentialId,
        )
        if (!known) {
          return fail(c, 400, 'bad_request', `No credential is known under "${credentialId}"`)
        }
      }

      setRepoGitCredentialId(database, named.id, credentialId)
      const updated = getRepoById(database, named.id)

      return projectAnswer(c, updated)
    }),
  )

  /**
   * A worktree made for this project.
   */
  app.post('/:id/workspaces', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      const { repo } = projectOf(c, database, named.id)
      if (repo.cloneStatus !== 'ready') {
        // A project that is still being cloned is not a project to make a
        // worktree in, and the answer says the same thing the manager's did:
        // to the person who asked, there is no project to work in.
        throw new ProjectNotFoundError(named.id)
      }

      try {
        const workspace = await agentSide.createWorkspace(repo.fullPath)
        return ok(c, BffRepoWorkspaceResponseSchema, { workspace })
      } catch (error) {
        if (error instanceof AgentRefusalError) {
          return refusal(c, error, 'The workspace could not be made')
        }
        throw error
      }
    }),
  )

  /**
   * A worktree taken away.
   */
  app.delete('/:id/workspaces/:workspaceId', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      const { repo } = projectOf(c, database, named.id)
      if (repo.cloneStatus !== 'ready') {
        throw new ProjectNotFoundError(named.id)
      }
      const workspaceId = c.req.param('workspaceId')

      // The ids of worktrees are this server's own, and they are what a client
      // hands back when it asks for one to be removed. An id that is not one
      // of them does not name a worktree, and saying so is more useful than
      // asking the backend about something that was never there.
      if (!workspaceId.startsWith('wrk')) {
        return fail(c, 400, 'bad_request', 'The workspace id must name a worktree')
      }

      try {
        await agentSide.deleteWorkspace(repo.fullPath, workspaceId)
        return ok(c, BffRepoWorkspaceDeletedResponseSchema, { deleted: true })
      } catch (error) {
        if (error instanceof AgentRefusalError) {
          return refusal(c, error, 'The workspace could not be removed')
        }
        throw error
      }
    }),
  )

  /**
   * This project, brought up to date with its remote.
   */
  app.post('/:id/pull', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      projectOf(c, database, named.id)
      try {
        await pullRepo(database, gitAuthService, named.id)
      } catch (error) {
        return gitFailure(c, error)
      }

      const updated = getRepoById(database, named.id)
      const currentBranch = await getCurrentBranch(updated!, gitAuthService.getGitEnvironment())

      return projectAnswer(c, updated, currentBranch ?? undefined)
    }),
  )

  /**
   * Another branch, checked out.
   */
  app.post('/:id/branch/switch', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffRepoBranchRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'The branch must be named', parsed.error.issues)
      }

      try {
        await switchBranch(database, gitAuthService, named.id, parsed.data.branch)
      } catch (error) {
        return gitFailure(c, error)
      }

      const updated = getRepoById(database, named.id)
      const currentBranch = await getCurrentBranch(updated!, gitAuthService.getGitEnvironment())

      return projectAnswer(c, updated, currentBranch ?? undefined)
    }),
  )

  /**
   * Another branch, made.
   */
  app.post('/:id/branch/create', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      projectOf(c, database, named.id)

      const body = await c.req.json().catch(() => undefined)
      const parsed = BffRepoBranchRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'The branch must be named', parsed.error.issues)
      }

      try {
        await createBranch(database, gitAuthService, named.id, parsed.data.branch)
      } catch (error) {
        return gitFailure(c, error)
      }

      const updated = getRepoById(database, named.id)
      const currentBranch = await getCurrentBranch(updated!, gitAuthService.getGitEnvironment())

      return projectAnswer(c, updated, currentBranch ?? undefined)
    }),
  )

  /**
   * The project, as a file.
   *
   * This one answers in bytes rather than in the envelope: a download is a
   * download, and wrapping it in JSON would only make the browser work harder
   * to save what it asked for.
   */
  app.get('/:id/download', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      const { repo } = projectOf(c, database, named.id)

      const includeGit = c.req.query('includeGit') === 'true'
      const includePathsParam = c.req.query('includePaths')
      const includePaths = includePathsParam
        ? includePathsParam.split(',').map((entry) => entry.trim())
        : undefined

      logger.info(`Starting archive creation for repo ${named.id}: ${repo.fullPath}`)
      const archivePath = await createRepoArchive(repo.fullPath, { includeGit, includePaths })
      const archiveSize = await getArchiveSize(archivePath)
      const archiveStream = getArchiveStream(archivePath)

      archiveStream.on('end', () => {
        deleteArchive(archivePath)
      })

      archiveStream.on('error', () => {
        deleteArchive(archivePath)
      })

      // The name goes through the shared helper, which writes both forms of the
      // header and takes the characters that may not go into a file name out of
      // it. A project directory is not a safe place to read a header from.
      const archiveName = `${downloadFileName(path.basename(repo.fullPath), 'repo')}.zip`

      return new Response(archiveStream as unknown as ReadableStream, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': contentDispositionAttachment(archiveName),
          'Content-Length': archiveSize.toString(),
        },
      })
    }),
  )

  /**
   * The permissions this project runs with, put back.
   */
  app.post('/:id/reset-permissions', (c) =>
    handle(c, async () => {
      const named = projectIdOf(c, c.req.param('id'))
      if ('refusal' in named) return named.refusal

      const { repo } = projectOf(c, database, named.id)

      if (!repo.fullPath) {
        return fail(c, 400, 'bad_request', 'The project has no directory to reset')
      }

      try {
        await agentSide.resetPermissions(repo.fullPath)
        return ok(c, BffRepoPermissionsResetResponseSchema, { permissionsReset: true })
      } catch (error) {
        if (error instanceof AgentRefusalError) {
          // The manager answered 500 for this one whatever the backend said,
          // and it is right: the permissions of a project that could not be
          // put back are simply not put back, and no status the backend
          // happens to have said would describe that better.
          return fail(c, 500, 'internal_error', 'The permissions could not be reset', {
            detail: error.detail,
          })
        }
        throw error
      }
    }),
  )

  return app
}
