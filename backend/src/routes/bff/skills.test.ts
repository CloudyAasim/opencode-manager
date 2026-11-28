import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Hono } from 'hono'
import { Database } from 'bun:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { migrate } from '../../db/migration-runner'
import { allMigrations } from '../../db/migrations'
import { createBffSkillRoutes } from './skills'
import { opencodeServerManager } from '../../services/opencode-single-server'
import { ConflictError, ValidationError } from '../../utils/errors'

/**
 * The layer's skills family.
 *
 * These tests walk the real service against a real disk, because the facts
 * that matter here are facts about what the service said: a skill that is
 * not there, a skill that is already there, and - the one this family got
 * wrong - which of those two the server said.
 *
 * The status code is not this layer's to guess. It is the kind of failure
 * that decides it, and the wording of a message is not a kind. So the tests
 * below include failures whose wording says nothing about what kind they are:
 * a conflict that never says "already exists" is still a conflict, and a
 * broken server whose message happens to mention a missing file is still a
 * broken server.
 */
const ADMIN = { id: 'u-admin', role: 'admin' as const, username: 'admin' }

describe('the layer, the skills', () => {
  let app: Hono
  let database: Database
  let workspacePath: string
  let globalSkillsPath: string
  let originalWorkspacePath: string | undefined
  let markRestartPendingSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    markRestartPendingSpy = vi
      .spyOn(opencodeServerManager, 'markRestartPending')
      .mockImplementation(() => undefined)

    originalWorkspacePath = process.env.WORKSPACE_PATH
    workspacePath = await mkdtemp(join(tmpdir(), 'ocm-skills-'))
    globalSkillsPath = join(workspacePath, 'global-skills')
    process.env.WORKSPACE_PATH = workspacePath

    const env = await import('@opencode-manager/shared/config/env')
    vi.spyOn(env, 'getWorkspacePath').mockReturnValue(workspacePath)
    vi.spyOn(env, 'getOpenCodeGlobalSkillsPath').mockReturnValue(globalSkillsPath)

    database = new Database(':memory:')
    migrate(database, allMigrations)

    app = new Hono()
    app.use('*', async (c, next) => {
      (c as unknown as { set: (key: string, value: unknown) => void }).set('user', ADMIN)
      await next()
    })
    app.route('/api/bff/skills', createBffSkillRoutes(database))
  })

  afterEach(async () => {
    markRestartPendingSpy.mockRestore()
    vi.restoreAllMocks()
    database.close()
    if (originalWorkspacePath) {
      process.env.WORKSPACE_PATH = originalWorkspacePath
    } else {
      delete process.env.WORKSPACE_PATH
    }
    await rm(workspacePath, { recursive: true, force: true })
  })

  async function seedSkill(name: string): Promise<void> {
    const dir = join(globalSkillsPath, name)
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'SKILL.md'),
      `---\nname: ${name}\ndescription: The ${name} skill\n---\n## ${name}\n\nBody`,
    )
  }

  describe('the listing', () => {
    it('answers with the skills, under the name of what they are', async () => {
      await seedSkill('review')

      const response = await app.request('/api/bff/skills')
      const body = await response.json() as { skills: Array<{ name: string }> }

      expect(response.status).toBe(200)
      // Not a bare array: an array is a shape the client has to learn twice.
      expect(Array.isArray(body)).toBe(false)
      expect(body.skills.map((skill) => skill.name)).toContain('review')
    })

    it('refuses a request that cannot be attributed to anybody', async () => {
      const anonymous = new Hono()
      anonymous.route('/api/bff/skills', createBffSkillRoutes(database))

      const response = await anonymous.request('/api/bff/skills')

      expect(response.status).toBe(403)
    })

    it('refuses a repository that belongs to somebody else', async () => {
      const { createRepo } = await import('../../db/queries')
      const theirs = createRepo(database, {
        isLocal: true,
        localPath: 'theirs',
        sourcePath: join(workspacePath, 'theirs'),
        branch: 'main',
        defaultBranch: 'main',
        cloneStatus: 'ready',
        clonedAt: Date.now(),
        userId: 'u-somebody-else',
      })

      const response = await app.request(`/api/bff/skills?repoId=${theirs.id}`)

      expect(response.status).toBe(403)
    })
  })

  describe('the directory has to be the caller own', () => {
    const ALICE = { id: 'u-alice', role: 'user' as const, username: 'alice' }

    function asUser(user: { id: string; role: 'user'; username: string | null }): Hono {
      const wrapper = new Hono()
      wrapper.use('*', async (c, next) => {
        (c as unknown as { set: (key: string, value: unknown) => void }).set('user', user)
        await next()
      })
      wrapper.route('/api/bff/skills', createBffSkillRoutes(database))
      return wrapper
    }

    it('refuses a directory in another tenant workspace', async () => {
      const { getUserWorkspacePath } = await import('@opencode-manager/shared/config/env')
      const foreign = join(getUserWorkspacePath('bob'), 'RelayAB')
      await mkdir(foreign, { recursive: true })

      const response = await asUser(ALICE).request(
        `/api/bff/skills?directory=${encodeURIComponent(foreign)}`,
      )

      expect(response.status).toBe(403)
    })

    it('refuses a traversal out of the caller own workspace', async () => {
      const { getUserWorkspacePath } = await import('@opencode-manager/shared/config/env')
      const bobDir = join(getUserWorkspacePath('bob'), 'RelayAB')
      await mkdir(bobDir, { recursive: true })
      // As a string, not via `path.join`: the door measures the directory as it
      // arrives, so a check that ran before resolution would pass this.
      const sneaky = `${getUserWorkspacePath('alice')}/../../../bob/RelayAB`

      const response = await asUser(ALICE).request(
        `/api/bff/skills?directory=${encodeURIComponent(sneaky)}`,
      )

      expect(response.status).toBe(403)
    })

    it('still lists skills for a directory inside the caller own workspace', async () => {
      // The positive half. Without it, "always 403" would satisfy everything
      // above and the door would be dead rather than safe.
      const { getUserWorkspacePath } = await import('@opencode-manager/shared/config/env')
      const own = join(getUserWorkspacePath('alice'), 'RelayAB')
      await mkdir(own, { recursive: true })

      const response = await asUser(ALICE).request(
        `/api/bff/skills?directory=${encodeURIComponent(own)}`,
      )
      const body = await response.json() as { skills: unknown[] }

      expect(response.status).toBe(200)
      expect(body.skills).toEqual([])
    })
  })

  describe('one skill', () => {
    it('answers with the skill', async () => {
      await seedSkill('review')

      const response = await app.request('/api/bff/skills/review?scope=global')
      const body = await response.json() as { skill: { name: string } }

      expect(response.status).toBe(200)
      expect(body.skill.name).toBe('review')
    })

    it('refuses a request that did not name the scope', async () => {
      const response = await app.request('/api/bff/skills/review')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('Name which scope: global or project')
    })

    it('refuses a scope that is not one of the two', async () => {
      const response = await app.request('/api/bff/skills/review?scope=everywhere')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('The scope must be global or project')
    })

    it('says that a skill that is not there is not there', async () => {
      const response = await app.request('/api/bff/skills/nowhere?scope=global')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(404)
      expect(body.error.code).toBe('not_found')
      // The same sentence the other families say, in the layer's own words.
      expect(body.error.message).toBe('No global skill is known under "nowhere"')
    })

    it('refuses a repository id that is not a number', async () => {
      const response = await app.request('/api/bff/skills/review?scope=project&repoId=abc')
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('The repoId must be a number')
    })
  })

  describe('writing one down', () => {
    it('writes a skill and says that the agent has to be restarted', async () => {
      const response = await app.request('/api/bff/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'review',
          description: 'Review changes',
          body: '## Review',
          scope: 'global',
        }),
      })
      const body = await response.json() as { skill: { name: string }; restartRequired: boolean }

      expect(response.status).toBe(200)
      expect(body.skill.name).toBe('review')
      expect(body.restartRequired).toBe(true)
      // The manager knows the agent is behind; the layer only reports it.
      expect(markRestartPendingSpy).toHaveBeenCalled()
    })

    it('refuses a request that did not name the scope', async () => {
      const response = await app.request('/api/bff/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'review', description: 'Review changes', body: '## Review' }),
      })
      const body = await response.json() as { error: { message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('Name which scope: global or project')
    })

    it('writes a skill that was written before', async () => {
      await seedSkill('review')

      const response = await app.request('/api/bff/skills/review?scope=global', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: 'Review changes' }),
      })
      const body = await response.json() as { skill: { description: string } }

      expect(response.status).toBe(200)
      expect(body.skill.description).toBe('Review changes')
    })

    it('removes a skill and says that it is gone', async () => {
      await seedSkill('review')

      const response = await app.request('/api/bff/skills/review?scope=global', { method: 'DELETE' })
      const body = await response.json() as { deleted: boolean; restartRequired: boolean }

      expect(response.status).toBe(200)
      expect(body.deleted).toBe(true)
      expect(body.restartRequired).toBe(true)

      const after = await app.request('/api/bff/skills/review?scope=global')
      expect(after.status).toBe(404)
    })
  })

  describe('the status comes from the kind of failure, not from its wording', () => {
    it('a conflict whose wording says nothing about conflicts is still a conflict', async () => {
      const skills = await import('../../services/skills')
      vi.spyOn(skills, 'createSkill').mockRejectedValue(new ConflictError('That name is taken'))

      const response = await app.request('/api/bff/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'review',
          description: 'Review changes',
          body: '## Review',
          scope: 'global',
        }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(409)
      expect(body.error.code).toBe('conflict')
      expect(body.error.message).toBe('That name is taken')
    })

    it('a broken server is a broken server even when its message mentions a missing file', async () => {
      const skills = await import('../../services/skills')
      vi.spyOn(skills, 'getSkill').mockRejectedValue(new Error('the file is not found'))

      const response = await app.request('/api/bff/skills/review?scope=global')
      const body = await response.json() as { error: { code: string } }

      // The old door read the wording and said 404. The wording is not the
      // kind: a broken server that mentions a missing file is still broken.
      expect(response.status).toBe(500)
      expect(body.error.code).toBe('internal_error')
    })

    it('a rejected request is a rejected request', async () => {
      const skills = await import('../../services/skills')
      vi.spyOn(skills, 'createSkill').mockRejectedValue(new ValidationError('That is not a skill'))

      const response = await app.request('/api/bff/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'review',
          description: 'Review changes',
          body: '## Review',
          scope: 'global',
        }),
      })
      const body = await response.json() as { error: { code: string; message: string } }

      expect(response.status).toBe(400)
      expect(body.error.code).toBe('bad_request')
      expect(body.error.message).toBe('That is not a skill')
    })
  })

  describe('putting skills there', () => {
    it('installs from a JSON body and names what landed', async () => {
      const skills = await import('../../services/skills')
      vi.spyOn(skills, 'installSkillFromGithubTree').mockResolvedValue({
        skill: {
          name: 'teach',
          description: 'A teaching skill',
          body: '## Teach',
          scope: 'global',
          location: join(globalSkillsPath, 'teach', 'SKILL.md'),
        },
        overwritten: false,
        sourceType: 'github',
        filesInstalled: ['teach/SKILL.md'],
        restartRequired: true,
      })

      const response = await app.request('/api/bff/skills/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType: 'github',
          url: 'https://github.com/example/skills/tree/main/teach',
          scope: 'global',
        }),
      })
      const body = await response.json() as {
        installed: { skill: { name: string }; filesInstalled: string[] }
        restartRequired: boolean
      }

      expect(response.status).toBe(200)
      expect(body.installed.skill.name).toBe('teach')
      expect(body.installed.filesInstalled).toEqual(['teach/SKILL.md'])
      expect(body.restartRequired).toBe(true)
    })

    it('installs from a multipart form', async () => {
      const skills = await import('../../services/skills')
      vi.spyOn(skills, 'installSkillFromUploadedFiles').mockResolvedValue({
        skill: {
          name: 'teach',
          description: 'A teaching skill',
          body: '## Teach',
          scope: 'global',
          location: join(globalSkillsPath, 'teach', 'SKILL.md'),
        },
        overwritten: false,
        sourceType: 'upload',
        filesInstalled: ['teach/SKILL.md'],
        restartRequired: true,
      })

      const formData = new FormData()
      formData.append('scope', 'global')
      formData.append('fileManifest', JSON.stringify([
        { fieldName: 'file0', relativePath: 'teach/SKILL.md' },
      ]))
      formData.append('file0', new File(['---\nname: teach\n---\nBody'], 'SKILL.md', { type: 'text/markdown' }))

      const response = await app.request('/api/bff/skills/install', {
        method: 'POST',
        body: formData,
      })
      const body = await response.json() as { installed: { skill: { name: string } } }

      expect(response.status).toBe(200)
      expect(body.installed.skill.name).toBe('teach')
    })

    it('refuses an upload that did not name the scope', async () => {
      const formData = new FormData()
      formData.append('fileManifest', JSON.stringify([
        { fieldName: 'file0', relativePath: 'teach/SKILL.md' },
      ]))
      formData.append('file0', new File(['---\nname: teach\n---\nBody'], 'SKILL.md', { type: 'text/markdown' }))

      const response = await app.request('/api/bff/skills/install', {
        method: 'POST',
        body: formData,
      })
      const body = await response.json() as { error: { message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('Name which scope: global or project')
    })

    it('refuses an install that is neither a body nor a form', async () => {
      const response = await app.request('/api/bff/skills/install', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'not a skill',
      })
      const body = await response.json() as { error: { message: string } }

      expect(response.status).toBe(400)
      expect(body.error.message).toBe('An install is a JSON body or a multipart form')
    })
  })
})
