import { describe, it, expect } from 'vitest'
import {
  ValidationError,
  NotFoundError,
  ConflictError,
  ProjectNotFoundError,
  ForbiddenError,
  UnauthorizedError,
  UnprocessableError,
  UpstreamUnavailableError,
  ServiceUnavailableError,
  SkillNotFoundError,
  SkillAlreadyExistsError,
  RepositoryAlreadyExistsError,
  isServiceError,
  statusCodeFor,
  serviceErrorToResponse,
  projectNotFoundResponse,
} from './errors'

describe('ServiceError hierarchy', () => {
  it('exposes correct status codes', () => {
    expect(new ValidationError('x').statusCode).toBe(400)
    expect(new UnauthorizedError().statusCode).toBe(401)
    expect(new ForbiddenError().statusCode).toBe(403)
    expect(new NotFoundError('x').statusCode).toBe(404)
    expect(new ConflictError('x').statusCode).toBe(409)
    expect(new UnprocessableError('x').statusCode).toBe(422)
    expect(new UpstreamUnavailableError('x').statusCode).toBe(502)
    expect(new ServiceUnavailableError('x').statusCode).toBe(503)
  })

  it('carries a readable message and the right base class', () => {
    const missing = new SkillNotFoundError('deploy', 'project')
    expect(missing).toBeInstanceOf(NotFoundError)
    expect(missing.statusCode).toBe(404)
    // The same sentence the other families say, in the layer's own words.
    expect(missing.message).toBe('No project skill is known under "deploy"')

    const duplicate = new SkillAlreadyExistsError('deploy', 'global')
    expect(duplicate).toBeInstanceOf(ConflictError)
    expect(duplicate.statusCode).toBe(409)
    expect(duplicate.message).toBe('A global skill is already known under "deploy"')

    const repo = new RepositoryAlreadyExistsError('my-repo')
    expect(repo).toBeInstanceOf(ConflictError)
    expect(repo.statusCode).toBe(409)
    expect(repo.message).toContain("A repository named 'my-repo' already exists")
  })

  it('defaults unauthorized and forbidden to a generic message', () => {
    expect(new UnauthorizedError().message).toBe('Unauthorized')
    expect(new ForbiddenError().message).toBe('Forbidden')
  })

  it('keeps the subclass name on the error instance', () => {
    expect(new ValidationError('x').name).toBe('ValidationError')
    expect(new ProjectNotFoundError(7).name).toBe('ProjectNotFoundError')
    expect(new SkillNotFoundError('a', 'b').name).toBe('SkillNotFoundError')
  })

  it('ProjectNotFoundError carries the one sentence and a 404 status', () => {
    const err = new ProjectNotFoundError(42)
    expect(err).toBeInstanceOf(NotFoundError)
    expect(err.statusCode).toBe(404)
    expect(err.message).toBe('No project is known under id 42')
  })

  it('isServiceError narrows correctly', () => {
    const known: unknown = new ValidationError('x')
    const unknown: unknown = new Error('x')
    expect(isServiceError(known)).toBe(true)
    expect(isServiceError(unknown)).toBe(false)
    expect(isServiceError(null)).toBe(false)
    expect(isServiceError('boom')).toBe(false)
  })

  it('statusCodeFor falls back to 500 for plain errors', () => {
    expect(statusCodeFor(new ValidationError('x'))).toBe(400)
    expect(statusCodeFor(new Error('x'))).toBe(500)
    expect(statusCodeFor(null)).toBe(500)
  })

  it('serviceErrorToResponse uses the error status', () => {
    const c = { json: (body: unknown, status: number) => ({ body, status }) }
    const err = new ValidationError('bad input')
    const res = serviceErrorToResponse(
      c as unknown as Parameters<typeof serviceErrorToResponse>[0],
      err,
    ) as unknown as unknown as { body: { error: string }; status: number }
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('bad input')
  })

  it('projectNotFoundResponse returns the standard 404 body', () => {
    const c = { json: (body: unknown, status: number) => ({ body, status }) }
    const res = projectNotFoundResponse(
      c as unknown as Parameters<typeof projectNotFoundResponse>[0],
      42,
    ) as unknown as unknown as { body: { error: string }; status: number }
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('No project is known under id 42')
  })
})
