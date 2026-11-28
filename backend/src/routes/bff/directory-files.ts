import { Hono, type Context } from 'hono'
import { z } from 'zod'
import {
  BffDirectoryFileDeleteResponseSchema,
  BffDirectoryFileInstallResponseSchema,
  BffDirectoryFileListResponseSchema,
  BffDirectoryFileResponseSchema,
  BffDirectoryFileSaveResponseSchema,
  DirectoryFileKindSchema,
  type DirectoryFileKind,
} from '@opencode-manager/shared/api/bff'

import { fail, handle, ok } from '../api-v1/respond'
import { parseUploadManifest, readUploadedManifestFiles, UploadValidationError } from '../upload-utils'
import {
  deleteDirectoryFile,
  getDirectoryFile,
  installDirectoryFiles,
  listDirectoryFiles,
  updateDirectoryFile,
} from '../../services/directory-files'

/**
 * The files of the configuration directory.
 *
 * The commands and the agents that an agent reads are written down as
 * markdown files next to the configuration, not inside it, and the browser
 * used to ask the manager for them itself - five doors, in the manager's
 * own shape. So the browser knew two ways of hearing "no" about the same
 * kind of thing, and the sentences it heard were the manager's: "File not
 * found" for a file that was not there, and a flat `{"error": "..."}` for
 * everything else.
 *
 * So the family is here now, in one place, answering in one shape:
 *
 * - the answers come back under the name of what they are - the files, the
 *   file, what was installed, what was removed;
 * - "it is not there" is said by the error that means it, and it names the
 *   path, so a person who is told where to look can go and look;
 * - and the two things the client has to name - which kind of file, and
 *   which file inside it - are refused separately, because "you did not say
 *   which kind" and "that kind does not exist" are two different facts.
 *
 * Where those files actually sit is the manager's business, and this layer
 * does not know it: it is supposed to say the same thing to every backend.
 */
export function createBffDirectoryFileRoutes() {
  const app = new Hono()

  /**
   * The kind of file the client is talking about.
   *
   * Two things can be wrong here and they are not the same thing: a kind
   * that was never named is a question without a subject, and a kind that
   * is not one of the two is a wrong answer to a question that was asked.
   *
   * The kind arrives in the query for the doors that are asked with one,
   * and in the form for the door that uploads a folder - so the raw value
   * is handed in rather than read here.
   */
  function kindOf(
    c: Context,
    raw: unknown,
  ): { kind: DirectoryFileKind } | { refusal: Response } {
    if (typeof raw !== 'string') {
      return { refusal: fail(c, 400, 'bad_request', 'Name which kind of files: agents or commands') }
    }

    const parsed = DirectoryFileKindSchema.safeParse(raw)
    if (!parsed.success) {
      return { refusal: fail(c, 400, 'bad_request', 'The kind must be agents or commands') }
    }

    return { kind: parsed.data }
  }

  function queryKind(c: Context) {
    return kindOf(c, c.req.query('kind'))
  }

  app.get('/', (c) =>
    handle(c, async () => {
      const kind = queryKind(c)
      if ('refusal' in kind) return kind.refusal

      const files = await listDirectoryFiles(kind.kind)
      return ok(c, BffDirectoryFileListResponseSchema, { files })
    }),
  )

  app.get('/content', (c) =>
    handle(c, async () => {
      const kind = queryKind(c)
      if ('refusal' in kind) return kind.refusal

      const relativePath = c.req.query('relativePath')
      if (!relativePath) {
        return fail(c, 400, 'bad_request', 'Name the file to read')
      }

      const file = await getDirectoryFile(kind.kind, relativePath)
      return ok(c, BffDirectoryFileResponseSchema, { file })
    }),
  )

  app.put('/', (c) =>
    handle(c, async () => {
      const body = await c.req.json().catch(() => undefined)
      const parsed = z
        .object({
          kind: DirectoryFileKindSchema,
          relativePath: z.string().min(1),
          content: z.string(),
        })
        .safeParse(body)

      if (!parsed.success) {
        return fail(
          c,
          400,
          'bad_request',
          'Name the file to write: its kind, its path, and what to write in it',
          parsed.error.issues,
        )
      }

      const file = await updateDirectoryFile(
        parsed.data.kind,
        parsed.data.relativePath,
        parsed.data.content,
      )

      return ok(c, BffDirectoryFileSaveResponseSchema, { file, restartRequired: true })
    }),
  )

  app.delete('/', (c) =>
    handle(c, async () => {
      const kind = queryKind(c)
      if ('refusal' in kind) return kind.refusal

      const relativePath = c.req.query('relativePath')
      if (!relativePath) {
        return fail(c, 400, 'bad_request', 'Name the file to remove')
      }

      await deleteDirectoryFile(kind.kind, relativePath)

      return ok(c, BffDirectoryFileDeleteResponseSchema, {
        deleted: true,
        restartRequired: true,
      })
    }),
  )

  /**
   * Files that are put there.
   *
   * This door is bytes in - a folder of markdown files, picked in the
   * browser - and a list of what landed out. The names in the answer are
   * the ones they were written under, because a person who uploaded a
   * folder wants to know what arrived and what did not.
   */
  app.post('/install', (c) =>
    handle(c, async () => {
      const contentType = c.req.header('content-type') || ''
      if (!contentType.includes('multipart/form-data')) {
        return fail(c, 400, 'bad_request', 'The upload has to be a multipart form')
      }

      try {
        const formData = await c.req.parseBody({ all: true })
        const kind = kindOf(c, formData['kind'])
        if ('refusal' in kind) return kind.refusal

        const manifest = parseUploadManifest(formData['fileManifest'])
        const markdownManifest = manifest.filter((entry) =>
          entry.relativePath.toLowerCase().endsWith('.md'),
        )
        if (markdownManifest.length === 0) {
          return fail(c, 400, 'bad_request', `No markdown ${kind.kind} files found`)
        }

        const files = await readUploadedManifestFiles(formData, markdownManifest)
        const installed = await installDirectoryFiles(kind.kind, files)

        return ok(c, BffDirectoryFileInstallResponseSchema, {
          installed,
          restartRequired: true,
        })
      } catch (error) {
        // The upload's own refusals are about the upload, so they are said
        // as the upload's refusals - a bad request, not a broken server.
        if (error instanceof UploadValidationError) {
          return fail(c, 400, 'bad_request', error.message)
        }
        if (error instanceof z.ZodError) {
          return fail(c, 400, 'bad_request', 'The upload manifest is not readable', error.issues)
        }
        throw error
      }
    }),
  )

  return app
}
