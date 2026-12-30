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
 * The work surface of a project - what you do to a project besides looking
 * at its git state - moved the same way: nine doors that answered in the
 * manager's own shape now answer here, under the name of what they are.
 *
 * The assistant's own workspace moved too, and it moved further: it used to be
 * asked for under a project's number, which was decoration - the browser always
 * asked with the assistant's own, and the door that reads the directory never
 * looked at the number at all. It is now asked for by its own name, so the
 * question and the answer are the same thing.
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

/**
 * A worktree taken away.
 *
 * The layer names the fact that it is gone, and the name is the whole
 * answer: a client that threw the body away would be saying "it is gone"
 * about a door that never said so, and a worktree that is still on disk is
 * exactly what comes back if the project is opened again.
 */
export async function deleteRepoWorkspace(repoId: number, workspaceId: string): Promise<void> {
  const body = await fetchWrapper<{ deleted: boolean }>(
    `${API_BASE_URL}/api/bff/repos/${repoId}/workspaces/${workspaceId}`,
    {
      method: 'DELETE',
    },
  )
  if (body.deleted !== true) {
    throw new FetchError('Unexpected workspace deletion response', 200, 'INVALID_SHAPE')
  }
}

export async function createRepoWorkspace(repoId: number): Promise<RepoWorkspace> {
  const body = await fetchWrapper<{ workspace: RepoWorkspace }>(
    `${API_BASE_URL}/api/bff/repos/${repoId}/workspaces`,
    {
      method: 'POST',
    },
  )
  return body.workspace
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
  const body = await fetchWrapper<{ repo: Repo }>(`${API_BASE_URL}/api/bff/repos/${id}/git-credential`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credentialId }),
  })
  return body.repo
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

/**
 * Why a git door said no.
 *
 * The layer's codes are coarse: it is a layer for every backend, so it
 * cannot say "the credentials were refused" - every git failure that comes
 * back through it carries the same code. So the reason travels in the
 * details, where it is named, and the client reads it from there.
 *
 * That is reading data, not reading the envelope: the client acts on what
 * git said, and the sentence it shows is still the server's own.
 */
function gitFailureReason(error: FetchError): string | undefined {
  const details = error.details
  if (!details || typeof details !== 'object') return undefined
  const reason = (details as { reason?: unknown }).reason
  return typeof reason === 'string' ? reason : undefined
}

export async function switchBranch(id: number, branch: string): Promise<Repo> {
  try {
    const body = await fetchWrapper<{ repo: Repo }>(`${API_BASE_URL}/api/bff/repos/${id}/branch/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch }),
    })
    return body.repo
  } catch (error) {
    // The credentials were refused: that is the one failure a person has to
    // go and fix somewhere else, so it is worth an error of its own.
    //
    // The reason is read out of the details, because the layer's codes are
    // coarse: a refused credential comes back as a git failure with a coarse
    // code, and only the details say which git failure it was.
    if (error instanceof FetchError && gitFailureReason(error) === 'AUTH_FAILED') {
      throw new GitAuthError(error.message, 'AUTH_FAILED')
    }
    throw error
  }
}

export async function createBranch(id: number, branch: string): Promise<Repo> {
  try {
    const body = await fetchWrapper<{ repo: Repo }>(`${API_BASE_URL}/api/bff/repos/${id}/branch/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch }),
    })
    return body.repo
  } catch (error) {
    if (error instanceof FetchError && gitFailureReason(error) === 'AUTH_FAILED') {
      throw new GitAuthError(error.message, 'AUTH_FAILED')
    }
    throw error
  }
}

/**
 * This project, brought up to date with its remote.
 *
 * The git family has a pull of its own, and it answers with the git state.
 * This one answers with the project, because what is done here is done to a
 * project and not to a branch.
 */
export async function pullRepo(id: number): Promise<Repo> {
  const body = await fetchWrapper<{ repo: Repo }>(`${API_BASE_URL}/api/bff/repos/${id}/pull`, {
    method: 'POST',
  })
  return body.repo
}

export interface DownloadOptions {
  includeGit?: boolean
  includePaths?: string[]
}

export async function downloadRepo(id: number, repoName: string, options?: DownloadOptions): Promise<void> {
  const params = new URLSearchParams()
  if (options?.includeGit) params.append('includeGit', 'true')
  if (options?.includePaths?.length) params.append('includePaths', options.includePaths.join(','))

  const url = `${API_BASE_URL}/api/bff/repos/${id}/download${params.toString() ? '?' + params.toString() : ''}`
  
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
  const body = await fetchWrapper<{ permissionsReset: boolean }>(
    `${API_BASE_URL}/api/bff/repos/${id}/reset-permissions`,
    {
      method: 'POST',
    },
  )
  // The permissions are only back if the door said so: a client that threw
  // the body away would be saying "they are back" about a door that never
  // said so, and a project that still runs with the wrong permissions is a
  // project that keeps failing.
  if (body.permissionsReset !== true) {
    throw new FetchError('Unexpected permissions response', 200, 'INVALID_SHAPE')
  }
}

export async function touchRepoActivity(id: number): Promise<void> {
  const body = await fetchWrapper<{ accessed: boolean }>(`${API_BASE_URL}/api/bff/repos/${id}/access`, {
    method: 'POST',
  })
  // The visit is only recorded if the door said so. The list of projects
  // says which ones were opened and when, and that is the only thing this
  // door has to say.
  if (body.accessed !== true) {
    throw new FetchError('Unexpected access response', 200, 'INVALID_SHAPE')
  }
}

/**
 * The assistant's own workspace.
 *
 * It used to be asked for under a project's number, and the number was
 * decoration: the browser always asked with the assistant's own, and the door
 * that reads the directory never looked at the number at all - it answered
 * about the assistant whichever project it was asked with. So the client is
 * asked about the workspace itself now, and it does not have to know that the
 * assistant happens to be a project with a number.
 */
export async function getAssistantModeStatus(): Promise<AssistantModeStatus> {
  const body = await fetchWrapper<{ status: AssistantModeStatus }>(
    `${API_BASE_URL}/api/bff/assistant-mode`,
    {
      method: 'GET',
    },
  )
  return body.status
}

export async function initializeAssistantMode(
  options?: AssistantModeInitRequest
): Promise<AssistantModeStatus> {
  const body = await fetchWrapper<{ status: AssistantModeStatus }>(
    `${API_BASE_URL}/api/bff/assistant-mode`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options ?? {}),
    },
  )
  return body.status
}

export async function getAssistantWorkspaceContents(): Promise<AssistantWorkspaceContents> {
  const body = await fetchWrapper<{ contents: AssistantWorkspaceContents }>(
    `${API_BASE_URL}/api/bff/assistant-mode/contents`,
    {
      method: 'GET',
    },
  )
  return body.contents
}

/**
 * Deletes the assistant directory and writes it again. Everything the user put
 * in it is gone, which is the point: it is the way back from having edited the
 * file that keeps the assistant working.
 */
export async function resetAssistantWorkspace(): Promise<AssistantModeStatus> {
  const body = await fetchWrapper<{ status: AssistantModeStatus }>(
    `${API_BASE_URL}/api/bff/assistant-mode/reset`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    },
  )
  return body.status
}
