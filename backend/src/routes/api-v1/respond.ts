import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { z } from 'zod'
import { logger } from '../../utils/logger'
import type { ApiErrorCode } from '@opencode-manager/shared/api/v1'
import {
  AgentNotFoundError,
  ProviderAuthError,
  ProviderProtocolError,
  ProviderUnavailableError,
  ProviderUpstreamError,
  ResourceNotFoundError,
  SessionNotFoundError,
} from '../../providers/contract'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../utils/errors'

export function ok<T>(c: Context, schema: z.ZodType<T>, payload: unknown): Response {
  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    logger.error('A v1 response did not match its own contract', parsed.error.issues)
    return c.json(
      { error: { code: 'internal_error', message: 'The response did not match the API contract' } },
      500,
    )
  }
  return c.json(parsed.data)
}

export function fail(
  c: Context,
  status: ContentfulStatusCode,
  code: ApiErrorCode,
  message: string,
  details?: unknown,
): Response {
  return c.json(
    { error: { code, message, ...(details === undefined ? {} : { details }) } },
    status,
  )
}

export function failFromError(c: Context, error: unknown): Response {
  if (error instanceof AgentNotFoundError) {
    return fail(c, 404, 'agent_not_found', error.message)
  }
  if (error instanceof SessionNotFoundError) {
    return fail(c, 404, 'not_found', error.message)
  }
  if (error instanceof ResourceNotFoundError) {
    // The thing that is not there is named in the message, because the message
    // is what a person reads; the details carry the same name in a shape a
    // program can read, so that a client does not have to read English to know
    // which thing went missing.
    return fail(c, 404, 'resource_not_found', error.message, {
      resource: error.resource,
      ...(error.id !== undefined ? { id: error.id } : {}),
    })
  }
  if (error instanceof ProviderUnavailableError) {
    return fail(c, 503, 'agent_unavailable', error.message)
  }
  if (error instanceof ProviderProtocolError) {
    return fail(c, 502, 'upstream_error', error.message)
  }
  if (error instanceof ProviderUpstreamError) {
    return fail(c, 502, 'upstream_error', error.message)
  }
  if (error instanceof ProviderAuthError) {
    // The reason is this layer's own word for what went wrong, and it travels
    // in the details because the versioned vocabulary of codes is a coarse one:
    // a client that is told "bad request" alone cannot tell a missing code
    // from a rejected one, and it would show the same words for both.
    return fail(c, 400, 'bad_request', error.message, {
      reason: error.reason,
      ...(error.detail ? { detail: error.detail } : {}),
    })
  }
  // The manager's own errors. A door that serves the manager's own facts - a
  // file, a folder, a repository - has failures of its own, and they are said
  // in the same envelope as everything else: a client has one way of hearing
  // "no", whatever asked the question.
  if (error instanceof NotFoundError) {
    return fail(c, 404, 'not_found', error.message)
  }
  if (error instanceof ValidationError) {
    return fail(c, 400, 'bad_request', error.message)
  }
  if (error instanceof ForbiddenError) {
    return fail(c, 403, 'forbidden', error.message)
  }
  if (error instanceof UnauthorizedError) {
    return fail(c, 401, 'unauthorized', error.message)
  }
  if (error instanceof ConflictError) {
    return fail(c, 409, 'conflict', error.message)
  }
  logger.error('Unexpected failure while serving the v1 API', error)
  return fail(c, 500, 'internal_error', 'Something went wrong')
}

/**
 * Every handler goes through here. The web framework catches an exception at
 * the handler it happened in and hands it to the server's own error handler,
 * which knows nothing about this API's envelope - so the catching has to
 * happen here, where the envelope is known.
 */
export function handle(c: Context, run: () => Promise<Response>): Promise<Response> {
  return run().catch((error) => failFromError(c, error))
}
