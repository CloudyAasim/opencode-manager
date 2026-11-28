import { useQuery } from '@tanstack/react-query'
import { fetchWrapper, fetchWrapperBlob } from './fetchWrapper'
import { API_BASE_URL } from '@/config'
import { saveFile } from '@/lib/download'
import { downloadFileName } from '@opencode-manager/shared/utils/download'
import type { FileInfo, ChunkedFileInfo, PatchOperation } from '@/types/files'

/**
 * The files the client is working with.
 *
 * The client asks the layer - the same layer it asks about conversations with
 * - and the layer answers in the one shape the server says things in: the
 * answer is wrapped in the name of what it is, so a client knows what it got
 * without having to know the route it asked.
 *
 * The URLs are written out here, in full, because they are the addresses this
 * client talks to for its files: the layer's, not the manager's own.
 */
export const BFF_FILES_ENDPOINT = '/api/bff/files'

function pathQuery(path: string): string {
  return `path=${encodeURIComponent(path)}`
}

/**
 * The address of one file.
 *
 * The answer at this address is the file, or the listing of a folder, wrapped
 * in the name of what it is.
 */
export function getFileApiUrl(path: string): string {
  return `${API_BASE_URL}${BFF_FILES_ENDPOINT}?${pathQuery(path)}`
}

/**
 * The address of the file as it is on disk.
 *
 * Bytes, not an answer: this is what an image tag points at and what a
 * download saves.
 */
export function getRawFileUrl(path: string): string {
  return `${API_BASE_URL}${BFF_FILES_ENDPOINT}/raw?${pathQuery(path)}`
}

/**
 * The address of the file as a download.
 */
export function getFileDownloadUrl(path: string): string {
  return `${API_BASE_URL}${BFF_FILES_ENDPOINT}/download?${pathQuery(path)}`
}

/**
 * One file, as the layer answers about it.
 */
export async function fetchFileInfo(path: string): Promise<FileInfo> {
  const body = await fetchWrapper<{ file: FileInfo }>(getFileApiUrl(path))
  return body.file
}

export function useFile(path: string | undefined) {
  return useQuery({
    queryKey: ['file', path],
    queryFn: () => path ? fetchFileInfo(path) : Promise.reject(new Error('No file path provided')),
    enabled: !!path,
  })
}

export async function fetchFileRange(path: string, startLine: number, endLine: number): Promise<ChunkedFileInfo> {
  const body = await fetchWrapper<{ chunk: ChunkedFileInfo }>(
    `${API_BASE_URL}${BFF_FILES_ENDPOINT}/range?${pathQuery(path)}&startLine=${startLine}&endLine=${endLine}`,
  )
  return body.chunk
}

export async function getIgnoredPaths(path: string): Promise<{ ignoredPaths: string[] }> {
  return fetchWrapper<{ ignoredPaths: string[] }>(
    `${API_BASE_URL}${BFF_FILES_ENDPOINT}/ignored-paths?${pathQuery(path)}`,
  )
}

export interface DownloadOptions {
  includeGit?: boolean
  includePaths?: string[]
}

export async function downloadDirectoryAsZip(path: string, options?: DownloadOptions): Promise<void> {
  const params = new URLSearchParams({ path })
  if (options?.includeGit) params.set('includeGit', 'true')
  if (options?.includePaths?.length) params.set('includePaths', options.includePaths.join(','))

  const blob = await fetchWrapperBlob(`${API_BASE_URL}${BFF_FILES_ENDPOINT}/download-zip?${params.toString()}`)
  const dirName = downloadFileName(path)
  await saveFile(blob, `${dirName}.zip`)
}

export async function applyFilePatches(
  path: string,
  patches: PatchOperation[],
): Promise<{ success: boolean; totalLines: number }> {
  const body = await fetchWrapper<{ patched: { success: boolean; totalLines: number } }>(
    getFileApiUrl(path),
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ patches }),
    },
  )
  return body.patched
}

/**
 * Removes a file or directory. The path is absolute and must be inside one of
 * the caller's allowed roots - the file browser's root and the user's settings
 * directory are both in them, so this also covers the assistant workspace,
 * which is a sibling of the projects directory and therefore unreachable
 * through the browser's own navigation.
 */
export async function deleteFileOrFolder(path: string): Promise<{ deleted: true }> {
  return fetchWrapper<{ deleted: true }>(getFileApiUrl(path), { method: 'DELETE' })
}

/**
 * Writes a file's whole contents.
 *
 * `PUT` with a `content` body overwrites even when the file already exists,
 * which is what an editor needs. The patch endpoint only speaks line ranges,
 * and turning "the user typed this" into a range is a way to lose content when
 * the file changed underneath.
 */
export async function saveFileContent(path: string, content: string): Promise<FileInfo> {
  const body = await fetchWrapper<{ file: FileInfo }>(getFileApiUrl(path), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'file', content }),
  })
  return body.file
}

/**
 * Puts a new file or folder there.
 *
 * A folder is a file that holds other files, as far as the browser is
 * concerned, so the same door takes both.
 */
export async function createFileOrFolder(
  path: string,
  type: 'file' | 'folder',
  content = '',
): Promise<FileInfo> {
  const body = await fetchWrapper<{ file: FileInfo }>(getFileApiUrl(path), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(type === 'file' ? { type, content } : { type }),
  })
  return body.file
}

/**
 * Moves a file.
 *
 * Moving has a door of its own, because it has an answer of its own: the file
 * it became, named.
 */
export async function renameFile(path: string, newPath: string): Promise<FileInfo> {
  const body = await fetchWrapper<{ file: FileInfo }>(
    `${API_BASE_URL}${BFF_FILES_ENDPOINT}/rename?${pathQuery(path)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPath }),
    },
  )
  return body.file
}

/**
 * Copies a file.
 */
export async function copyFile(path: string, newPath: string): Promise<FileInfo> {
  const body = await fetchWrapper<{ file: FileInfo }>(
    `${API_BASE_URL}${BFF_FILES_ENDPOINT}/copy?${pathQuery(path)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newPath, operation: 'copy' }),
    },
  )
  return body.file
}

/**
 * Puts a file into a folder.
 */
export async function uploadFileTo(
  path: string,
  file: File,
  relativePath?: string,
): Promise<{ name: string; path: string; size: number }> {
  const formData = new FormData()
  formData.append('file', file)
  if (relativePath) formData.append('relativePath', relativePath)

  const body = await fetchWrapper<{ file: { name: string; path: string; size: number } }>(
    getFileApiUrl(path),
    { method: 'POST', body: formData },
  )
  return body.file
}
