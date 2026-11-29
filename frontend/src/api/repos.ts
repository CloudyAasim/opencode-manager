import type { Repo } from './types'
import { FetchError, fetchWrapper, fetchWrapperVoid, fetchWrapperBlob } from './fetchWrapper'
import { API_BASE_URL } from '@/config'
import { REQUEST_TIMEOUTS } from './timeouts'
import { saveFile } from '@/lib/download'
import type { DiscoverReposResponse, AssistantModeStatus, AssistantModeInitRequest, AssistantWorkspaceContents } from '@opencode-manager/shared/types'

/**
 * The projects.
 *
 * The client used to ask the manager for these itself - in the manager's own
 * shape, where a listing came back as a bare array and a refusal came back
 * as a flat `{"error": "..."}`. So the client had to learn a second way of
 * hearing "no" about the same kind of thing.
 *
 * Worse, the listing came back as a bare array: a list that was refused and
 * a list that was empty looked the same, and the client read the refusal as
 * "there are no projects". That is a different fact, and a much worse one.
 *
 * Now the client asks the layer, which answers in one shape: the listing
 * comes back under the name of what it is, and a refusal comes back as the
 * refusal that means it.
 *
 * The doors that are still the manager's own - the git operations, the
 * workspaces, the assistant's own directory - are still asked of the
 * manager, because they are not this family yet.
 */
export interface CreateRepoOptions {
  repoUrl?: string
  localPath?: string
  branch?: string
  directoryName?: string
  useWorktree?: boolean
  skipSSHVerification?: boolean
  baseBranch?: string
}

export async function createRepo(options: CreateRepoOptions = {}): Promise<Repo> {
  const body = await fetchWrapper<{ repo: Repo }>(`${API_BASE_URL}/api/bff/repos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
    // a URL spends up to five minutes inside `git clone` on the server
    timeout: REQUEST_TIMEOUTS.clone,
  })
  return body.repo
}

export async function listRepos(): Promise<Repo[]> {
  const body = await fetchWrapper<{ repos: Repo[] }>(`${API_BASE_URL}/api/bff/repos`)

  // The server checks its own answer against its own shape before it leaves
  // the layer, so this should never happen - and if it does, the truth is
  // "nobody knows", not "there are none". So it is a failure, and it says
  // so: a client that handed the wrong shape on would be saying "there are
  // no projects" about a server that never said that.
  if (!Array.isArray(body?.repos)) {
    throw new FetchError('Unexpected projects response', 200, 'INVALID_SHAPE')
  }

  return body.repos
}

export async function discoverRepos(rootPath: string, maxDepth?: number): Promise<DiscoverReposResponse> {
  const body = await fetchWrapper<{ discovered: DiscoverReposResponse }>(
    `${API_BASE_URL}/api/bff/repos/discover`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rootPath, maxDepth }),
    },
  )
  return body.discovered
}

export async function getRepo(id: number): Promise<Repo> {
  const body = await fetchWrapper<{ repo: Repo }>(`${API_BASE_URL}/api/bff/repos/${id}`)
  return body.repo
}

export type RepoSibling = Repo & {
  currentBranch?: string
  workspaceId?: string
  workspaceType?: string
  workspaceName?: string
}

export function workspaceLabel(workspace: RepoSibling): string {
  return (
    workspace.currentBranch ||
    workspace.branch ||
    workspace.workspaceName ||
    workspace.workspaceId ||
    'workspace'
  )
}

export interface RepoWorkspace {
  id: string
  type: string
  name?: string | null
  branch?: string | null
  directory?: string | null
  projectID?: string
}

export async function getRepoSiblings(id: number): Promise<RepoSibling[]> {
  const body = await fetchWrapper<{ siblings: RepoSibling[] }>(
    `${API_BASE_URL}/api/bff/repos/${id}/siblings`,
  )
  return body.siblings
}

export async function deleteRepoWorkspace(repoId: number, workspaceId: string): Promise<void> {
  return fetchWrapperVoid(`${API_BASE_URL}/api/repos/${repoId}/workspaces/${workspaceId}`, {
    method: 'DELETE',
  })
}

export async function createRepoWorkspace(repoId: number): Promise<RepoWorkspace> {
  return fetchWrapper(`${API_BASE_URL}/api/repos/${repoId}/workspaces`, {
    method: 'POST',
  })
}

export interface RepoDeleteResult {
  /** The project is gone. The rest says what went with it. */
  deleted: true
  /** Conversations removed along with the checkout. */
  sessionsDeleted: number
  /**
   * True when some conversations could not be removed. The repository itself
   * is gone either way, so this is not a failure - but it has to reach the
   * user, because a leftover conversation is exactly what comes back if the
   * project is added again.
   */
  sessionsPurgeIncomplete: boolean
  /**
   * False when the row left the list but nothing on disk was deleted, because
   * the stored path pointed outside the project directory and was refused.
   * Also not a failure - the user asked for it to stop being a project - but
   * the files are still there and saying so is the only honest option.
   */
  filesRemoved: boolean
  refusal?: string
}

export async function deleteRepo(id: number): Promise<RepoDeleteResult> {
  return fetchWrapper<RepoDeleteResult>(`${API_BASE_URL}/api/bff/repos/${id}`, {
    method: 'DELETE',
  })
}

export async function updateRepoGitCredential(id: number, credentialId?: string): Promise<Repo> {
  return fetchWrapper(`${API_BASE_URL}/api/repos/${id}/git-credential`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credentialId }),
  })
}

export async function renameRepo(id: number, name: string | null): Promise<Repo> {
  const body = await fetchWrapper<{ repo: Repo }>(`${API_BASE_URL}/api/bff/repos/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name ?? '' }),
  })
  return body.repo
}

export class GitAuthError extends Error {
  code: string
  constructor(message: string, code: string) {
    super(message)
    this.name = 'GitAuthError'
    this.code = code
  }
}

export async function switchBranch(id: number, branch: string): Promise<Repo> {
  try {
    return await fetchWrapper(`${API_BASE_URL}/api/repos/${id}/branch/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch }),
    })
  } catch (error) {
    if (error instanceof FetchError && error.code === 'AUTH_FAILED') {
      throw new GitAuthError(error.message, error.code)
    }
    throw error
  }
}

interface GitBranch {
  name: string
  type: 'local' | 'remote'
  current: boolean
  upstream?: string
  ahead?: number
  behind?: number
  isWorktree?: boolean
}

export async function listBranches(id: number): Promise<{ branches: GitBranch[], status: { ahead: number, behind: number } }> {
  return fetchWrapper(`${API_BASE_URL}/api/repos/${id}/git/branches`)
}

export async function createBranch(id: number, branch: string): Promise<Repo> {
  try {
    return await fetchWrapper(`${API_BASE_URL}/api/repos/${id}/branch/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch }),
    })
  } catch (error) {
    if (error instanceof FetchError && error.code === 'AUTH_FAILED') {
      throw new GitAuthError(error.message, error.code)
    }
    throw error
  }
}

export interface DownloadOptions {
  includeGit?: boolean
  includePaths?: string[]
}

export async function downloadRepo(id: number, repoName: string, options?: DownloadOptions): Promise<void> {
  const params = new URLSearchParams()
  if (options?.includeGit) params.append('includeGit', 'true')
  if (options?.includePaths?.length) params.append('includePaths', options.includePaths.join(','))

  const url = `${API_BASE_URL}/api/repos/${id}/download${params.toString() ? '?' + params.toString() : ''}`
  
  const blob = await fetchWrapperBlob(url)
  await saveFile(blob, `${repoName}.zip`)
}

export async function updateRepoOrder(order: number[]): Promise<void> {
  return fetchWrapperVoid(`${API_BASE_URL}/api/bff/repos/order`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order }),
  })
}

export async function resetRepoPermissions(id: number): Promise<void> {
  return fetchWrapperVoid(`${API_BASE_URL}/api/repos/${id}/reset-permissions`, {
    method: 'POST',
  })
}

export async function touchRepoActivity(id: number): Promise<void> {
  return fetchWrapperVoid(`${API_BASE_URL}/api/repos/${id}/access`, {
    method: 'POST',
  })
}

export async function getAssistantModeStatus(id: number): Promise<AssistantModeStatus> {
  return fetchWrapper(`${API_BASE_URL}/api/repos/${id}/assistant-mode`, {
    method: 'GET',
  })
}

export async function initializeAssistantMode(
  id: number,  options?: AssistantModeInitRequest
): Promise<AssistantModeStatus> {
  return fetchWrapper(`${API_BASE_URL}/api/repos/${id}/assistant-mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options ?? {}),
  })
}

export async function getAssistantWorkspaceContents(id: number): Promise<AssistantWorkspaceContents> {
  return fetchWrapper(`${API_BASE_URL}/api/repos/${id}/assistant-mode/contents`, {
    method: 'GET',
  })
}

/**
 * Deletes the assistant directory and writes it again. Everything the user put
 * in it is gone, which is the point: it is the way back from having edited the
 * file that keeps the assistant working.
 */
export async function resetAssistantWorkspace(id: number): Promise<AssistantModeStatus> {
  return fetchWrapper(`${API_BASE_URL}/api/repos/${id}/assistant-mode/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
}
