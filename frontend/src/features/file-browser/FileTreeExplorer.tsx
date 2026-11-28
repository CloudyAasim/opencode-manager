import { useCallback, useEffect, useState, memo } from 'react'
import { ChevronDown, ChevronRight, File, Folder, FolderOpen, RefreshCw, AlertCircle } from 'lucide-react'
import { PanelMessage } from '@/components/ui/panel-message'
import { PanelLoading } from '@/components/ui/panel-loading'
import { fetchFileInfo } from '@/api/files'
import type { FileInfo } from '@/types/files'
import { cn } from '@/lib/utils'
import { toDisplayPath } from '@/lib/display-path'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { Row } from '@/components/ui/row'

function sortEntries(a: FileInfo, b: FileInfo) {
  if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
  return a.name.localeCompare(b.name)
}

async function fetchChildren(path: string): Promise<FileInfo[]> {
  const file = await fetchFileInfo(path)
  return (file.children ?? []).slice().sort(sortEntries)
}

interface TreeNodeProps {
  file: FileInfo
  guides: boolean[]
  isLast: boolean
  selectedPath?: string
  onSelectFile: (file: FileInfo) => void
}

function TreeNode({ file, guides, isLast, selectedPath, onSelectFile }: TreeNodeProps) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const [children, setChildren] = useState<FileInfo[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const prefix = `${guides.map((draw) => (draw ? '│  ' : '   ')).join('')}${isLast ? '└─' : '├─'}`

  const toggle = async () => {
    if (!file.isDirectory) {
      onSelectFile(file)
      return
    }
    const next = !expanded
    setExpanded(next)
    if (next && children === null) {
      setLoading(true)
      setError(null)
      try {
        setChildren(await fetchChildren(file.path))
      } catch (err) {
        // The folder refused to open. An empty folder is a different thing,
        // and it is not what the server said - so say what it said instead.
        setError(err instanceof Error ? err.message : t('repo.fileBrowser.errors.loadFilesGeneric'))
      } finally {
        setLoading(false)
      }
    }
  }

  const isSelected = selectedPath === file.path

  return (
    <div>
      <Row
        type="button"
        size="sm"
        selected={isSelected}
        onClick={() => void toggle()}
        className="gap-1 px-1"
        title={toDisplayPath(file.path)}
      >
        <span className="whitespace-pre font-mono text-xs text-muted-foreground select-none">{prefix}</span>
        {file.isDirectory ? (
          <span className="flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground">
            {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </span>
        ) : (
          <span className="h-4 w-4 shrink-0" />
        )}
        {file.isDirectory ? (
          expanded ? <FolderOpen className="size-4 shrink-0 text-primary" /> : <Folder className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <File className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate">{file.name}</span>
      </Row>

      {file.isDirectory && expanded && (
        <div>
          {children?.map((child, index) => (
            <TreeNode
              key={child.path}
              file={child}
              guides={[...guides, !isLast]}
              isLast={index === children.length - 1}
              selectedPath={selectedPath}
              onSelectFile={onSelectFile}
            />
          ))}
          {error && (
            <div
              className="whitespace-pre py-1 font-mono text-xs text-destructive"
              style={{ paddingLeft: `${(guides.length + 1) * 1.5}rem` }}
            >
              {error}
            </div>
          )}
          {loading && (
            <div className="py-1 font-mono text-xs text-muted-foreground" style={{ paddingLeft: `${(guides.length + 1) * 1.5}rem` }}>
              {'│  '.repeat(guides.length + 1)}…
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export interface FileTreeExplorerProps {
  rootPath?: string
  onSelectFile: (file: FileInfo) => void
  selectedPath?: string
  className?: string
}

export const FileTreeExplorer = memo(function FileTreeExplorer({
  rootPath = '',
  onSelectFile,
  selectedPath,
  className,
}: FileTreeExplorerProps) {
  const { t } = useI18n()
  const [children, setChildren] = useState<FileInfo[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setChildren(await fetchChildren(rootPath))
    } catch (err) {
      // The layer's sentence, not the client's own: the client's said
      // "loading failed", which is a different fact and says nothing about
      // which path was refused.
      setError(err instanceof Error ? err.message : t('repo.fileBrowser.errors.loadFilesGeneric'))
    } finally {
      setLoading(false)
    }
  }, [rootPath, t])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-2 py-1.5">
        {/* `rootPath` is the real on-disk directory, so a normal user's project
            root is `/workspace/users/<name>/workspace/repos/<repo>`. Shown raw
            it is long enough to squeeze the refresh button, and it puts the
            account name in the sidebar. The same shortening the file browser
            header already does, so the two spellings agree. Display only -
            every request still carries the real path. */}
        <span className="truncate font-mono text-xs text-muted-foreground">{toDisplayPath(rootPath)}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-2xs"
          onClick={() => void load()}
          className="text-muted-foreground"
          aria-label={t('repo.fileBrowser.refresh')}
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
        </Button>
      </div>

      <div data-testid="file-tree-scroller" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
        {error ? (
          <PanelMessage
            icon={<AlertCircle />}
            tone="error"
            title={t('repo.fileBrowser.loadFailed')}
            detail={error}
            size="sm"
            className="px-3"
          />
        ) : loading && children === null ? (
          <PanelLoading className="py-8" size="sm" />
        ) : children && children.length > 0 ? (
          children.map((child, index) => (
            <TreeNode
              key={child.path}
              file={child}
              guides={[]}
              isLast={index === children.length - 1}
              selectedPath={selectedPath}
              onSelectFile={onSelectFile}
            />
          ))
        ) : (
          <PanelMessage
  size="sm"
  icon={<Folder />}
  title={t('repo.fileBrowser.noFiles')}
  detail={t('repo.fileBrowser.noFilesHint')}
  className="px-3 py-6"
/>
        )}
      </div>
    </div>
  )
})
