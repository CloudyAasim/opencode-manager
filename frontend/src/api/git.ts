import { useQuery } from '@tanstack/react-query'
import { fetchWrapper, FetchError } from './fetchWrapper'
import { API_BASE_URL } from '@/config'
import type { GitStatusResponse, FileDiffResponse, GitCommit, CommitDetails, GitBranch } from '@/types/git'

/**
 * The git operations on a project.
 *
 * The client used to ask the manager for these in the manager's own shape: a
 * bare object for a status, a bare string for a patch, and git's own refusal
 * with its three fields. It answers in the layer's shape now - everything comes
 * back under the name of what it is, and a refusal is the layer's envelope.
 */

/**
 * What the layer said, under the name it said it under.
 *
 * The server checks its own answer against its own shape before it leaves the
 * layer, so this should never fire - and if it does, the truth is "nobody
 * knows", not "nothing". A client that handed a missing answer on would be
 * saying "nothing has changed here" about a server that never said that.
 */
function named<T>(body: unknown, key: string, what: string): T {
  const record = body as Record<string, unknown> | null
  if (!record || typeof record !== 'object' || record[key] === undefined) {
    throw new FetchError(`Unexpected ${what} response`, 200, 'INVALID_SHAPE')
  }
  return record[key] as T
}

export async function fetchGitStatus(repoId: number): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/status`)
  return named<GitStatusResponse>(body, 'status', 'git status')
}

/**
 * The statuses of several projects, and the ones that could not be read.
 *
 * The two travel together on purpose: a project that is missing from the map
 * is a project this answer says nothing about, and a caller that is handed
 * only the map reads "git failed on this one" as "nothing changed here" -
 * which is not what happened, and is the more reassuring of the two.
 */
export interface ReposGitStatus {
  statuses: Map<number, GitStatusResponse>
  unreadable: number[]
}

export async function fetchReposGitStatus(repoIds: number[]): Promise<ReposGitStatus> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/git-status-batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoIds })
  })
  const statuses = named<Record<string, GitStatusResponse>>(body, 'statuses', 'git statuses')
  return {
    statuses: new Map(Object.entries(statuses).map(([id, status]) => [Number(id), status])),
    unreadable: named<number[]>(body, 'unreadable', 'git statuses'),
  }
}

export async function fetchFileDiff(repoId: number, path: string, includeStaged?: boolean): Promise<FileDiffResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/diff-full`, {
    params: { path, includeStaged },
  })
  return named<FileDiffResponse>(body, 'diff', 'diff')
}

export async function fetchCommitFileDiff(repoId: number, commitHash: string, path: string): Promise<FileDiffResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/commit/${commitHash}/diff`, {
    params: { path },
  })
  return named<FileDiffResponse>(body, 'diff', 'diff')
}

export async function fetchGitDiff(repoId: number, path: string): Promise<{ diff: string }> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/diff`, {
    params: { path },
  })
  const diff = named<unknown>(body, 'diff', 'diff')
  if (typeof diff !== 'string') {
    throw new FetchError('Unexpected diff response', 200, 'INVALID_SHAPE')
  }
  return { diff }
}

export async function fetchGitLog(repoId: number, limit?: number, branch?: string): Promise<{ commits: GitCommit[] }> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/log`, {
    params: { limit, branch },
  })
  return { commits: named<GitCommit[]>(body, 'commits', 'git log') }
}

export async function fetchCommitDetails(repoId: number, hash: string): Promise<CommitDetails> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/commit/${hash}`)
  return named<CommitDetails>(body, 'commit', 'commit')
}

/**
 * The branches of a project, and how far the current one is from its upstream.
 *
 * It used to live in the projects' own client, because the door it asks is
 * named after a project. It is a git door: it answers what git says, and the
 * family it belongs to is this one.
 */
export async function listBranches(repoId: number): Promise<{ branches: GitBranch[], status: { ahead: number, behind: number } }> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/branches`)
  return {
    branches: named<GitBranch[]>(body, 'branches', 'branches'),
    status: named<{ ahead: number, behind: number }>(body, 'status', 'branches'),
  }
}

export async function gitFetch(repoId: number): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/fetch`, {
    method: 'POST',
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export async function gitPull(repoId: number): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/pull`, {
    method: 'POST',
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export async function gitPush(repoId: number, setUpstream: boolean = false): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setUpstream }),
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export async function gitCommit(repoId: number, message: string, stagedPaths?: string[]): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, stagedPaths }),
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export async function gitStageFiles(repoId: number, paths: string[]): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/stage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export async function gitUnstageFiles(repoId: number, paths: string[]): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/unstage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths }),
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export async function gitDiscardFiles(repoId: number, paths: string[], staged: boolean): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/discard`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths, staged }),
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export async function gitReset(repoId: number, commitHash: string): Promise<GitStatusResponse> {
  const body = await fetchWrapper(`${API_BASE_URL}/api/bff/repos/${repoId}/git/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commitHash }),
  })
  return named<GitStatusResponse>(body, 'status', 'git status')
}

export function useGitStatus(repoId: number | undefined) {
  return useQuery({
    queryKey: ['gitStatus', repoId],
    queryFn: () => repoId ? fetchGitStatus(repoId) : Promise.reject(new Error('No repo ID')),
    enabled: !!repoId,
    refetchInterval: false,
  })
}

export function useFileDiff(repoId: number | undefined, path: string | undefined, includeStaged?: boolean) {
  return useQuery({
    queryKey: ['fileDiff', repoId, path, includeStaged],
    queryFn: () => (repoId && path) ? fetchFileDiff(repoId, path, includeStaged) : Promise.reject(new Error('Missing params')),
    enabled: !!repoId && !!path,
  })
}

export function useCommitFileDiff(repoId: number | undefined, commitHash: string | undefined, path: string | undefined) {
  return useQuery({
    queryKey: ['commitFileDiff', repoId, commitHash, path],
    queryFn: () => (repoId && commitHash && path) ? fetchCommitFileDiff(repoId, commitHash, path) : Promise.reject(new Error('Missing params')),
    enabled: !!repoId && !!commitHash && !!path,
  })
}

export function useGitLog(repoId: number | undefined, limit?: number, branch?: string) {
  return useQuery({
    queryKey: ['gitLog', repoId, limit, branch],
    queryFn: () => repoId ? fetchGitLog(repoId, limit, branch) : Promise.reject(new Error('No repo ID')),
    enabled: !!repoId,
  })
}

export function useCommitDetails(repoId: number | undefined, hash: string | undefined) {
  return useQuery({
    queryKey: ['commitDetails', repoId, hash],
    queryFn: () => (repoId && hash) ? fetchCommitDetails(repoId, hash) : Promise.reject(new Error('Missing params')),
    enabled: !!repoId && !!hash,
  })
}

/**
 * What to show a person when a git door said no.
 *
 * It used to decide that for itself, and it decided wrong in three ways. Two
 * of its branches could never fire at all: it looked for the codes `CONFLICT`
 * and `NOT_FOUND`, and git has never sent either - it sends `MERGE_CONFLICT`,
 * `REPO_NOT_FOUND` and `BRANCH_NOT_FOUND`. It turned every 409 into "Merge
 * conflict detected", which is wrong for a rejected push, a locked index, a
 * branch that already exists and uncommitted changes - four other facts with
 * four other ways out. And it rewrote the server's own sentence about a push
 * with no upstream into advice that contradicted it: the server said the push
 * would set the upstream, and the client said to push again with
 * `--set-upstream`.
 *
 * The server's sentence is the one. It is the sentence that knows what git
 * said, and one fact has one sentence.
 */
export function getApiErrorMessage(error: unknown): string {
  if (error instanceof FetchError) return error.message
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  const err = error as { message?: string; error?: string }
  return err?.message || err?.error || String(error) || 'An error occurred'
}
