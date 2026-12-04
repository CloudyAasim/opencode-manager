import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { Database } from 'bun:sqlite'
import type { Repo } from '@opencode-manager/shared/types'
import { AssistantModeInitRequestSchema } from '@opencode-manager/shared/schemas'
import { getRepoById, updateLastAccessed, setRepoGitCredentialId } from '../db/queries'
import { canAccessRepo, principalFrom, type Principal } from '../auth/ownership'
import type { Session } from '../auth'
import * as repoService from '../services/repo'
import * as archiveService from '../services/archive'
import { SettingsService } from '../services/settings'
import type { OpenCodeClient } from '../services/opencode/client'
import { logger } from '../utils/logger'
import { projectNotFoundResponse } from '../utils/errors'
import { getErrorMessage, getStatusCode } from '../utils/error-utils'
import { contentDispositionAttachment, downloadFileName } from '@opencode-manager/shared/utils/download'
import { createScheduleRoutes } from './schedules'
import type { GitAuthService } from '../services/git-auth'
import { ScheduleService } from '../services/schedules'
import { ensureAssistantMode, getAssistantModeStatus, listAssistantWorkspaceContents, resetAssistantWorkspace } from '../services/assistant-mode'
import path from 'path'

export function createRepoRoutes(
  database: Database,
  gitAuthService: GitAuthService,
  scheduleService: ScheduleService,
  openCodeClient: OpenCodeClient,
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
    // The project itself, the siblings of it and the git operations on it are
    // doors that moved to the layer - the manager does not serve them any
    // more. So the guard does not answer for them either: "there is no such
    // door" and "there is no project under that number" are two different
    // facts, and the guard used to say the second one for a door that was
    // already gone. Which made one path answer two different ways - "404 Not
    // Found" for a project the caller could reach, "no project under that
    // number" for one they could not - and a path that answers two ways is a
    // path that says something else than what it means.
    //
    // The guard is still there for every path that *is* the manager's: the
    // work surfaces, the schedules, and the two doors whose name merely
    // begins with the same three letters - `/:id/git-credential` and
    // `/git-status-batch`. Only the doors that left are let past, and what
    // answers them is the server's own "not found" - the same answer the
    // manager gives for every path it does not serve.
    //
    // `git` as a whole segment is what says which is which: a path that has it
    // as a segment is a git door, and a path that has it inside a name is not.
    const path = c.req.path
    if (
      path.endsWith(`/${raw}`) ||
      path.endsWith('/siblings') ||
      path.includes(`/${raw}/git/`)
    ) {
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

  app.post('/:id/access', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      const repo = getRepoById(database, id)
      
      if (!repo) {
        return projectNotFoundResponse(c, id)
      }
      
      updateLastAccessed(database, id)
      
      return c.json({ success: true })
    } catch (error: unknown) {
      logger.error('Failed to update repo access:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.patch('/:id/git-credential', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      const repo = getRepoById(database, id)

      if (!repo) {
        return projectNotFoundResponse(c, id)
      }

      const body = await c.req.json()
      const credentialId = typeof body.credentialId === 'string' && body.credentialId.trim() !== ''
        ? body.credentialId.trim()
        : null

      if (credentialId) {
        const settingsService = new SettingsService(database)
        // The credential gets read back for *this* repository, so it has to
        // exist in the namespace it will be read from. Checking `'default'`
        // - the namespace every read used before - rejected every key a person
        // had saved under their own account: the write path has always been
        // per-user, and this check was the last place still looking at the
        // process-wide one. Same split as the credential provider, one route
        // further out.
        const settings = settingsService.getSettings(repo.userId ?? 'default')
        if (!(settings.preferences.gitCredentials || []).some((credential) => credential.id === credentialId)) {
          return c.json({ error: 'Credential not found' }, 400)
        }
      }

      setRepoGitCredentialId(database, id, credentialId)
      return c.json(repoService.withRepoSettings(database, repo))
    } catch (error: unknown) {
      logger.error('Failed to update repo git credential:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.delete('/:id/workspaces/:workspaceId', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      if (Number.isNaN(id)) return c.json({ error: 'Invalid repo id' }, 400)

      const repo = getRepoById(database, id)
      if (!repo || repo.cloneStatus !== 'ready') return projectNotFoundResponse(c, id)

      const workspaceId = c.req.param('workspaceId')
      if (!workspaceId.startsWith('wrk')) return c.json({ error: 'Invalid workspace id' }, 400)

      const response = await openCodeClient.forward({
        method: 'DELETE',
        path: `/experimental/workspace/${encodeURIComponent(workspaceId)}`,
        directory: repo.fullPath,
      })

      if (!response.ok) {
        return c.json({ error: await response.text() || 'Failed to delete workspace' }, response.status as ContentfulStatusCode)
      }

      return c.json({ success: true })
    } catch (error: unknown) {
      logger.error('Failed to delete workspace:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.post('/:id/workspaces', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      if (Number.isNaN(id)) return c.json({ error: 'Invalid repo id' }, 400)

      const repo = getRepoById(database, id)
      if (!repo || repo.cloneStatus !== 'ready') return projectNotFoundResponse(c, id)

      const response = await openCodeClient.forward({
        method: 'POST',
        path: '/experimental/workspace',
        directory: repo.fullPath,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'worktree', branch: null }),
      })

      const body = await response.text()
      if (!response.ok) {
        return c.json({ error: body || 'Failed to create workspace' }, response.status as ContentfulStatusCode)
      }

      let workspace: unknown
      try {
        workspace = body ? JSON.parse(body) : { success: true }
      } catch {
        return c.json({ error: 'Failed to create workspace' }, 500)
      }

      return c.json(workspace)
    } catch (error: unknown) {
      logger.error('Failed to create workspace:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.post('/:id/pull', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      await repoService.pullRepo(database, gitAuthService, id)
      
      const repo = getRepoById(database, id)
      return c.json(repo)
    } catch (error: unknown) {
      logger.error('Failed to pull repo:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.post('/:id/branch/switch', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      const repo = getRepoById(database, id)
      
      if (!repo) {
        return projectNotFoundResponse(c, id)
      }
      
      const body = await c.req.json()
      const { branch } = body
      
      if (!branch) {
        return c.json({ error: 'branch is required' }, 400)
      }
      
      await repoService.switchBranch(database, gitAuthService, id, branch)
      
      const updatedRepo = getRepoById(database, id)
      const currentBranch = await repoService.getCurrentBranch(updatedRepo!, gitAuthService.getGitEnvironment())
      
      return c.json({ ...updatedRepo, currentBranch })
    } catch (error: unknown) {
      logger.error('Failed to switch branch:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.post('/:id/branch/create', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      const repo = getRepoById(database, id)
      
      if (!repo) {
        return projectNotFoundResponse(c, id)
      }
      
      const body = await c.req.json()
      const { branch } = body
      
      if (!branch) {
        return c.json({ error: 'branch is required' }, 400)
      }
      
      await repoService.createBranch(database, gitAuthService, id, branch)
      
      const updatedRepo = getRepoById(database, id)
      const currentBranch = await repoService.getCurrentBranch(updatedRepo!, gitAuthService.getGitEnvironment())
      
      return c.json({ ...updatedRepo, currentBranch })
    } catch (error: unknown) {
      logger.error('Failed to create branch:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.get('/:id/download', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      const repo = getRepoById(database, id)

      if (!repo) {
        return projectNotFoundResponse(c, id)
      }

      const repoPath = repo.fullPath
      const repoName = path.basename(repo.fullPath)

      const includeGit = c.req.query('includeGit') === 'true'
      const includePathsParam = c.req.query('includePaths')
      const includePaths = includePathsParam ? includePathsParam.split(',').map(p => p.trim()) : undefined

      const options: import('../services/archive').ArchiveOptions = {
        includeGit,
        includePaths
      }

      logger.info(`Starting archive creation for repo ${id}: ${repoPath}`)
      const archivePath = await archiveService.createRepoArchive(repoPath, options)
      const archiveSize = await archiveService.getArchiveSize(archivePath)
      const archiveStream = archiveService.getArchiveStream(archivePath)

      archiveStream.on('end', () => {
        archiveService.deleteArchive(archivePath)
      })

      archiveStream.on('error', () => {
        archiveService.deleteArchive(archivePath)
      })

      return new Response(archiveStream as unknown as ReadableStream, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': contentDispositionAttachment(`${downloadFileName(repoName, 'repo')}.zip`),
          'Content-Length': archiveSize.toString(),
        }
      })
    } catch (error: unknown) {
      logger.error('Failed to create repo archive:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

  app.post('/:id/reset-permissions', async (c) => {
    try {
      const id = parseInt(c.req.param('id'))
      const repo = getRepoById(database, id)
      
      if (!repo) {
        return projectNotFoundResponse(c, id)
      }

      if (!repo.fullPath) {
        return c.json({ error: 'Repo has no directory to reset' }, 400)
      }

      const response = await openCodeClient.forward({
        method: 'POST',
        path: '/instance/dispose',
        directory: repo.fullPath,
      })
      
      if (!response.ok) {
        const errorText = await response.text()
        logger.error(`Failed to reset permissions for repo ${id}:`, errorText)
        return c.json({ error: 'Failed to reset permissions' }, 500)
      }
      
      logger.info(`Reset permissions for repo ${id} (${repo.fullPath})`)
      return c.json({ success: true })
    } catch (error: unknown) {
      logger.error('Failed to reset permissions:', error)
      return c.json({ error: getErrorMessage(error) }, 500)
    }
  })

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
