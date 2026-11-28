import type { DirectoryFileKind } from '@opencode-manager/shared/api/bff'
import { API_BASE_URL } from '@/config'
import { fetchWrapper } from './fetchWrapper'
import { appendFilesWithManifest } from './uploadManifest'

/**
 * Where the configuration directory's files live.
 *
 * The commands and the agents that an agent reads are written down as
 * markdown files next to the configuration, and the client used to ask the
 * manager for them itself - in the manager's own shape, where a refusal
 * said "File not found" and a listing came back as a bare array that a
 * client had to learn a second time.
 *
 * Now the client asks this layer, which answers in one shape: the listing
 * comes back under the name of what it is, and a file that is not there is
 * said by the one sentence that says it - the one that names the path, so
 * a person who is told where to look can go and look.
 */
export const BFF_DIRECTORY_FILES_ENDPOINT = '/api/bff/directory-files'

export type { DirectoryFileKind }

/**
 * One of those files, as the layer names it.
 *
 * `relativePath` is the path inside the kind's own directory, which is where
 * the file lives: `git/commit.md` is a command that sits in a folder called
 * `git`.
 */
export interface DirectoryFileInfo {
  kind: DirectoryFileKind
  name: string
  relativePath: string
}

/**
 * The files of one kind.
 */
export async function listDirectoryFiles(
  kind: DirectoryFileKind,
): Promise<DirectoryFileInfo[]> {
  const body = await fetchWrapper<{ files: DirectoryFileInfo[] }>(
    `${API_BASE_URL}${BFF_DIRECTORY_FILES_ENDPOINT}?kind=${encodeURIComponent(kind)}`,
  )
  return body.files
}

/**
 * One of those files, with what is written in it.
 */
export async function getDirectoryFile(
  kind: DirectoryFileKind,
  relativePath: string,
): Promise<DirectoryFileInfo & { content: string }> {
  const params = new URLSearchParams({ kind, relativePath })
  const body = await fetchWrapper<{ file: DirectoryFileInfo & { content: string } }>(
    `${API_BASE_URL}${BFF_DIRECTORY_FILES_ENDPOINT}/content?${params.toString()}`,
  )
  return body.file
}

/**
 * Writes a file's whole contents.
 */
export async function updateDirectoryFile(data: {
  kind: DirectoryFileKind
  relativePath: string
  content: string
}): Promise<DirectoryFileInfo> {
  const body = await fetchWrapper<{ file: DirectoryFileInfo; restartRequired: boolean }>(
    `${API_BASE_URL}${BFF_DIRECTORY_FILES_ENDPOINT}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    },
  )
  return body.file
}

/**
 * Removes a file.
 */
export async function deleteDirectoryFile(
  kind: DirectoryFileKind,
  relativePath: string,
): Promise<{ deleted: true; restartRequired: boolean }> {
  const params = new URLSearchParams({ kind, relativePath })
  return fetchWrapper<{ deleted: true; restartRequired: boolean }>(
    `${API_BASE_URL}${BFF_DIRECTORY_FILES_ENDPOINT}?${params.toString()}`,
    { method: 'DELETE' },
  )
}

/**
 * Puts a folder of files there.
 *
 * The answer names what landed, because a person who uploaded a folder wants
 * to know what arrived - and which file did not.
 */
export async function installDirectoryFiles(data: {
  kind: DirectoryFileKind
  files: File[]
}): Promise<{
  installed: { kind: DirectoryFileKind; filesInstalled: string[] }
  restartRequired: boolean
}> {
  const formData = new FormData()
  formData.append('kind', data.kind)

  appendFilesWithManifest(formData, data.files)

  return fetchWrapper(`${API_BASE_URL}${BFF_DIRECTORY_FILES_ENDPOINT}/install`, {
    method: 'POST',
    body: formData,
  })
}
