import type { Context } from 'hono'
import type { Database } from 'bun:sqlite'
import type { Session } from '../../auth'
import { canAccessRepo, principalFrom } from '../../auth/ownership'
import { fail } from '../api-v1/respond'
import { resolveRepo } from '../../services/repo'
import { ProjectNotFoundError, UnattributedRequestError } from '../../utils/errors'

/**
 * Which project the client named.
 *
 * A number that is not a number is a question that cannot be answered - said
 * here, once, rather than left to whatever happens to happen when it is read
 * as one.
 *
 * Two families ask this question - the project's own, and the git operations
 * on it - and a fact written down in two places is a fact that gets said two
 * ways the first time somebody rewords one of them.
 */
export function projectIdOf(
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
 * There are two reasons there might not be one: it is not here, or it is not
 * the caller's. They are answered with the same sentence and the same status,
 * because a status code that told them apart would let anybody sweep the
 * numbers and learn which projects are on this server - and the assistant's
 * number is a constant, so its existence needed no probing at all. "No project
 * is known under id 5" is true in both cases: to the person who asked, there
 * is none.
 */
export function projectOf(c: Context, database: Database, id: number) {
  const user = (c as unknown as { get: (key: string) => Session['user'] | undefined }).get('user')
  const principal = principalFrom(user)
  if (!principal) throw new UnattributedRequestError()

  const repo = resolveRepo(database, id, principal)
  if (!repo || !canAccessRepo(database, id, principal)) {
    throw new ProjectNotFoundError(id)
  }

  return { principal, repo }
}
