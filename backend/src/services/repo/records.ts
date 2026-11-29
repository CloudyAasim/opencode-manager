import { createRepo, getRepoByLocalPath, getRepoById, getRepoByUrlAndBranch, getRepoGitCredentialId, ownedBy } from '../../db/queries'
import type { Database } from 'bun:sqlite'
import type { Repo, CreateRepoInput } from '../../types/repo'
import { logger } from '../../utils/logger'
import { getScheduleWorktreesPath } from '@opencode-manager/shared/config/env'
import { reposBase } from '../repo-paths'
import path from 'path'
import { sseAggregator } from '../sse-aggregator'
import { resolveProjectId, isGitMainCheckout } from '../project-id-resolver'
import { listRepos } from '../../db/queries'
import { listActiveScheduleRunWorkspaces } from '../../db/schedules'
import { SettingsService } from '../settings'
import type { OpenCodeClient } from '../opencode/client'
import { canonicalPathSync } from '../../utils/fs-safe'
import { getCurrentBranch } from './branch'
import { canAccessRepoOwner, resolveTenantAccessRoots, type Principal } from '../../auth/ownership'
import { isWithinRoots } from '../../auth/access-scope'
import { probeRepoDirectory } from './directory-state'
import { buildAssistantRepo } from '../assistant-mode'
import { ASSISTANT_REPO_ID } from '@opencode-manager/shared/utils'

/**
 * The project a number names.
 *
 * The assistant is a project too, and it does not always have a row of its
 * own: it is built for the person who is asking, because its directory
 * belongs to them. So a number that names the assistant is answered with a
 * project, and a number that names nothing is answered with nothing.
 */
export function resolveRepo(database: Database, id: number, principal?: Principal | null): Repo | null {
  if (id === ASSISTANT_REPO_ID) {
    const username = principal?.username
    if (username) return buildAssistantRepo(username)
    return getRepoById(database, id) ?? buildAssistantRepo()
  }
  return getRepoById(database, id)
}

/**
 * The row, plus the two facts that are not in the row.
 *
 * `cloneStatus` records what the clone did, not what is on disk now - so a
 * project whose directory was deleted goes on looking perfectly usable
 * unless somebody looks. And the credential it reads with is not in the row
 * either: it is in the settings, under the owner who set it.
 */
export function withRepoSettings(database: Database, repo: Repo): Repo {
  return {
    ...repo,
    gitCredentialId: getRepoGitCredentialId(database, repo.id) ?? undefined,
    directoryExists: probeRepoDirectory(repo.fullPath).directoryExists,
  }
}

export function createRepoRow(
  database: Database,
  params: { name: string; originUrl?: string; localPath: string; fullPath: string; branch?: string; userId?: string | null }
): { repo: Repo; created: boolean } {
  const { originUrl, localPath, fullPath, branch, userId = null } = params

  // Scoped to the owner this row is being created for. Unscoped, a mirror
  // commit for one user would come back as "already exists" pointing at
  // somebody else's row.
  const scope = ownedBy(userId)
  const existing = originUrl
    ? getRepoByUrlAndBranch(database, originUrl, branch, scope)
    : getRepoByLocalPath(database, localPath, scope)

  if (existing) {
    return { repo: existing, created: false }
  }

  const repo = createRepo(database, {
    repoUrl: originUrl,
    localPath,
    sourcePath: fullPath,
    branch,
    defaultBranch: branch || 'main',
    cloneStatus: 'ready',
    clonedAt: Date.now(),
    isLocal: !originUrl,
    userId,
  } as CreateRepoInput)

  return { repo, created: true }
}

export function isRepoInUse(db: Database, repoId: number): boolean {
  const repo = getRepoById(db, repoId)
  if (!repo) {
    return false
  }

  return sseAggregator.getActiveDirectories().includes(repo.fullPath)
}

/**
 * Siblings of a repo: the other checkouts of the same project, plus the
 * OpenCode workspaces sitting next to it.
 *
 * `principal` is required and comes before `gitEnv` on purpose. This used to
 * take neither, call `listRepos` unscoped, and match rows by project id - so
 * asking about your own repo answered with every other tenant's rows, and the
 * workspace pass answered with every other tenant's worktree `fullPath`. Making
 * it optional would have left "a caller forgot" looking exactly like the old
 * behaviour, so there is no default that forgets.
 */
export async function getSiblingRepos(
  database: Database,
  repoId: number,
  principal: Principal,
  gitEnv: Record<string, string>,
  openCodeClient?: OpenCodeClient,
): Promise<Array<Repo & { currentBranch: string | undefined }>> {
  const settingsService = new SettingsService(database)
  const settings = settingsService.getSettings()
  // Same predicate the list endpoint and the delete guard use, so a repo that
  // is not yours cannot appear here either. An ownerless row stays visible to
  // everyone, which is the existing shared-repo rule and not a new one.
  const allRepos = listRepos(database, settings.preferences.repoOrder)
    .filter((repo) => canAccessRepoOwner(repo.userId ?? null, principal))

  const target = allRepos.find((r) => r.id === repoId)
  if (!target || target.cloneStatus !== 'ready') return []

  const targetProjectId = await resolveProjectId(target.fullPath)
  if (!targetProjectId) return []

  const ready = allRepos.filter((r) => r.cloneStatus === 'ready')
  const withProjectIds = await Promise.all(
    ready.map(async (repo) => ({
      repo,
      projectId: await resolveProjectId(repo.fullPath).catch(() => null),
    })),
  )

  const matching = withProjectIds
    .filter((entry) => entry.projectId === targetProjectId)
    .map((entry) => entry.repo)

  const repoSiblings = await Promise.all(
    matching.map(async (repo) => ({
      ...repo,
      currentBranch: (await getCurrentBranch(repo, gitEnv)) ?? undefined,
    })),
  )

  if (!openCodeClient) return repoSiblings

  try {
    const workspaces = await openCodeClient.getJson<Array<{
      id: string
      type: string
      name: string | null
      branch: string | null
      directory: string | null
      projectID: string
    }>>('/experimental/workspace', { directory: target.fullPath })

    const knownDirectories = new Set(repoSiblings.map((repo) => canonicalPathSync(path.resolve(repo.fullPath))))
    const targetDirectory = canonicalPathSync(path.resolve(target.fullPath))
    const reposRoot = canonicalPathSync(path.resolve(reposBase()))
    const scheduleWorktreeRoot = canonicalPathSync(path.resolve(getScheduleWorktreesPath()))

    const activeRuns = listActiveScheduleRunWorkspaces(database)
    const activeRunWorkspaceIds = new Set(activeRuns.map((run) => run.workspaceId).filter((id): id is string => id !== null))
    const activeRunDirectories = new Set(
      activeRuns.map((run) => run.worktreePath).filter((p): p is string => p !== null).map((p) => canonicalPathSync(path.resolve(p))),
    )

    // A worktree row has no owner to check, so its directory is the only thing
    // that can be checked. OpenCode reports every workspace under the project,
    // across tenants, and each one becomes a `fullPath` in the response - the
    // same field the sidebar renders and the browser is then handed.
    //
    // The caller's *tenant* roots, not their server-wide ones: an
    // administrator's project list is their own, so another account's
    // worktree directory is not a sibling of theirs. The administrator keeps
    // the whole workspace in the file browser, which is the server-side reach.
    const scopeRoots = resolveTenantAccessRoots(database, principal)

    const candidates = workspaces.filter((workspace) => {
      if (workspace.projectID !== targetProjectId) return false
      if (!workspace.directory) return false
      if (scopeRoots && !isWithinRoots(workspace.directory, scopeRoots)) return false

      const workspaceDirectory = canonicalPathSync(path.resolve(workspace.directory))
      if (workspaceDirectory === targetDirectory) return false
      if (workspaceDirectory === reposRoot) return false
      if (workspaceDirectory.startsWith(`${scheduleWorktreeRoot}${path.sep}`)) return false
      if (activeRunWorkspaceIds.has(workspace.id)) return false
      if (activeRunDirectories.has(workspaceDirectory)) return false
      if (knownDirectories.has(workspaceDirectory)) return false

      return true
    })

    const mainChecks = await Promise.all(
      candidates.map((workspace) => isGitMainCheckout(workspace.directory!).catch(() => false)),
    )

    const uniqueWorkspaces = new Map<string, typeof candidates[number]>()
    candidates
      .filter((_, index) => !mainChecks[index])
      .forEach((workspace) => {
        const directory = canonicalPathSync(path.resolve(workspace.directory!))
        if (!uniqueWorkspaces.has(directory)) {
          uniqueWorkspaces.set(directory, workspace)
        }
      })

    const workspaceSiblings = Array.from(uniqueWorkspaces.values())
      .map((workspace) => ({
        id: -1,
        repoUrl: target.repoUrl,
        localPath: workspace.name ?? workspace.id,
        fullPath: workspace.directory!,
        sourcePath: workspace.directory!,
        branch: workspace.branch ?? undefined,
        defaultBranch: target.defaultBranch,
        cloneStatus: 'ready' as const,
        clonedAt: Date.now(),
        isWorktree: true,
        isLocal: true,
        currentBranch: workspace.branch ?? undefined,
        workspaceId: workspace.id,
        workspaceType: workspace.type,
        workspaceName: workspace.name ?? undefined,
      }))

    return [...repoSiblings, ...workspaceSiblings]
  } catch (error) {
    logger.warn('Failed to list OpenCode workspaces:', error)
    return repoSiblings
  }
}
