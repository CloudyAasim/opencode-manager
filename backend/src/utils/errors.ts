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

/**
 * The one sentence that says a project is not there.
 *
 * The project - the thing the browser calls a project, and calls a repository
 * only when it is naming the place it was cloned from - used to be said not
 * there in six different ways: "Repo not found", "Repository not found",
 * "Repository with id 5 not found", "Repo not found: 5", and two more that
 * said it about an address rather than about a project. Six sentences for one
 * fact, in one server, on one screen.
 *
 * So the sentence lives here, once, and it names the project by the number
 * the client asked for: the client is the one who knows which project it
 * meant, and a person reading "no project is known under id 5" knows exactly
 * where to look.
 *
 * It is also the answer to the other half of the question. A project that
 * belongs to somebody else is answered with this same sentence and this same
 * status, because a status code that told the two apart would let anybody
 * sweep the numbers and learn which projects are on this server. One fact,
 * one answer - and the answer does not say which half it was.
 */
export class ProjectNotFoundError extends NotFoundError {
  constructor(identifier: string | number) {
    super(`No project is known under id ${identifier}`)
    this.name = 'ProjectNotFoundError'
  }
}

/**
 * The one sentence that says a commit is not there.
 *
 * It used to be "Commit not found", which did not say which commit - and the
 * client, which had to turn a 404 into words and had no sentence of its own to
 * turn it into, answered "Repository or file not found": a sentence about two
 * other things, shown for a commit the log does not have.
 *
 * So the sentence names the commit the client asked for, the way the project's
 * sentence names the number.
 */
export class CommitNotFoundError extends NotFoundError {
  constructor(hash: string) {
    super(`No commit is known under "${hash}"`)
    this.name = 'CommitNotFoundError'
  }
}

/**
 * The one sentence that says a request could not be attributed to a person.
 *
 * It used to be said in each family's own words - "Only a signed-in person
 * may ask for skills", "Only a signed-in person may ask for projects" - so a
 * client that had to show the refusal had to know which family it was
 * holding. The fact is the same wherever it is said: there is nobody behind
 * this request.
 *
 * It is not the same fact as "no session", which the layer's own gate
 * answers with its own words before any of this runs. This one is what is
 * left when a session exists but carries no usable identity behind it.
 */
export class UnattributedRequestError extends ForbiddenError {
  constructor() {
    super('Only a signed-in person may do this')
    this.name = 'UnattributedRequestError'
  }
}

/**
 * The one sentence that says a project is not the caller's to reach.
 *
 * The other half of the project's two refusals - the other half being "there
 * is no project under that number", which is what a project named by a
 * number gets, because a status code that told the two apart would let
 * anybody sweep the numbers and learn which projects are on this server.
 *
 * So this one is for the projects a person already knows about: one that
 * belongs to somebody else, and one that was made and did not come out
 * right.
 */
export class ProjectNotYoursError extends ForbiddenError {
  constructor() {
    super('That project is not yours')
    this.name = 'ProjectNotYoursError'
  }
}

export function isServiceError(error: unknown): error is ServiceError {
  return error instanceof ServiceError
}

export function statusCodeFor(error: unknown): number {
  if (isServiceError(error)) return error.statusCode
  return 500
}

/**
 * The same sentence, in the manager's own envelope.
 *
 * The doors that are still the manager's own answer in the manager's own
 * shape - the flat `{"error": "..."}` - have to say the same thing the layer
 * says, in the same words. So the sentence is taken from the one place it
 * lives instead of being written out again here, which is how one fact came
 * to have six sentences in the first place.
 */
export function projectNotFoundResponse(
  c: { json: (body: { error: string }, status: number) => Response },
  identifier: string | number,
) {
  return c.json({ error: new ProjectNotFoundError(identifier).message }, 404)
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
