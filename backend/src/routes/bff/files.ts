import { Hono, type Context } from 'hono'
import type { Database } from 'bun:sqlite'
import {
  BffFileDeleteResponseSchema,
  BffFileMoveResponseSchema,
  BffFilePatchResponseSchema,
  BffFileRangeResponseSchema,
  BffFileResponseSchema,
  BffFileSearchResponseSchema,
  BffFileUploadResponseSchema,
  BffFileWriteResponseSchema,
  BffBrowseResponseSchema,
  BffIgnoredPathsResponseSchema,
} from '@opencode-manager/shared/api/bff'

import type { Session } from '../../auth'
import type { ProviderRegistry } from '../../providers/registry'
import { principalFrom, resolveAccessRoots } from '../../auth/ownership'
import { fail, handle, ok } from '../api-v1/respond'
import { agentIdOf } from '../api-v1/params'
import { checkedDirectoriesOf } from './params'
import { getAccessScope } from '../../auth/access-scope'
import * as fileService from '../../services/files'
import * as filesystemService from '../../services/filesystem'
import * as archiveService from '../../services/archive'
import { contentDispositionAttachment, downloadFileName } from '@opencode-manager/shared/utils/download'

/**
 * The files the client is working with.
 *
 * The client used to ask the manager for these itself, one door at a time,
 * and the doors answered in the manager's own shape: a flat `{"error": "..."}`
 * on the way out and the file system on the way in. So the client knew two
 * ways of hearing "no" - this layer's envelope and the manager's - and the
 * sentences it heard for a file that was not there were the manager's, said
 * five ways.
 *
 * So the family is here now, in one place, answering in one shape:
 *
 * - the listing, the content and the parts of a file are JSON, and they come
 *   back wrapped in the name of what they are;
 * - the downloads are bytes, and bytes are not wrapped - a browser that opens
 *   a file in a new tab is not reading JSON;
 * - and "it is not there" is said once, by the error that means it, and it
 *   names the path that was asked for.
 *
 * The search door is the one that was already here: it asks the agent for the
 * files that match a word, and the agent's own answer is the right one,
 * because only the agent knows what it has written down.
 */
export function createBffFileRoutes(registry: ProviderRegistry, database: Database) {
  const app = new Hono<{ Variables: { session: Session['session']; user: Session['user'] } }>()

  /**
   * The path the client named.
   *
   * A file is a path, and the path is the client's to name - the file service
   * checks it against the caller's own roots, the same way it always did.
   *
   * Two things can be missing here, and they are not the same thing: a path
   * that was never named at all (no `path` in the query) is a question
   * without a subject, and an empty path is the client's name for the
   * workspace root. The file service reads an empty path as the root - it
   * always has - and the client asks for the root that way, so the layer must
   * not read it as "you did not say".
   *
   * It did, once. The listing door refused an empty path with "Name the file
   * to read", the file page asked for the root in the way it always had, and
   * the page was told it had named nothing. The page then said the directory
   * was empty - a different sentence, and a false one. One path, one meaning:
   * the layer passes the path to the service and lets the service say what
   * it means.
   */
  function pathOf(c: Context): string | undefined {
    return c.req.query('path')
  }

  app.get('/', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (path === undefined) {
        return fail(c, 400, 'bad_request', 'Name the file to read')
      }

      const file = await fileService.getFile(path)
      return ok(c, BffFileResponseSchema, { file })
    }),
  )

  app.get('/range', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to read')
      }
      const startLine = Number(c.req.query('startLine'))
      const endLine = Number(c.req.query('endLine'))
      if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 0 || endLine <= startLine) {
        return fail(c, 400, 'bad_request', 'The lines to read are not a range')
      }

      const chunk = await fileService.getFileRange(path, startLine, endLine)
      return ok(c, BffFileRangeResponseSchema, { chunk })
    }),
  )

  app.get('/ignored-paths', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the folder to look at')
      }

      const ignoredPaths = await archiveService.getIgnoredPathsList(path)
      return ok(c, BffIgnoredPathsResponseSchema, { ignoredPaths })
    }),
  )

  app.get('/browse', (c) =>
    handle(c, async () => {
      const browseRoot = getAccessScope()?.browseRoot
      if (!browseRoot) {
        return fail(c, 403, 'forbidden', 'No workspace root is available for this account')
      }

      const browse = await filesystemService.browseDirectory(pathOf(c), browseRoot)
      return ok(c, BffBrowseResponseSchema, { browse })
    }),
  )

  /**
   * The file as it is on disk.
   *
   * Bytes, not JSON: this is what a browser downloads or previews, and a
   * download that came wrapped in a JSON envelope would have to be unwrapped
   * before it could be saved.
   */
  app.get('/raw', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to read')
      }

      const file = await fileService.getFile(path)
      if (file.isDirectory) {
        return fail(c, 400, 'bad_request', 'Path is a directory')
      }
      const content = await fileService.getRawFileContent(path)
      return new Response(content, {
        headers: {
          'Content-Type': file.mimeType || 'application/octet-stream',
          'Content-Length': String(file.size),
        },
      })
    }),
  )

  app.get('/download', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to download')
      }

      const file = await fileService.getFile(path)
      if (file.isDirectory) {
        return fail(c, 400, 'bad_request', 'Path is a directory')
      }
      const content = await fileService.getRawFileContent(path)
      return new Response(content, {
        headers: {
          'Content-Type': file.mimeType || 'application/octet-stream',
          'Content-Disposition': contentDispositionAttachment(file.name),
          'Content-Length': String(file.size),
        },
      })
    }),
  )

  app.get('/download-zip', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the folder to pack up')
      }

      const includeGit = c.req.query('includeGit') === 'true'
      const includePathsParam = c.req.query('includePaths')
      const includePaths = includePathsParam ? includePathsParam.split(',').map((p) => p.trim()) : undefined

      const archivePath = await archiveService.createDirectoryArchive(path, undefined, { includeGit, includePaths })
      const archiveSize = await archiveService.getArchiveSize(archivePath)
      const archiveStream = archiveService.getArchiveStream(archivePath)
      const dirName = downloadFileName(path)

      archiveStream.on('end', () => {
        archiveService.deleteArchive(archivePath)
      })
      archiveStream.on('error', () => {
        archiveService.deleteArchive(archivePath)
      })

      return new Response(archiveStream as unknown as ReadableStream, {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': contentDispositionAttachment(`${dirName}.zip`),
          'Content-Length': String(archiveSize),
        },
      })
    }),
  )

  app.post('/', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the folder to put the file in')
      }

      const body = await c.req.parseBody()
      const file = body.file as File
      if (!file) {
        return fail(c, 400, 'bad_request', 'No file provided')
      }

      const uploaded = await fileService.uploadFile(path, file, body.relativePath as string | undefined)
      return ok(c, BffFileUploadResponseSchema, { file: uploaded })
    }),
  )

  app.put('/', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to write')
      }

      const body = await c.req.json()
      const file = await fileService.createFileOrFolder(path, body)
      return ok(c, BffFileWriteResponseSchema, { file })
    }),
  )

  app.delete('/', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to remove')
      }

      await fileService.deleteFileOrFolder(path)
      return ok(c, BffFileDeleteResponseSchema, { deleted: true })
    }),
  )

  app.patch('/', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to change')
      }

      const body = await c.req.json()
      const patched = await fileService.applyFilePatches(path, body.patches)
      return ok(c, BffFilePatchResponseSchema, { patched })
    }),
  )

  /**
   * A file that has been moved.
   *
   * Moving and copying are their own doors rather than one door with a word
   * in the body that says which one it is: the answers are different shapes,
   * and a door that answers in more than one shape is a door the client has
   * to learn twice.
   */
  app.post('/rename', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to move')
      }

      const body = await c.req.json()
      const file = await fileService.renameOrMoveFile(path, body)
      return ok(c, BffFileMoveResponseSchema, { file })
    }),
  )

  app.post('/copy', (c) =>
    handle(c, async () => {
      const path = pathOf(c)
      if (!path) {
        return fail(c, 400, 'bad_request', 'Name the file to copy')
      }

      const body = await c.req.json()
      const file = await fileService.copyFileOrFolder(path, body)
      return ok(c, BffFileMoveResponseSchema, { file })
    }),
  )

  app.get('/search', (c) =>
    handle(c, async () => {
      const query = c.req.query('query')?.trim()
      if (!query) {
        return fail(c, 400, 'bad_request', 'No word to look for')
      }

      const principal = principalFrom(c.get('user'))
      const roots = resolveAccessRoots(database, principal)

      const checked = checkedDirectoriesOf(c, principal, roots)
      if (checked instanceof Response) return checked
      if (checked.length === 0) {
        return fail(c, 400, 'bad_request', 'No working directory was named')
      }

      const provider = registry.resolve(agentIdOf(c))

      const files = await provider.searchFiles(query, { directory: checked[0] })

      return ok(c, BffFileSearchResponseSchema, { files })
    }),
  )

  return app
}
