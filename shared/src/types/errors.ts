import { z } from 'zod'

/**
 * The reasons a git operation can fail for.
 *
 * This used to be a hand-written union, and the only thing that kept it
 * honest was that `parseGitError` was typed with it. The layer now carries the
 * reason to the client in the failure's details, so the set has a second
 * reader - and a set two readers depend on is a set that wants one definition
 * rather than one definition and a promise to keep it in step.
 */
export const GitErrorCodeSchema = z.enum([
  'AUTH_FAILED',
  'REPO_NOT_FOUND',
  'PERMISSION_DENIED',
  'PUSH_REJECTED',
  'MERGE_CONFLICT',
  'NO_UPSTREAM',
  'TIMEOUT',
  'NOT_A_REPO',
  'LOCK_FAILED',
  'DETACHED_HEAD',
  'BRANCH_EXISTS',
  'BRANCH_NOT_FOUND',
  'UNCOMMITTED_CHANGES',
  'UNKNOWN',
])
export type GitErrorCode = z.infer<typeof GitErrorCodeSchema>

export type ApiErrorCode = GitErrorCode | 'INVALID_JSON' | 'TIMEOUT'

export interface ApiErrorResponse {
  error: string
  code?: string
  detail?: string
  details?: unknown
  validationIssues?: Array<{ path: string; message: string }>
}

export class FetchError extends Error {
  statusCode?: number
  code?: string
  detail?: string
  details?: unknown
  validationIssues?: Array<{ path: string; message: string }>

  constructor(
    message: string,
    statusCode?: number,
    code?: string,
    detail?: string,
    options?: {
      details?: unknown
      validationIssues?: Array<{ path: string; message: string }>
    }
  ) {
    super(message)
    this.name = 'FetchError'
    this.statusCode = statusCode
    this.code = code
    this.detail = detail
    this.details = options?.details
    this.validationIssues = options?.validationIssues
  }
}
