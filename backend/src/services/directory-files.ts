import path from 'path'
import { FileNotFoundError, ValidationError } from '../utils/errors'
import { promises as fs } from 'fs'
import { getWorkspacePath } from '@opencode-manager/shared/config/env'
import type { DirectoryFileKind } from '@opencode-manager/shared/api/bff'
import { normalizeUploadRelativePath, resolveWithinDirectory } from './file-operations'
import { mkdirSafe } from '../utils/fs-safe'
import { opencodeServerManager } from './opencode-single-server'

export type { DirectoryFileKind }

interface UploadedDirectoryFile {
  relativePath: string
  content: Buffer
}

export interface InstallDirectoryFilesResult {
  kind: DirectoryFileKind
  filesInstalled: string[]
}

export interface DirectoryFileInfo {
  kind: DirectoryFileKind
  name: string
  relativePath: string
}

/**
 * Where the configuration directory is.
 *
 * The layout is the manager's own business: it is the place the agent reads
 * its commands and its agents from, and it is the one thing in here that
 * knows which agent is behind the door. The layer above does not know and
 * must not - it is supposed to say the same thing to every backend.
 */
const CONFIG_DIRECTORY = path.join('.config', 'opencode')

function getDirectoryRoot(kind: DirectoryFileKind): string {
  return path.join(getWorkspacePath(), CONFIG_DIRECTORY, kind)
}

/**
 * Where the file is, in the words the workspace uses.
 *
 * The files live under the configuration directory, and that is where a
 * person would go and look for them - so it is how they are named when they
 * are not there. A refusal that names a path is a refusal a person can act
 * on; one that does not is a shrug.
 */
function displayPathOf(kind: DirectoryFileKind, relativePath: string): string {
  return path.join(CONFIG_DIRECTORY, kind, relativePath).replace(/\\/g, '/')
}

/**
 * ENOENT, in the sentence that says it.
 *
 * The file system says "no such file or directory", which is a fact about a
 * syscall and not an answer to a person - and it says it in a shape that
 * every caller has to translate for itself, in its own words. So the
 * translation happens here, once: the service turns the syscall's word into
 * the error that means it, and the door says what that error says.
 */
function asFileNotFound(
  error: unknown,
  kind: DirectoryFileKind,
  relativePath: string,
): unknown {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
    return new FileNotFoundError(displayPathOf(kind, relativePath))
  }
  return error
}

function getNameFromRelativePath(relativePath: string): string {
  return relativePath.replace(/\.md$/i, '').split('/').pop() ?? relativePath
}

async function listMarkdownFiles(rootDir: string, currentDir = rootDir): Promise<string[]> {
  let entries
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }

  const files = await Promise.all(entries.map(async entry => {
    const absolutePath = path.join(currentDir, entry.name)
    if (entry.isDirectory()) return listMarkdownFiles(rootDir, absolutePath)
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) return []

    return [path.relative(rootDir, absolutePath).replace(/\\/g, '/')]
  }))

  return files.flat().sort((a, b) => a.localeCompare(b))
}

function getTargetRelativePath(relativePath: string, kind: DirectoryFileKind): string | null {
  const normalized = normalizeUploadRelativePath(relativePath, { collapseEmptySegments: true })
  if (!normalized.toLowerCase().endsWith('.md')) return null

  const parts = normalized.split('/')
  const kindIndex = parts.findIndex(part => part === kind)
  const targetParts = kindIndex >= 0 ? parts.slice(kindIndex + 1) : parts.slice(1)
  const fallbackParts = parts.length === 1 ? parts : targetParts
  const targetRelativePath = fallbackParts.join('/')

  return targetRelativePath || null
}

export async function installDirectoryFiles(
  kind: DirectoryFileKind,
  files: UploadedDirectoryFile[],
): Promise<InstallDirectoryFilesResult> {
  const targetRoot = getDirectoryRoot(kind)
  const preparedFiles = files.flatMap(file => {
    const relativePath = getTargetRelativePath(file.relativePath, kind)
    return relativePath ? [{ relativePath, content: file.content }] : []
  })

  if (preparedFiles.length === 0) {
    throw new ValidationError(`No markdown ${kind} files found`)
  }

  const targets = preparedFiles.map(file => ({
    relativePath: file.relativePath,
    content: file.content,
    targetFilePath: resolveWithinDirectory(targetRoot, file.relativePath, `${kind} directory`),
  }))

  await mkdirSafe(targetRoot)

  await Promise.all(
    targets.map(async target => {
      await mkdirSafe(path.dirname(target.targetFilePath))
      await fs.writeFile(target.targetFilePath, target.content)
    }),
  )

  // The agent is not running the files that were just written down, so it
  // has to be told that it is behind. The manager knows that; the layer
  // above only reports it.
  opencodeServerManager.markRestartPending()

  return {
    kind,
    filesInstalled: preparedFiles.map(file => file.relativePath),
  }
}

export async function listDirectoryFiles(kind: DirectoryFileKind): Promise<DirectoryFileInfo[]> {
  const rootDir = getDirectoryRoot(kind)
  const files = await listMarkdownFiles(rootDir)

  return files.map(relativePath => ({
    kind,
    name: getNameFromRelativePath(relativePath),
    relativePath,
  }))
}

function resolveDirectoryFilePath(kind: DirectoryFileKind, relativePath: string): string {
  const normalized = normalizeUploadRelativePath(relativePath, { collapseEmptySegments: true })
  if (!normalized.toLowerCase().endsWith('.md')) {
    throw new ValidationError(`Path must reference a markdown file: "${relativePath}"`)
  }
  return resolveWithinDirectory(getDirectoryRoot(kind), normalized, `${kind} directory`)
}

export async function getDirectoryFile(
  kind: DirectoryFileKind,
  relativePath: string,
): Promise<DirectoryFileInfo & { content: string }> {
  const filePath = resolveDirectoryFilePath(kind, relativePath)
  let content: string
  try {
    content = await fs.readFile(filePath, 'utf8')
  } catch (error) {
    throw asFileNotFound(error, kind, relativePath)
  }

  return {
    kind,
    name: getNameFromRelativePath(relativePath),
    relativePath,
    content,
  }
}

export async function updateDirectoryFile(
  kind: DirectoryFileKind,
  relativePath: string,
  content: string,
): Promise<DirectoryFileInfo> {
  const filePath = resolveDirectoryFilePath(kind, relativePath)
  try {
    await fs.access(filePath)
  } catch (error) {
    throw asFileNotFound(error, kind, relativePath)
  }
  await fs.writeFile(filePath, content, 'utf8')
  opencodeServerManager.markRestartPending()

  return {
    kind,
    name: getNameFromRelativePath(relativePath),
    relativePath,
  }
}

export async function deleteDirectoryFile(
  kind: DirectoryFileKind,
  relativePath: string,
): Promise<void> {
  const filePath = resolveDirectoryFilePath(kind, relativePath)
  try {
    await fs.unlink(filePath)
  } catch (error) {
    throw asFileNotFound(error, kind, relativePath)
  }
  opencodeServerManager.markRestartPending()
}
