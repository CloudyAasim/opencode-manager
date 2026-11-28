import { describe, it, expect, vi, beforeEach, type MockedFunction } from 'vitest'
import { Hono } from 'hono'
import type { ReadStream } from 'fs'
import { createBffFileRoutes } from './files'
import * as fileService from '../../services/files'
import * as archiveService from '../../services/archive'
import * as filesystemService from '../../services/filesystem'
import { runWithAccessScope } from '../../auth/access-scope'
import { FileNotFoundError } from '../../utils/errors'
import type { FileInfo, ChunkedFileInfo } from '@opencode-manager/shared'

vi.mock('../../utils/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('../../services/files', () => ({
  getFile: vi.fn(),
  getRawFileContent: vi.fn(),
  getFileRange: vi.fn(),
  uploadFile: vi.fn(),
  createFileOrFolder: vi.fn(),
  deleteFileOrFolder: vi.fn(),
  renameOrMoveFile: vi.fn(),
  copyFileOrFolder: vi.fn(),
  applyFilePatches: vi.fn(),
}))

vi.mock('../../services/archive', () => ({
  createDirectoryArchive: vi.fn(),
  getArchiveSize: vi.fn(),
  getArchiveStream: vi.fn(),
  deleteArchive: vi.fn(),
  getIgnoredPathsList: vi.fn(),
}))

vi.mock('../../services/filesystem', () => ({
  browseDirectory: vi.fn(),
}))

const getFile = fileService.getFile as MockedFunction<typeof fileService.getFile>
const getRawFileContent = fileService.getRawFileContent as MockedFunction<typeof fileService.getRawFileContent>
const getFileRange = fileService.getFileRange as MockedFunction<typeof fileService.getFileRange>
const uploadFile = fileService.uploadFile as MockedFunction<typeof fileService.uploadFile>
const createFileOrFolder = fileService.createFileOrFolder as MockedFunction<typeof fileService.createFileOrFolder>
const deleteFileOrFolder = fileService.deleteFileOrFolder as MockedFunction<typeof fileService.deleteFileOrFolder>
const renameOrMoveFile = fileService.renameOrMoveFile as MockedFunction<typeof fileService.renameOrMoveFile>
const copyFileOrFolder = fileService.copyFileOrFolder as MockedFunction<typeof fileService.copyFileOrFolder>
const applyFilePatches = fileService.applyFilePatches as MockedFunction<typeof fileService.applyFilePatches>

const createDirectoryArchive = archiveService.createDirectoryArchive as MockedFunction<typeof archiveService.createDirectoryArchive>
const getArchiveSize = archiveService.getArchiveSize as MockedFunction<typeof archiveService.getArchiveSize>
const getArchiveStream = archiveService.getArchiveStream as MockedFunction<typeof archiveService.getArchiveStream>
const getIgnoredPathsList = archiveService.getIgnoredPathsList as MockedFunction<typeof archiveService.getIgnoredPathsList>

const browseDirectory = filesystemService.browseDirectory as MockedFunction<typeof filesystemService.browseDirectory>

/**
 * The layer's file family.
 *
 * The client asks this layer now, and the answers come back in the one shape
 * the whole server says "no" in. The facts these tests hold onto are the ones
 * a client would notice losing: the file that is there, the file that is not,
 * the bytes that come back byte for byte, and the name a download is given.
 */
describe('the layer, files', () => {
  let app: Hono

  beforeEach(() => {
    vi.clearAllMocks()
    app = new Hono()
    app.route(
      '/api/bff/files',
      createBffFileRoutes(null as never, null as never),
    )
  })

  describe('the file itself', () => {
    const mockFileInfo: FileInfo = {
      name: 'test.txt',
      path: 'test-repo/test.txt',
      isDirectory: false,
      size: 100,
      mimeType: 'text/plain',
      content: Buffer.from('test content').toString('base64'),
      lastModified: new Date(),
    }

    it('answers with the file, under the name of what it is', async () => {
      getFile.mockResolvedValue(mockFileInfo)

      const response = await app.request('/api/bff/files?path=test-repo/test.txt')
      const body = await response.json() as { file: FileInfo }

      expect(response.status).toBe(200)
      expect(body.file.isDirectory).toBe(false)
      expect(body.file.content).toBe(mockFileInfo.content)
      expect(getFile).toHaveBeenCalledWith('test-repo/test.txt')
    })

    it('answers with the listing of a folder, under the same name', async () => {
      getFile.mockResolvedValue({
        name: 'src',
        path: 'test-repo/src',
        isDirectory: true,
        size: 0,
        children: [
          {
            name: 'file.ts',
            path: 'test-repo/src/file.ts',
            isDirectory: false,
            size: 200,
            lastModified: new Date(),
          },
        ],
        lastModified: new Date(),
      })

      const response = await app.request('/api/bff/files?path=test-repo/src')
      const body = await response.json() as { file: FileInfo }

      expect(response.status).toBe(200)
      expect(body.file.isDirectory).toBe(true)
      expect(Array.isArray(body.file.children)).toBe(true)
    })

    it('says the file is not there, in the one sentence, and names it', async () => {
      getFile.mockRejectedValue(new FileNotFoundError('test-repo/nope.txt'))

      const response = await app.request('/api/bff/files?path=test-repo/nope.txt')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toBe('No file is known under "test-repo/nope.txt"')
    })

    it('asks for a path when none was named', async () => {
      const response = await app.request('/api/bff/files')
      const body = await response.json() as { error: { code: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(getFile).not.toHaveBeenCalled()
    })

    it('hands an empty name to the service as it is', async () => {
      // The client names the workspace root by leaving the name out, and the
      // file service reads an empty path as the root - it always has. The
      // layer must not read it as "you did not say": it refused once, and the
      // file page was left saying the directory was empty.
      getFile.mockResolvedValue({
        name: 'workspace',
        path: '',
        isDirectory: true,
        size: 0,
        children: [],
        lastModified: new Date(),
      })

      const response = await app.request('/api/bff/files?path=')
      const body = await response.json() as { file: FileInfo }

      expect(response.status).toBe(200)
      expect(getFile).toHaveBeenCalledWith('')
      expect(body.file.isDirectory).toBe(true)
    })

    it('refuses a path that is not the caller’s, in the envelope', async () => {
      getFile.mockRejectedValue(
        Object.assign(new Error('Path is outside the allowed workspace'), { statusCode: 403 }),
      )

      const response = await app.request('/api/bff/files?path=/etc/passwd')
      const body = await response.json() as { error: { code: string } }

      expect(response.status).toBe(500)
      expect(body.error.code).toBe('internal_error')
    })
  })

  describe('the parts of a file', () => {
    const mockChunkedInfo: ChunkedFileInfo = {
      name: 'test.ts',
      path: 'test-repo/test.ts',
      isDirectory: false,
      size: 500,
      mimeType: 'text/typescript',
      lines: ['line 5', 'line 6'],
      totalLines: 100,
      startLine: 5,
      endLine: 10,
      hasMore: true,
      lastModified: new Date(),
    }

    it('answers with the part that was asked for', async () => {
      getFileRange.mockResolvedValue(mockChunkedInfo)

      const response = await app.request('/api/bff/files/range?path=test-repo/test.ts&startLine=5&endLine=10')
      const body = await response.json() as { chunk: ChunkedFileInfo }

      expect(response.status).toBe(200)
      expect(body.chunk.startLine).toBe(5)
      expect(body.chunk.totalLines).toBe(100)
      expect(getFileRange).toHaveBeenCalledWith('test-repo/test.ts', 5, 10)
    })

    it('refuses a range that is not a range', async () => {
      const response = await app.request('/api/bff/files/range?path=test-repo/test.ts&startLine=10&endLine=10')
      const body = await response.json() as { error: { code: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(getFileRange).not.toHaveBeenCalled()
    })
  })

  describe('the bytes', () => {
    it('hands back the file as it is on disk', async () => {
      getFile.mockResolvedValue({
        name: 'test.txt',
        path: 'test-repo/test.txt',
        isDirectory: false,
        size: 4,
        mimeType: 'text/plain',
        lastModified: new Date(),
      })
      getRawFileContent.mockResolvedValue(Buffer.from('test'))

      const response = await app.request('/api/bff/files/raw?path=test-repo/test.txt')

      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toBe('text/plain')
      expect(await response.text()).toBe('test')
    })

    it('names the download after the file, not after the whole path', async () => {
      getFile.mockResolvedValue({
        name: 'notes.txt',
        path: 'C:\\Users\\me\\notes.txt',
        isDirectory: false,
        size: 4,
        mimeType: 'text/plain',
        lastModified: new Date(),
      })
      getRawFileContent.mockResolvedValue(Buffer.from('test'))

      const response = await app.request('/api/bff/files/download?path=C%3A%5CUsers%5Cme%5Cnotes.txt')

      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Disposition')).toBe(
        'attachment; filename="notes.txt"; filename*=UTF-8\'\'notes.txt',
      )
    })
  })

  describe('the archive of a folder', () => {
    it('packs the folder up and names it after the folder', async () => {
      const mockStream = { on: vi.fn() } as unknown as ReadStream
      createDirectoryArchive.mockResolvedValue('/tmp/test-repo-123.zip')
      getArchiveSize.mockResolvedValue(1024)
      getArchiveStream.mockReturnValue(mockStream)

      const response = await app.request('/api/bff/files/download-zip?path=test-repo/src')

      expect(response.status).toBe(200)
      expect(createDirectoryArchive).toHaveBeenCalledWith('test-repo/src', undefined, {
        includeGit: false,
        includePaths: undefined,
      })
      expect(mockStream.on).toHaveBeenCalledWith('end', expect.any(Function))
      expect(mockStream.on).toHaveBeenCalledWith('error', expect.any(Function))
    })

    it('names the archive after the last segment of the path, not the whole path', async () => {
      const mockStream = { on: vi.fn() } as unknown as ReadStream
      createDirectoryArchive.mockResolvedValue('/tmp/test-repo-123.zip')
      getArchiveSize.mockResolvedValue(1024)
      getArchiveStream.mockReturnValue(mockStream)

      const response = await app.request('/api/bff/files/download-zip?path=C%3A%5CUsers%5Cme%5Cnotes')

      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Disposition')).toBe(
        'attachment; filename="notes.zip"; filename*=UTF-8\'\'notes.zip',
      )
    })

    it('asks for a folder when none was named', async () => {
      const response = await app.request('/api/bff/files/download-zip')
      const body = await response.json() as { error: { code: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(createDirectoryArchive).not.toHaveBeenCalled()
    })
  })

  describe('the paths an archive leaves out', () => {
    it('names them', async () => {
      getIgnoredPathsList.mockResolvedValue(['node_modules'])

      const response = await app.request('/api/bff/files/ignored-paths?path=test-repo')
      const body = await response.json() as { ignoredPaths: string[] }

      expect(response.status).toBe(200)
      expect(body.ignoredPaths).toEqual(['node_modules'])
    })
  })

  describe('the folder picker', () => {
    it('answers with the folder and what is in it', async () => {
      browseDirectory.mockResolvedValue({
        path: '/root',
        parentPath: null,
        isRoot: true,
        entries: [{ name: 'project', path: '/root/project', isGitRepo: true }],
      })

      const response = await runWithAccessScope(
        { roots: ['/root'], browseRoot: '/root', repoBase: '/root' },
        () => app.request('/api/bff/files/browse'),
      )
      const body = await response.json() as { browse: { entries: unknown[] } }

      expect(response.status).toBe(200)
      expect(body.browse.entries).toHaveLength(1)
      expect(browseDirectory).toHaveBeenCalledWith(undefined, '/root')
    })

    it('refuses when the account has no root to browse from', async () => {
      const response = await app.request('/api/bff/files/browse')
      const body = await response.json() as { error: { code: string } }

      expect(response.status).toBe(403)
      expect(body.error.code).toBe('forbidden')
    })
  })

  describe('changing a file', () => {
    it('puts a file there', async () => {
      const file = new File(['content'], 'test.txt', { type: 'text/plain' })
      const formData = new FormData()
      formData.append('file', file)
      uploadFile.mockResolvedValue({
        name: 'test.txt',
        path: 'test-repo/test.txt',
        size: 100,
        mimeType: 'text/plain',
      })

      const response = await app.request('/api/bff/files?path=test-repo', {
        method: 'POST',
        body: formData,
      })
      const body = await response.json() as { file: { name: string; path: string } }

      expect(response.status).toBe(200)
      expect(body.file.name).toBe('test.txt')
      expect(body.file.path).toBe('test-repo/test.txt')
    })

    it('says so when there is no file to put there', async () => {
      const formData = new FormData()

      const response = await app.request('/api/bff/files?path=test-repo', {
        method: 'POST',
        body: formData,
      })
      const body = await response.json() as { error: { code: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(uploadFile).not.toHaveBeenCalled()
    })

    it('writes a file', async () => {
      createFileOrFolder.mockResolvedValue({
        name: 'newfile.ts',
        path: 'test-repo/newfile.ts',
        isDirectory: false,
        size: 50,
        lastModified: new Date(),
      })

      const response = await app.request('/api/bff/files?path=test-repo/newfile.ts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'file', content: 'export const x = 1' }),
      })
      const body = await response.json() as { file: FileInfo }

      expect(response.status).toBe(200)
      expect(body.file.size).toBe(50)
      expect(createFileOrFolder).toHaveBeenCalledWith('test-repo/newfile.ts', {
        type: 'file',
        content: 'export const x = 1',
      })
    })

    it('says the file is gone when it is removed', async () => {
      deleteFileOrFolder.mockResolvedValue(undefined)

      const response = await app.request('/api/bff/files?path=test-repo/oldfile.ts', {
        method: 'DELETE',
      })
      const body = await response.json() as { deleted: boolean }

      expect(response.status).toBe(200)
      expect(body).toEqual({ deleted: true })
      expect(deleteFileOrFolder).toHaveBeenCalledWith('test-repo/oldfile.ts')
    })

    it('changes lines and says how many there are now', async () => {
      applyFilePatches.mockResolvedValue({ success: true, totalLines: 150 })

      const response = await app.request('/api/bff/files?path=test-repo/test.ts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patches: [{ type: 'replace' as const, startLine: 10, content: 'new line\n' }],
        }),
      })
      const body = await response.json() as { patched: { success: boolean; totalLines: number } }

      expect(response.status).toBe(200)
      expect(body.patched.success).toBe(true)
      expect(body.patched.totalLines).toBe(150)
    })

    it('moves a file, in a door of its own', async () => {
      renameOrMoveFile.mockResolvedValue({
        name: 'renamed.ts',
        path: 'test-repo/renamed.ts',
        isDirectory: false,
        size: 200,
        lastModified: new Date(),
      })

      const response = await app.request('/api/bff/files/rename?path=test-repo/old.ts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPath: 'test-repo/renamed.ts' }),
      })
      const body = await response.json() as { file: FileInfo }

      expect(response.status).toBe(200)
      expect(body.file.path).toBe('test-repo/renamed.ts')
      expect(renameOrMoveFile).toHaveBeenCalledWith('test-repo/old.ts', {
        newPath: 'test-repo/renamed.ts',
      })
    })

    it('copies a file, in a door of its own', async () => {
      copyFileOrFolder.mockResolvedValue({
        name: 'copy.ts',
        path: 'test-repo/copy.ts',
        isDirectory: false,
        size: 200,
        lastModified: new Date(),
      })

      const response = await app.request('/api/bff/files/copy?path=test-repo/old.ts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPath: 'test-repo/copy.ts', operation: 'copy' }),
      })
      const body = await response.json() as { file: FileInfo }

      expect(response.status).toBe(200)
      expect(body.file.path).toBe('test-repo/copy.ts')
      expect(copyFileOrFolder).toHaveBeenCalledWith('test-repo/old.ts', {
        newPath: 'test-repo/copy.ts',
        operation: 'copy',
      })
    })
  })
})
