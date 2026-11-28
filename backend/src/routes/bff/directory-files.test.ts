import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Hono } from 'hono'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { createBffDirectoryFileRoutes } from './directory-files'
import { opencodeServerManager } from '../../services/opencode-single-server'

/**
 * The layer's opencode directory file family.
 *
 * These tests walk a real disk and the real service, because the facts that
 * matter here are facts about the disk: which files are there, which file
 * is not, and - the one this family got wrong - what is said when a file is
 * not there.
 *
 * The sentence is not this layer's to choose. It is the one the error that
 * means "not there" carries, and it names the path, so a person who is told
 * where to look can go and look.
 */
describe('the layer, the opencode directory files', () => {
  let app: Hono
  let workspacePath: string
  let originalWorkspacePath: string | undefined
  let markRestartPendingSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    markRestartPendingSpy = vi
      .spyOn(opencodeServerManager, 'markRestartPending')
      .mockImplementation(() => undefined)

    originalWorkspacePath = process.env.WORKSPACE_PATH
    workspacePath = await mkdtemp(join(tmpdir(), 'ocm-directory-files-'))
    process.env.WORKSPACE_PATH = workspacePath

    app = new Hono()
    app.route('/api/bff/directory-files', createBffDirectoryFileRoutes())
  })

  afterEach(async () => {
    if (originalWorkspacePath) {
      process.env.WORKSPACE_PATH = originalWorkspacePath
    } else {
      delete process.env.WORKSPACE_PATH
    }
    await rm(workspacePath, { recursive: true, force: true })
    markRestartPendingSpy.mockRestore()
  })

  async function seed(): Promise<void> {
    await mkdir(join(workspacePath, '.config/opencode/commands/git'), { recursive: true })
    await mkdir(join(workspacePath, '.config/opencode/agents/team'), { recursive: true })
    await writeFile(join(workspacePath, '.config/opencode/commands/git/commit.md'), 'commit body')
    await writeFile(join(workspacePath, '.config/opencode/commands/git/.DS_Store'), 'metadata')
    await writeFile(join(workspacePath, '.config/opencode/agents/team/planner.md'), 'planner body')
  }

  describe('the listing', () => {
    it('answers with the files, under the name of what they are', async () => {
      await seed()

      const response = await app.request('/api/bff/directory-files?kind=commands')
      const body = await response.json() as { files: unknown[] }

      expect(response.status).toBe(200)
      expect(body.files).toEqual([
        { kind: 'commands', name: 'commit', relativePath: 'git/commit.md' },
      ])
    })

    it('lists each kind on its own', async () => {
      await seed()

      const response = await app.request('/api/bff/directory-files?kind=agents')
      const body = await response.json() as { files: unknown[] }

      expect(body.files).toEqual([
        { kind: 'agents', name: 'planner', relativePath: 'team/planner.md' },
      ])
    })

    it('answers with an empty list when the directory holds no markdown', async () => {
      const response = await app.request('/api/bff/directory-files?kind=commands')
      const body = await response.json() as { files: unknown[] }

      expect(response.status).toBe(200)
      expect(body.files).toEqual([])
    })

    it('refuses a request that did not name the kind', async () => {
      const response = await app.request('/api/bff/directory-files')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('Name which kind of files: agents or commands')
    })

    it('refuses a kind that is not one of the two', async () => {
      const response = await app.request('/api/bff/directory-files?kind=unknown')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The kind must be agents or commands')
    })
  })

  describe('the file itself', () => {
    it('answers with the file and what is written in it', async () => {
      await seed()

      const response = await app.request(
        '/api/bff/directory-files/content?kind=commands&relativePath=git/commit.md',
      )
      const body = await response.json() as { file: { content: string } }

      expect(response.status).toBe(200)
      expect(body.file.content).toBe('commit body')
    })

    it('says "not there" in the one sentence, and names the path', async () => {
      const response = await app.request(
        '/api/bff/directory-files/content?kind=agents&relativePath=missing.md',
      )
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      expect(body.error.message).toBe('No file is known under ".config/opencode/agents/missing.md"')
    })

    it('refuses a request that did not name the file', async () => {
      const response = await app.request('/api/bff/directory-files/content?kind=agents')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('Name the file to read')
    })
  })

  describe('writing', () => {
    it('writes the file and says that the agent has to read it again', async () => {
      await seed()

      const response = await app.request('/api/bff/directory-files', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'commands', relativePath: 'git/commit.md', content: 'new body' }),
      })
      const body = await response.json() as { file: { relativePath: string }; restartRequired: boolean }

      expect(response.status).toBe(200)
      expect(body.file.relativePath).toBe('git/commit.md')
      expect(body.restartRequired).toBe(true)
      await expect(
        readFile(join(workspacePath, '.config/opencode/commands/git/commit.md'), 'utf8'),
      ).resolves.toBe('new body')
      expect(markRestartPendingSpy).toHaveBeenCalledTimes(1)
    })

    it('says "not there" when the file to write is not there', async () => {
      const response = await app.request('/api/bff/directory-files', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'commands', relativePath: 'missing.md', content: 'body' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.message).toBe('No file is known under ".config/opencode/commands/missing.md"')
      expect(markRestartPendingSpy).not.toHaveBeenCalled()
    })

    it('refuses a body that did not name the file', async () => {
      const response = await app.request('/api/bff/directory-files', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'commands' }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe(
        'Name the file to write: its kind, its path, and what to write in it',
      )
    })
  })

  describe('removing', () => {
    it('removes the file and says that the agent has to read it again', async () => {
      await seed()

      const response = await app.request(
        '/api/bff/directory-files?kind=commands&relativePath=git/commit.md',
        { method: 'DELETE' },
      )
      const body = await response.json() as { deleted: boolean; restartRequired: boolean }

      expect(response.status).toBe(200)
      expect(body.deleted).toBe(true)
      expect(body.restartRequired).toBe(true)
      await expect(
        readFile(join(workspacePath, '.config/opencode/commands/git/commit.md'), 'utf8'),
      ).rejects.toThrow()
      expect(markRestartPendingSpy).toHaveBeenCalledTimes(1)
    })

    it('says "not there" when the file to remove is not there', async () => {
      const response = await app.request(
        '/api/bff/directory-files?kind=commands&relativePath=missing.md',
        { method: 'DELETE' },
      )
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.message).toBe('No file is known under ".config/opencode/commands/missing.md"')
      expect(markRestartPendingSpy).not.toHaveBeenCalled()
    })

    it('refuses a request that did not name the file', async () => {
      const response = await app.request('/api/bff/directory-files?kind=commands', {
        method: 'DELETE',
      })
      const body = await response.json() as { error: { message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('Name the file to remove')
    })
  })

  describe('putting files there', () => {
    it('installs the uploaded files and names what landed', async () => {
      const formData = new FormData()
      formData.append('kind', 'commands')
      formData.append('fileManifest', JSON.stringify([
        { fieldName: 'file0', relativePath: 'commands/git/commit.md' },
        { fieldName: 'file1', relativePath: 'commands/.DS_Store' },
      ]))
      formData.append('file0', new File(['commit body'], 'commit.md', { type: 'text/markdown' }))

      const response = await app.request('/api/bff/directory-files/install', {
        method: 'POST',
        body: formData,
      })
      const body = await response.json() as {
        installed: { kind: string; filesInstalled: string[] }
        restartRequired: boolean
      }

      expect(response.status).toBe(200)
      expect(body.installed).toEqual({ kind: 'commands', filesInstalled: ['git/commit.md'] })
      expect(body.restartRequired).toBe(true)
      await expect(
        readFile(join(workspacePath, '.config/opencode/commands/git/commit.md'), 'utf8'),
      ).resolves.toBe('commit body')
      expect(markRestartPendingSpy).toHaveBeenCalledTimes(1)
    })

    it('refuses an upload that is not a multipart form', async () => {
      const response = await app.request('/api/bff/directory-files/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'agents' }),
      })
      const body = await response.json() as { error: { message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('The upload has to be a multipart form')
    })

    it('refuses an upload that holds no markdown', async () => {
      const formData = new FormData()
      formData.append('kind', 'agents')
      formData.append('fileManifest', JSON.stringify([
        { fieldName: 'file0', relativePath: 'agents/notes.txt' },
      ]))
      formData.append('file0', new File(['notes'], 'notes.txt', { type: 'text/plain' }))

      const response = await app.request('/api/bff/directory-files/install', {
        method: 'POST',
        body: formData,
      })
      const body = await response.json() as { error: { message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('No markdown agents files found')
    })
  })
})
