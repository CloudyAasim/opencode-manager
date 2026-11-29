import { Hono, type Context } from 'hono'
import type { Database } from 'bun:sqlite'
import {
  BffSkillDeleteResponseSchema,
  BffSkillInstallResponseSchema,
  BffSkillListResponseSchema,
  BffSkillResponseSchema,
  BffSkillSaveResponseSchema,
} from '@opencode-manager/shared/api/bff'
import {
  CreateSkillRequestSchema,
  InstallSkillFromGithubRequestSchema,
  SkillScopeSchema,
  UpdateSkillRequestSchema,
  type SkillScope,
} from '@opencode-manager/shared'
import { canAccessRepo, principalFrom, resolveAccessRoots } from '../../auth/ownership'
import { isWithinRoots } from '../../auth/access-scope'
import { parseUploadManifest, readUploadedManifestFiles } from '../upload-utils'
import { fail, handle, ok } from '../api-v1/respond'
import type { Session } from '../../auth'
import { ProjectNotYoursError, UnattributedRequestError } from '../../utils/errors'
import {
  createSkill,
  deleteSkill,
  getSkill,
  installSkillFromGithubTree,
  installSkillFromUploadedFiles,
  listManagedSkills,
  updateSkill,
} from '../../services/skills'

/**
 * The skills an agent can be given.
 *
 * A skill is a folder of instructions the agent reads when the work calls for
 * it. The browser used to ask the manager for them itself - six doors, in the
 * manager's own shape: a bare array for the listing, and a flat
 * `{"error": "..."}` for everything that went wrong. So the browser knew two
 * ways of hearing "no" about the same kind of thing, and the sentences it
 * heard were the manager's.
 *
 * Worse, the status code was guessed from the wording: the service already
 * knew what had happened - it throws a typed error for "it is not there", for
 * "it is already there", for "that repository is not there" - and the door
 * threw that knowledge away and read the message instead, looking for the
 * word "already exists" to mean 409 and the word "404" to mean 404. A
 * sentence that was reworded would have changed what the server said about
 * it.
 *
 * So the family is here now, in one place, answering in one shape:
 *
 * - the answers come back under the name of what they are - the skills, the
 *   skill, what was installed, what was removed;
 * - the status code comes from the kind of failure, not from its wording;
 * - and the two things the client has to name - which scope, and which skill
 *   inside it - are refused separately, because "you did not say which scope"
 *   and "that scope does not exist" are two different facts.
 *
 * Where the skills actually sit is the manager's business, and this layer
 * does not know it: it is supposed to say the same thing to every backend.
 */
export function createBffSkillRoutes(database: Database) {
  const app = new Hono<{
    Variables: {
      session: Session['session']
      user: Session['user']
    }
  }>()

  /**
   * Which scope the client is talking about.
   *
   * Two things can be wrong here and they are not the same thing: a scope
   * that was never named is a question without a subject, and a scope that
   * is not one of the two is a wrong answer to a question that was asked.
   */
  function scopeOf(
    c: Context,
    raw: unknown,
  ): { scope: SkillScope } | { refusal: Response } {
    if (typeof raw !== 'string') {
      return { refusal: fail(c, 400, 'bad_request', 'Name which scope: global or project') }
    }

    const parsed = SkillScopeSchema.safeParse(raw)
    if (!parsed.success) {
      return { refusal: fail(c, 400, 'bad_request', 'The scope must be global or project') }
    }

    return { scope: parsed.data }
  }

  /**
   * Which repository, when the client named one.
   *
   * A repository is named by its number, and a number that is not a number is
   * a question that cannot be answered - said here, once, rather than left to
   * whatever happens to happen when it is read as one.
   */
  function repoIdOf(
    c: Context,
    raw: string | undefined,
  ): { repoId?: number } | { refusal: Response } {
    if (raw === undefined) return {}

    if (!/^\d+$/.test(raw)) {
      return { refusal: fail(c, 400, 'bad_request', 'The repoId must be a number') }
    }

    return { repoId: Number(raw) }
  }

  function booleanOf(raw: unknown): boolean | undefined {
    if (raw === 'true') return true
    if (raw === 'false') return false
    return undefined
  }

  /**
   * The skills.
   *
   * A repository's skills and a directory's skills are different questions,
   * and a directory is only readable by the person whose it is - so the
   * question is refused when it cannot be attributed.
   */
  app.get('/', (c) =>
    handle(c, async () => {
      const principal = principalFrom(c.get('user'))
      if (!principal) {
        throw new UnattributedRequestError()
      }

      const repo = repoIdOf(c, c.req.query('repoId'))
      if ('refusal' in repo) return repo.refusal

      if (repo.repoId !== undefined && !canAccessRepo(database, repo.repoId, principal)) {
        throw new ProjectNotYoursError()
      }

      const directory = c.req.query('directory')
      if (directory && !isWithinRoots(directory, resolveAccessRoots(database, principal))) {
        return fail(c, 403, 'forbidden', 'That directory is not yours to read')
      }

      const skills = await listManagedSkills(database, repo.repoId, directory)
      return ok(c, BffSkillListResponseSchema, { skills })
    }),
  )

  /**
   * One skill.
   */
  app.get('/:name', (c) =>
    handle(c, async () => {
      const scope = scopeOf(c, c.req.query('scope'))
      if ('refusal' in scope) return scope.refusal

      const repo = repoIdOf(c, c.req.query('repoId'))
      if ('refusal' in repo) return repo.refusal

      const skill = await getSkill(database, c.req.param('name'), scope.scope, repo.repoId)
      return ok(c, BffSkillResponseSchema, { skill })
    }),
  )

  /**
   * A skill that is written down.
   */
  app.post('/', (c) =>
    handle(c, async () => {
      const body = await c.req.json().catch(() => undefined)
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return fail(c, 400, 'bad_request', 'The body is not a skill')
      }

      const raw = body as Record<string, unknown>
      const scope = scopeOf(c, raw.scope)
      if ('refusal' in scope) return scope.refusal

      const parsed = CreateSkillRequestSchema.safeParse({ ...raw, scope: scope.scope })
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'That is not a skill', parsed.error.issues)
      }

      const skill = await createSkill(database, parsed.data)
      return ok(c, BffSkillSaveResponseSchema, { skill, restartRequired: true })
    }),
  )

  /**
   * A skill that is written down again.
   */
  app.put('/:name', (c) =>
    handle(c, async () => {
      const scope = scopeOf(c, c.req.query('scope'))
      if ('refusal' in scope) return scope.refusal

      const repo = repoIdOf(c, c.req.query('repoId'))
      if ('refusal' in repo) return repo.refusal

      const body = await c.req.json().catch(() => undefined)
      const parsed = UpdateSkillRequestSchema.safeParse(body)
      if (!parsed.success) {
        return fail(c, 400, 'bad_request', 'That is not a skill to write', parsed.error.issues)
      }

      const skill = await updateSkill(
        database,
        c.req.param('name'),
        scope.scope,
        parsed.data,
        repo.repoId,
      )
      return ok(c, BffSkillSaveResponseSchema, { skill, restartRequired: true })
    }),
  )

  /**
   * A skill that is no longer there.
   */
  app.delete('/:name', (c) =>
    handle(c, async () => {
      const scope = scopeOf(c, c.req.query('scope'))
      if ('refusal' in scope) return scope.refusal

      const repo = repoIdOf(c, c.req.query('repoId'))
      if ('refusal' in repo) return repo.refusal

      await deleteSkill(database, c.req.param('name'), scope.scope, repo.repoId)

      return ok(c, BffSkillDeleteResponseSchema, {
        deleted: true,
        restartRequired: true,
      })
    }),
  )

  /**
   * Skills that are put there.
   *
   * This door is bytes in or a place to fetch them from - a folder of
   * markdown files picked in the browser, or a tree on a code host - and a
   * list of what landed out. The names in the answer are the ones they were
   * written under, because a person who installed a skill wants to know what
   * arrived.
   */
  app.post('/install', (c) =>
    handle(c, async () => {
      const contentType = c.req.header('content-type') || ''

      if (contentType.includes('application/json')) {
        const body = await c.req.json().catch(() => undefined)
        const parsed = InstallSkillFromGithubRequestSchema.safeParse(body)
        if (!parsed.success) {
          return fail(c, 400, 'bad_request', 'That is not a skill to install', parsed.error.issues)
        }

        const installed = await installSkillFromGithubTree(database, parsed.data)
        return ok(c, BffSkillInstallResponseSchema, {
          installed,
          restartRequired: installed.restartRequired,
        })
      }

      if (contentType.includes('multipart/form-data')) {
        const formData = await c.req.parseBody({ all: true })

        const scope = scopeOf(c, formData['scope'])
        if ('refusal' in scope) return scope.refusal

        const repo = repoIdOf(c, typeof formData['repoId'] === 'string' ? formData['repoId'] : undefined)
        if ('refusal' in repo) return repo.refusal

        const manifest = parseUploadManifest(formData['fileManifest'])
        if (manifest.length === 0) {
          return fail(c, 400, 'bad_request', 'The upload has no files in it')
        }

        const files = await readUploadedManifestFiles(formData, manifest)

        const installed = await installSkillFromUploadedFiles(database, {
          sourceType: 'upload',
          scope: scope.scope,
          repoId: repo.repoId,
          overwrite: booleanOf(formData['overwrite']),
        }, files)

        return ok(c, BffSkillInstallResponseSchema, {
          installed,
          restartRequired: installed.restartRequired,
        })
      }

      return fail(c, 400, 'bad_request', 'An install is a JSON body or a multipart form')
    }),
  )

  return app
}
