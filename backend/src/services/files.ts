import fs from 'fs/promises'
import { FileNotFoundError, ForbiddenError, ValidationError } from '../utils/errors'
import path from 'path'
import { createReadStream } from 'fs'
import { createInterface } from 'readline'
import { logger } from '../utils/logger'
import { mkdirSafe } from '../utils/fs-safe'

import { 
  readFileContent, 
  readFileAsBase64,
  writeFileContent, 
  fileExists, 
  deletePath, 
  getFileStats, 
  listDirectory 
} from './file-operations'
import { getWorkspacePath, FILE_LIMITS } from '@opencode-manager/shared/config/env'
import { getAccessScope, isWithinRoots } from '../auth/access-scope'
import { fileBase } from './file-paths'
import { ALLOWED_MIME_TYPES, type AllowedMimeType } from '@opencode-manager/shared'
import type { ChunkedFileInfo, PatchOperation } from '@opencode-manager/shared'

const WORKSPACE_BASE = getWorkspacePath()

interface FileInfo {
  name: string
  path: string
  isDirectory: boolean
  size: number
  mimeType?: string
  content?: string
  children?: FileInfo[]
  lastModified: Date
  workspaceRoot?: string
}

interface FileUploadResult {
  name: string
  path: string
  size: number
  mimeType: string
}

export async function getRawFileContent(userPath: string): Promise<Buffer> {
  const validatedPath = validatePath(userPath)
  logger.info(`Getting raw file content for path: ${userPath} -> ${validatedPath}`)
  
  try {
    const exists = await fileExists(validatedPath)
    if (!exists) {
      throw new FileNotFoundError(userPath)
    }
    
    const stats = await getFileStats(validatedPath)
    if (stats.isDirectory) {
      throw new ValidationError('Path is a directory')
    }
    
    return await fs.readFile(validatedPath)
  } catch (error) {
    logger.error(`Failed to read raw file content ${validatedPath}:`, error)
    // The error that means what went wrong is the one to keep. This used to
    // replace every failure with a single sentence that said "not found or
    // cannot be read" - which threw away the difference between a file that is
    // not there and a file that cannot be read, and threw away the name of the
    // file with it.
    throw error
  }
}

export async function getFile(userPath: string): Promise<FileInfo> {
  const validatedPath = validatePath(userPath)
  logger.info(`Getting file for path: ${userPath} -> ${validatedPath}`)
  
  try {
    const exists = await fileExists(validatedPath)
    if (!exists) {
      throw new FileNotFoundError(userPath)
    }
    
    const stats = await getFileStats(validatedPath)
    
    if (stats.isDirectory) {
      const entries = await listDirectory(validatedPath)
      const children: FileInfo[] = []
      
      for (const entry of entries) {
        children.push({
          name: entry.name,
          path: path.join(userPath, entry.name),
          isDirectory: entry.isDirectory,
          size: entry.size,
          lastModified: entry.lastModified,
        })
      }
      
      return {
        name: path.basename(validatedPath),
        path: userPath,
        isDirectory: true,
        size: 0,
        children: children.sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) {
            return a.isDirectory ? -1 : 1
          }
          return a.name.localeCompare(b.name)
        }),
        lastModified: stats.lastModified,
        workspaceRoot: fileBase(),
      }
    } else {
      let content = ''
      const mimeType = getMimeType(validatedPath)
      
      if (stats.size < FILE_LIMITS.MAX_SIZE_BYTES) {
        try {
          const mimeType = getMimeType(validatedPath)
          
          if (mimeType.startsWith('image/') || !mimeType.startsWith('text/')) {
            content = await readFileAsBase64(validatedPath)
          } else {
            const fileOutput = await readFileContent(validatedPath)
            content = Buffer.from(fileOutput, 'utf8').toString('base64')
          }
        } catch (error) {
          logger.warn(`Failed to read file content: ${error}`)
        }
      }
      
      return {
        name: path.basename(validatedPath),
        path: userPath,
        isDirectory: false,
        size: stats.size,
        mimeType,
        content,
        lastModified: stats.lastModified,
      }
    }
  } catch (error) {
    logger.error(`Failed to access path ${validatedPath}:`, error)
    // The error that means what went wrong is the one to keep: a file that is
    // not there is not the same failure as a file that cannot be read, and
    // neither of them is the same failure as the file's contents refusing to
    // be read.
    throw error
  }
}

export async function uploadFile(userPath: string, file: File, relativePath?: string): Promise<FileUploadResult> {
  if (file.size > FILE_LIMITS.MAX_UPLOAD_SIZE_BYTES) {
    throw new ValidationError('File too large')
  }
  
  const mimeType = (file.type || getMimeType(file.name)) as AllowedMimeType
  if (!ALLOWED_MIME_TYPES.includes(mimeType) && !mimeType.startsWith('text/')) {
    throw new ValidationError('File type not allowed')
  }
  
  const validatedBasePath = validatePath(userPath)
  const targetRelativePath = relativePath || file.name || path.basename(userPath)
  const fullPath = path.join(validatedBasePath, targetRelativePath)
  
  const finalValidatedPath = validatePath(path.join(userPath, targetRelativePath))
  if (finalValidatedPath !== fullPath) {
    throw new ValidationError('Invalid relative path')
  }
  
  const parentDir = path.dirname(fullPath)
  await mkdirSafe(parentDir)
  
  const buffer = await file.arrayBuffer()
  
  await writeFileContent(fullPath, Buffer.from(buffer))
  
  return {
    name: path.basename(targetRelativePath),
    path: path.join(userPath, targetRelativePath),
    size: file.size,
    mimeType,
  }
}

export async function createFileOrFolder(userPath: string, body: { type: 'file' | 'folder', content?: string }): Promise<FileInfo> {
  const validatedPath = validatePath(userPath)
  
  if (body.type === 'folder') {
  await mkdirSafe(validatedPath)
  return {
    name: path.basename(validatedPath),
    path: userPath,
    isDirectory: true,
    size: 0,
    lastModified: new Date(),
  }
} else {
  const content = body.content || ''
  
  if (content) {
    await writeFileContent(validatedPath, content)
  } else {
    await fs.writeFile(validatedPath, '')
  }
  
  return {
    name: path.basename(validatedPath),
    path: userPath,
    isDirectory: false,
    size: content.length,
    lastModified: new Date(),
  }
}
}

async function copyRecursive(source: string, destination: string): Promise<void> {
  const stats = await fs.stat(source)
  if (stats.isDirectory()) {
    await mkdirSafe(destination)
    const entries = await fs.readdir(source)
    for (const entry of entries) {
      await copyRecursive(path.join(source, entry), path.join(destination, entry))
    }
    return
  }
  await mkdirSafe(path.dirname(destination))
  await fs.copyFile(source, destination)
}

export async function copyFileOrFolder(userPath: string, body: { newPath: string }): Promise<FileInfo> {
  const sourceValidated = validatePath(userPath)
  const targetValidated = validatePath(body.newPath)

  if (await fs.stat(targetValidated).then(() => true, () => false)) {
    throw new ValidationError('A file or folder already exists at the destination')
  }
  if (targetValidated === sourceValidated || targetValidated.startsWith(`${sourceValidated}/`)) {
    throw new ValidationError('Cannot copy a folder into itself')
  }

  await copyRecursive(sourceValidated, targetValidated)
  const stats = await getFileStats(targetValidated)

  return {
    name: path.basename(targetValidated),
    path: body.newPath,
    isDirectory: stats.isDirectory,
    size: stats.size,
    lastModified: stats.lastModified,
  }
}

export async function deleteFileOrFolder(userPath: string): Promise<void> {
  const validatedPath = validatePath(userPath)
  
  await deletePath(validatedPath)
}

export async function renameOrMoveFile(userPath: string, body: { newPath: string }): Promise<FileInfo> {
  const oldValidatedPath = validatePath(userPath)
  const newValidatedPath = validatePath(body.newPath)
  
  await mkdirSafe(path.dirname(newValidatedPath))
  
  await fs.rename(oldValidatedPath, newValidatedPath)
  
  const stats = await getFileStats(newValidatedPath)
  
  return {
    name: path.basename(newValidatedPath),
    path: body.newPath,
    isDirectory: stats.isDirectory,
    size: stats.size,
    lastModified: stats.lastModified,
  }
}

function validatePath(userPath: string): string {
  const trimmed = userPath.trim()
  const normalized = path.normalize(trimmed || '.')
  const resolved = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(fileBase(), normalized)

  const scope = getAccessScope()
  if (scope) {
    if (!isWithinRoots(resolved, scope.roots)) {
      throw new ForbiddenError('Path is outside the allowed workspace')
    }
    return resolved
  }

  const basePath = path.resolve(WORKSPACE_BASE)
  if (resolved !== basePath && !resolved.startsWith(`${basePath}${path.sep}`)) {
    throw new ForbiddenError('Path traversal detected')
  }
  
  return resolved
}

function getMimeType(filePath: string): AllowedMimeType {
  const ext = path.extname(filePath).toLowerCase()
  
  const mimeTypes: Record<string, AllowedMimeType> = {
    '.txt': 'text/plain',
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.ts': 'text/typescript',
    '.jsx': 'text/javascript',
    '.tsx': 'text/typescript',
    '.json': 'application/json',
    '.jsonc': 'application/json',
    '.xml': 'application/xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.zip': 'application/zip',
    '.md': 'text/markdown',
    '.mdx': 'text/markdown',
  }
  
  return mimeTypes[ext] || 'text/plain'
}

async function readFileLinesAndCount(
  filePath: string,
  startLine: number,
  endLine: number
): Promise<{ lines: string[]; totalLines: number }> {
  return new Promise((resolve, reject) => {
    const lines: string[] = []
    let currentLine = 0
    const stream = createReadStream(filePath, { encoding: 'utf8' })
    const rl = createInterface({ input: stream, crlfDelay: Infinity })

    rl.on('line', (line) => {
      if (currentLine >= startLine && currentLine < endLine) {
        lines.push(line)
      }
      currentLine++
    })
    rl.on('close', () => resolve({ lines, totalLines: currentLine }))
    rl.on('error', reject)
  })
}

export async function getFileRange(userPath: string, startLine: number, endLine: number): Promise<ChunkedFileInfo> {
  const validatedPath = validatePath(userPath)
  logger.info(`Getting file range for path: ${userPath} lines ${startLine}-${endLine}`)
  
  const exists = await fileExists(validatedPath)
  if (!exists) {
    throw new FileNotFoundError(userPath)
  }
  
  const stats = await getFileStats(validatedPath)
  if (stats.isDirectory) {
    throw new ValidationError('Path is a directory')
  }
  
  const { lines, totalLines } = await readFileLinesAndCount(validatedPath, startLine, endLine)
  const clampedEnd = Math.min(endLine, totalLines)
  const mimeType = getMimeType(validatedPath)
  
  return {
    name: path.basename(validatedPath),
    path: userPath,
    isDirectory: false as const,
    size: stats.size,
    mimeType,
    lines,
    totalLines,
    startLine,
    endLine: clampedEnd,
    hasMore: clampedEnd < totalLines,
    lastModified: stats.lastModified,
  }
}

export async function applyFilePatches(userPath: string, patches: PatchOperation[]): Promise<{ success: boolean; totalLines: number }> {
  const validatedPath = validatePath(userPath)
  logger.info(`Applying ${patches.length} patches to: ${userPath}`)
  
  const exists = await fileExists(validatedPath)
  if (!exists) {
    throw new FileNotFoundError(userPath)
  }
  
  const content = await fs.readFile(validatedPath, 'utf8')
  const lines = content.split('\n')
  
  const sortedPatches = [...patches].sort((a, b) => b.startLine - a.startLine)
  
  for (const patch of sortedPatches) {
    const { type, startLine, endLine, content: patchContent } = patch
    
    switch (type) {
      case 'replace': {
        const end = endLine ?? startLine + 1
        const newLines = patchContent?.split('\n') ?? []
        lines.splice(startLine, end - startLine, ...newLines)
        break
      }
      case 'insert': {
        const newLines = patchContent?.split('\n') ?? []
        lines.splice(startLine, 0, ...newLines)
        break
      }
      case 'delete': {
        const end = endLine ?? startLine + 1
        lines.splice(startLine, end - startLine)
        break
      }
    }
  }
  
  await fs.writeFile(validatedPath, lines.join('\n'), 'utf8')
  
  return { success: true, totalLines: lines.length }
}
