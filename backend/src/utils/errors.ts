export abstract class ServiceError extends Error {
  abstract readonly statusCode: number
}

export class ValidationError extends ServiceError {
  readonly statusCode = 400
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}

export class UnauthorizedError extends ServiceError {
  readonly statusCode = 401
  constructor(message = 'Unauthorized') {
    super(message)
    this.name = 'UnauthorizedError'
  }
}

export class ForbiddenError extends ServiceError {
  readonly statusCode = 403
  constructor(message = 'Forbidden') {
    super(message)
    this.name = 'ForbiddenError'
  }
}

export class NotFoundError extends ServiceError {
  readonly statusCode = 404
  constructor(message: string) {
    super(message)
    this.name = 'NotFoundError'
  }
}

/**
 * The one sentence that says a file is not there.
 *
 * It used to be said six times in five ways - "File does not exist" three
 * times over, "Path does not exist", "File or directory not found", and a
 * sentence that said "not found or cannot be read", which is two facts in one
 * sentence and so answers the wrong half of the question half the time.
 *
 * So the sentence lives here, once, and it names the file: a person who is
 * told which path is missing can go and look at that path, and a client that
 * is told the same does not have to read English to know what went missing.
 */
export class FileNotFoundError extends NotFoundError {
  constructor(path: string) {
    super(`No file is known under "${path}"`)
    this.name = 'FileNotFoundError'
  }
}

export class ConflictError extends ServiceError {
  readonly statusCode = 409
  constructor(message: string) {
    super(message)
    this.name = 'ConflictError'
  }
}

export class UnprocessableError extends ServiceError {
  readonly statusCode = 422
  constructor(message: string) {
    super(message)
    this.name = 'UnprocessableError'
  }
}

export class UpstreamUnavailableError extends ServiceError {
  readonly statusCode = 502
  constructor(message: string) {
    super(message)
    this.name = 'UpstreamUnavailableError'
  }
}

export class RepositoryNotFoundError extends NotFoundError {
  constructor(identifier: string | number) {
    super(`Repository with id ${identifier} not found`)
    this.name = 'RepositoryNotFoundError'
  }
}

export function isServiceError(error: unknown): error is ServiceError {
  return error instanceof ServiceError
}

export function statusCodeFor(error: unknown): number {
  if (isServiceError(error)) return error.statusCode
  return 500
}

export function repoNotFoundResponse(c: { json: (body: { error: string }, status: number) => Response }) {
  return c.json({ error: 'Repo not found' }, 404)
}

export function serviceErrorToResponse(c: { json: (body: unknown, status: number) => Response }, error: ServiceError): Response {
  return c.json({ error: error.message }, error.statusCode)
}


/**
 * The skills family's refusals, in this layer's words.
 *
 * Every other family that came through here says "it is not there" in one
 * sentence of its own, and that sentence lives in exactly one place - which
 * is why a reader who meets two dialects on one page knows at once that
 * something is wrong.
 *
 * These two arrived from the manager's own doors with the manager's own
 * accent - a sentence about a skill and the scope it was looked for in - and
 * a person who saw both on the same page was reading two dialects of one
 * server.
 *
 * The scope is part of the sentence because a skill of the whole host and a
 * skill of one project are not the same skill: a person who installed one and
 * is looking for it in the other place deserves to be told which place was
 * looked in.
 */
export class SkillNotFoundError extends NotFoundError {
  constructor(name: string, scope: string) {
    super(`No ${scope} skill is known under "${name}"`)
    this.name = 'SkillNotFoundError'
  }
}

export class SkillAlreadyExistsError extends ConflictError {
  constructor(name: string, scope: string) {
    super(`A ${scope} skill is already known under "${name}"`)
    this.name = 'SkillAlreadyExistsError'
  }
}

export class RepositoryAlreadyExistsError extends ConflictError {
  constructor(name: string) {
    super(`A repository named '${name}' already exists in the workspace. Please remove it first or use a different source directory.`)
    this.name = 'RepositoryAlreadyExistsError'
  }
}

export class ServiceUnavailableError extends ServiceError {
  readonly statusCode = 503
  constructor(message: string) {
    super(message)
    this.name = 'ServiceUnavailableError'
  }
}
