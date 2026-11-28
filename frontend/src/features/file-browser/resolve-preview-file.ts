import { fetchFileInfo } from '@/api/files'
import type { FileInfo } from '@/types/files'

export async function resolvePreviewFile(file: FileInfo): Promise<FileInfo> {
  if (file.isDirectory || file.mimeType !== undefined) return file
  try {
    return await fetchFileInfo(file.path)
  } catch {
    return file
  }
}
