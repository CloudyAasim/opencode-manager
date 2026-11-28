import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FetchError } from '@opencode-manager/shared'
import {
  createSkill,
  deleteSkill,
  getSkill,
  installSkillFromGithub,
  installSkillFromUpload,
  listSkills,
  updateSkill,
} from './skills'

describe('the skills client', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function ok(payload: unknown): void {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }))
  }

  describe('the listing', () => {
    it('asks the layer, not the manager', async () => {
      ok({ skills: [{ name: 'teach', scope: 'global' }] })

      await listSkills()

      expect(fetchMock.mock.calls[0][0]).toEqual(
        expect.stringContaining('/api/bff/skills'),
      )
      expect(fetchMock.mock.calls[0][0]).not.toEqual(
        expect.stringContaining('/api/settings/skills'),
      )
    })

    it('unwraps the skills from under the name of what they are', async () => {
      const payload = [{ name: 'teach', scope: 'global' }]
      ok({ skills: payload })

      await expect(listSkills()).resolves.toEqual(payload)
    })

    it('names the repository when one is asked for', async () => {
      ok({ skills: [] })

      await listSkills(1)

      expect(fetchMock.mock.calls[0][0]).toEqual(
        expect.stringContaining('/api/bff/skills?repoId=1'),
      )
    })

    it.each([
      ['an object', { skills: {} }],
      ['a string', { skills: 'no skills here' }],
      ['a number', { skills: 7 }],
    ])('rejects %s instead of handing it on as a list', async (_label, payload) => {
      ok(payload)

      // A 200 with the wrong shape used to be indistinguishable from success
      // all the way down to a `.filter`. And a list that is handed on wrong is
      // a list that says "there are none" about a server that never said so.
      await expect(listSkills()).rejects.toThrow(FetchError)
    })

    it('still surfaces a real HTTP failure as before', async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'not_found', message: 'nope' } }), { status: 404 }),
      )

      await expect(listSkills()).rejects.toThrow('nope')
    })
  })

  describe('one skill', () => {
    it('unwraps the skill from under the name of what it is', async () => {
      ok({ skill: { name: 'teach' } })

      await expect(getSkill('teach', 'global')).resolves.toEqual({ name: 'teach' })
      expect(fetchMock.mock.calls[0][0]).toEqual(
        expect.stringContaining('/api/bff/skills/teach?scope=global'),
      )
    })

    it('writes a skill and unwraps the one that was written', async () => {
      ok({ skill: { name: 'teach' }, restartRequired: true })

      await expect(
        createSkill({ name: 'teach', description: 'A teaching skill', body: '## Teach', scope: 'global' }),
      ).resolves.toEqual({ name: 'teach' })
      expect(fetchMock.mock.calls[0][1].method).toBe('POST')
    })

    it('writes a skill that was written before', async () => {
      ok({ skill: { name: 'teach', description: 'A teaching skill' }, restartRequired: true })

      await expect(
        updateSkill('teach', 'global', { description: 'A teaching skill' }),
      ).resolves.toEqual({ name: 'teach', description: 'A teaching skill' })
      expect(fetchMock.mock.calls[0][1].method).toBe('PUT')
    })

    it('removes a skill and says that it is gone', async () => {
      ok({ deleted: true, restartRequired: true })

      await expect(deleteSkill('teach', 'global')).resolves.toEqual({
        deleted: true,
        restartRequired: true,
      })
      expect(fetchMock.mock.calls[0][1].method).toBe('DELETE')
    })
  })

  describe('putting a skill there', () => {
    it('posts JSON to the layer and unwraps what landed', async () => {
      ok({
        installed: {
          skill: { name: 'teach' },
          overwritten: false,
          sourceType: 'github',
          filesInstalled: ['SKILL.md'],
        },
        restartRequired: true,
      })

      const result = await installSkillFromGithub({
        url: 'https://github.com/user/repo/tree/main/teach',
        scope: 'global',
      })

      expect(result.skill.name).toBe('teach')

      const callUrl = fetchMock.mock.calls[0][0]
      expect(callUrl).toEqual(expect.stringContaining('/api/bff/skills/install'))

      const callOptions = fetchMock.mock.calls[0][1]
      expect(callOptions.method).toBe('POST')
      expect(callOptions.headers['Content-Type']).toBe('application/json')

      const body = JSON.parse(callOptions.body)
      expect(body.sourceType).toBe('github')
    })

    it('posts FormData manifest and files', async () => {
      ok({
        installed: {
          skill: { name: 'teach' },
          overwritten: false,
          sourceType: 'upload',
          filesInstalled: ['teach/SKILL.md'],
        },
        restartRequired: true,
      })

      const file = new File(['# Teach Skill'], 'SKILL.md', { type: 'text/markdown' })
      Object.defineProperty(file, 'webkitRelativePath', { value: 'teach/SKILL.md' })

      const result = await installSkillFromUpload({ files: [file], scope: 'global' })

      expect(result.sourceType).toBe('upload')

      const callUrl = fetchMock.mock.calls[0][0]
      expect(callUrl).toEqual(expect.stringContaining('/api/bff/skills/install'))

      const callOptions = fetchMock.mock.calls[0][1]
      expect(callOptions.method).toBe('POST')
      expect(callOptions.headers?.hasOwnProperty).toBeFalsy()

      const formData = callOptions.body as FormData
      expect(formData.get('sourceType')).toBe('upload')
      expect(formData.get('file0')).toBe(file)

      const manifest = JSON.parse(formData.get('fileManifest') as string)
      expect(manifest).toHaveLength(1)
      expect(manifest[0].fieldName).toBe('file0')
      expect(manifest[0].relativePath).toBe('teach/SKILL.md')
    })

    it('surfaces 409 conflict as FetchError', async () => {
      fetchMock.mockResolvedValue(
        new Response(
          JSON.stringify({ error: { code: 'conflict', message: 'A global skill is already known under "teach"' } }),
          { status: 409 },
        ),
      )

      await expect(
        installSkillFromGithub({
          url: 'https://github.com/user/repo/tree/main/teach',
          scope: 'global',
        }),
      ).rejects.toThrow(FetchError)

      await expect(
        installSkillFromGithub({
          url: 'https://github.com/user/repo/tree/main/teach',
          scope: 'global',
        }),
      ).rejects.toMatchObject({ statusCode: 409 })
    })
  })
})
