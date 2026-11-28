import type {
  CreateSkillRequest,
  InstallSkillResponse,
  SkillFileInfo,
  SkillScope,
  UpdateSkillRequest,
} from '@opencode-manager/shared'
import { API_BASE_URL } from '@/config'
import { fetchWrapper, FetchError } from './fetchWrapper'
import { appendFilesWithManifest } from './uploadManifest'

/**
 * The skills an agent can be given.
 *
 * A skill is a folder of instructions the agent reads when the work calls for
 * it. The client used to ask the manager for them itself - in the manager's
 * own shape, where a listing came back as a bare array and a refusal came
 * back as a flat `{"error": "..."}`. So the client had to learn a second way
 * of hearing "no" about the same kind of thing.
 *
 * Now the client asks this layer, which answers in one shape: the listing
 * comes back under the name of what it is, and a refusal comes back as the
 * refusal that means it.
 */
export const BFF_SKILLS_ENDPOINT = '/api/bff/skills'

export type { SkillFileInfo, SkillScope }

/**
 * The skills.
 *
 * The count of them is the server's to say. When the listing cannot be had,
 * this throws - and a client that turns that into an empty list is telling
 * the person there are no skills, when the truth is that nobody knows.
 */
export async function listSkills(repoId?: number, directory?: string): Promise<SkillFileInfo[]> {
  const params = new URLSearchParams()
  if (repoId !== undefined) params.set('repoId', String(repoId))
  if (directory !== undefined) params.set('directory', directory)
  const query = params.toString() ? `?${params.toString()}` : ''

  const body = await fetchWrapper<{ skills: SkillFileInfo[] }>(
    `${API_BASE_URL}${BFF_SKILLS_ENDPOINT}${query}`,
  )

  // The server checks its own answer against its own shape before it leaves
  // the layer, so this should never happen - and if it does, the truth is
  // "nobody knows", not "there are none". So it is a failure, and it says so:
  // a client that handed the wrong shape on would be saying "there are no
  // skills" about a server that never said that.
  if (!Array.isArray(body?.skills)) {
    throw new FetchError('Unexpected skills response', 200, 'INVALID_SHAPE')
  }

  return body.skills
}

/**
 * One skill.
 */
export async function getSkill(
  name: string,
  scope: SkillScope,
  repoId?: number,
): Promise<SkillFileInfo> {
  const params = new URLSearchParams({ scope })
  if (repoId !== undefined) params.set('repoId', String(repoId))

  const body = await fetchWrapper<{ skill: SkillFileInfo }>(
    `${API_BASE_URL}${BFF_SKILLS_ENDPOINT}/${encodeURIComponent(name)}?${params.toString()}`,
  )
  return body.skill
}

/**
 * A skill that is written down.
 */
export async function createSkill(data: CreateSkillRequest): Promise<SkillFileInfo> {
  const body = await fetchWrapper<{ skill: SkillFileInfo }>(`${API_BASE_URL}${BFF_SKILLS_ENDPOINT}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  return body.skill
}

/**
 * A skill that is written down again.
 */
export async function updateSkill(
  name: string,
  scope: SkillScope,
  data: UpdateSkillRequest,
  repoId?: number,
): Promise<SkillFileInfo> {
  const params = new URLSearchParams({ scope })
  if (repoId !== undefined) params.set('repoId', String(repoId))

  const body = await fetchWrapper<{ skill: SkillFileInfo }>(
    `${API_BASE_URL}${BFF_SKILLS_ENDPOINT}/${encodeURIComponent(name)}?${params.toString()}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    },
  )
  return body.skill
}

/**
 * A skill that is no longer there.
 */
export async function deleteSkill(
  name: string,
  scope: SkillScope,
  repoId?: number,
): Promise<{ deleted: true; restartRequired: boolean }> {
  const params = new URLSearchParams({ scope })
  if (repoId !== undefined) params.set('repoId', String(repoId))

  return fetchWrapper<{ deleted: true; restartRequired: boolean }>(
    `${API_BASE_URL}${BFF_SKILLS_ENDPOINT}/${encodeURIComponent(name)}?${params.toString()}`,
    { method: 'DELETE' },
  )
}

/**
 * A skill that is put there.
 *
 * The answer names what landed, because a person who installed a skill wants
 * to know what arrived - and which file did not.
 */
export async function installSkillFromGithub(
  data: {
    url: string
    scope: SkillScope
    repoId?: number
    overwrite?: boolean
  },
): Promise<InstallSkillResponse> {
  const body = await fetchWrapper<{ installed: InstallSkillResponse }>(
    `${API_BASE_URL}${BFF_SKILLS_ENDPOINT}/install`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceType: 'github', ...data }),
    },
  )
  return body.installed
}

/**
 * A skill that is put there, from files the browser picked.
 */
export async function installSkillFromUpload(data: {
  files: File[]
  scope: SkillScope
  repoId?: number
  overwrite?: boolean
}): Promise<InstallSkillResponse> {
  const formData = new FormData()
  formData.append('sourceType', 'upload')
  formData.append('scope', data.scope)
  if (data.repoId !== undefined) formData.append('repoId', String(data.repoId))
  if (data.overwrite !== undefined) formData.append('overwrite', String(data.overwrite))

  appendFilesWithManifest(formData, data.files)

  const body = await fetchWrapper<{ installed: InstallSkillResponse }>(
    `${API_BASE_URL}${BFF_SKILLS_ENDPOINT}/install`,
    {
      method: 'POST',
      body: formData,
    },
  )
  return body.installed
}
