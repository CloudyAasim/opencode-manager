import { forwardRef, useImperativeHandle, useRef, useCallback } from 'react'
import { FileTree } from './FileTree'
import { FilePreview } from './FilePreview'
import { MobileFilePreviewModal } from './MobileFilePreviewModal'
import { FileOperations } from './FileOperations'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { PanelLoading } from '@/components/ui/panel-loading'
import { PanelMessage } from '@/components/ui/panel-message'
import { RefreshCw, Upload, FolderOpen, FileText, AlertCircle } from 'lucide-react'
import { useMobile } from '@/hooks/useMobile'
import { useFileBrowserController, type FileBrowserController } from './useFileBrowserController'
import { STORAGE_KEYS } from '@/lib/storage-keys'
import { ResizableSplit } from '@/components/ui/resizable-split'
import { useI18n } from '@/lib/i18n'

export interface FileBrowserHandle {
  goBack: () => void
  canGoBack: () => boolean
  getCurrentPath: () => string
}

export interface FileBrowserProps {
  basePath?: string
  onFileSelect?: (file: import('@/types/files').FileInfo) => void
  onDirectoryLoad?: (info: { workspaceRoot?: string; currentPath: string }) => void
  onPreviewStateChange?: (open: boolean) => void
  embedded?: boolean
  initialSelectedFile?: string
  allowNavigateAboveBase?: boolean
}

export interface FileBrowserViewProps extends FileBrowserProps {
  controller?: FileBrowserController
  showPath?: boolean
  showHeader?: boolean
}

export const FileBrowserView = forwardRef<FileBrowserHandle, FileBrowserViewProps>(function FileBrowserView(
  props,
  ref,
) {
  const ownedController = useFileBrowserController({
    basePath: props.basePath,
    onFileSelect: props.onFileSelect,
    onDirectoryLoad: props.onDirectoryLoad,
    onPreviewStateChange: props.onPreviewStateChange,
    initialSelectedFile: props.initialSelectedFile,
    allowNavigateAboveBase: props.allowNavigateAboveBase,
  })
  const controller = props.controller ?? ownedController

  useImperativeHandle(
    ref,
    () => ({
      goBack: controller.navigateUp,
      canGoBack: controller.canNavigateUp,
      getCurrentPath: () => controller.currentPath,
    }),
    [controller.navigateUp, controller.canNavigateUp, controller.currentPath],
  )

  const { t } = useI18n()
  const isMobile = useMobile()
  const showPath = props.showPath ?? true
  const listRef = useRef<HTMLDivElement>(null)
  const dropZoneRef = controller.dropZoneRef
  const setDropZone = useCallback((node: HTMLDivElement | null) => {
    dropZoneRef.current = node
  }, [dropZoneRef])
  const setList = useCallback((node: HTMLDivElement | null) => {
    listRef.current = node
  }, [])
  const showHeader = props.showHeader ?? true

  const children = controller.files?.isDirectory ? (controller.files.children ?? []) : []
  const visibleFiles = controller.searchQuery
    ? children.filter((entry) => entry.name.toLowerCase().includes(controller.searchQuery.toLowerCase()))
    : children

  return (
    <>
      {showHeader && (
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <FolderOpen className="size-5" />
              {showPath ? controller.currentPath || '/' : 'Files'}
            </CardTitle>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void controller.loadFiles(controller.currentPath)}
            >
              <RefreshCw className="size-4" />
            </Button>
          </div>
        </CardHeader>
      )}

      <CardContent className="flex-1 flex overflow-hidden min-h-0 p-0 relative">
        <ResizableSplit
          storageKey={STORAGE_KEYS.fileSplitPct}
          primaryLabel={t('repo.fileBrowser.listPane')}
          secondaryLabel={t('repo.fileBrowser.previewPane')}
          primaryClassName="flex flex-col min-h-0"
          primary={
            <>
        <div
          ref={setDropZone}
          {...controller.dragHandlers}
          className={`flex-1 flex flex-col min-h-0 outline-none ${isMobile ? '' : 'border-r'}`}
        >
          {controller.isDragging && (
            <div className="absolute inset-0 z-50 bg-primary/10 border-2 border-dashed border-primary rounded-lg flex items-center justify-center pointer-events-none">
              <div className="text-center">
                <Upload className="size-12 mx-auto mb-2 text-primary" />
                <p className="text-lg font-semibold text-primary">{t('repo.fileBrowser.dropHere')}</p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 p-3 border-b flex-shrink-0">
            <Input
              placeholder={t('repo.fileBrowser.search')}
              value={controller.searchQuery}
              onChange={(e) => controller.setSearchQuery(e.target.value)}
              className="flex-1"
            />
            <FileOperations
              onUpload={(files) => void controller.upload(files)}
              onCreate={(name, type) => void controller.create(name, type)}
            />
          </div>

          {controller.uploadProgress && (
            <div className="px-3 py-2 border-b text-xs bg-muted/30 flex items-center justify-between">
              <span>
                {t('repo.fileBrowser.uploading', {
                  current: controller.uploadProgress.current,
                  total: controller.uploadProgress.total,
                })}
              </span>
              <Button variant="ghost" size="2xs" className="px-2" onClick={controller.cancelUpload}>
                {t('repo.fileBrowser.cancel')}
              </Button>
            </div>
          )}

          {/* What the layer said, where the listing would have been.

              The refusal used to live in the header - and the files page has
              no header, so the page said the directory was empty while the
              server had refused. It used to be the client's own sentence too
              ("Bad Request"), which says nothing about which path was
              refused. Now it is the layer's sentence, said in the place where
              the claim it contradicts used to be made. */}
          {controller.error && (
            <PanelMessage
              icon={<AlertCircle />}
              tone="error"
              title={t('repo.fileBrowser.loadFailed')}
              detail={controller.error}
              size="sm"
              className="px-3 py-2"
            />
          )}

          <div ref={setList} data-testid="file-list-scroller" className="flex-1 min-h-0 overflow-y-auto">
            {controller.loading && !controller.files ? (
              <PanelLoading className="h-64" size="md" />
            ) : controller.files ? (
              <FileTree
                files={visibleFiles}
                onFileSelect={(f) => void controller.selectFile(f)}
                selectedFile={controller.selectedFile}
                onDelete={controller.remove}
                onRename={controller.rename}
                onCopy={controller.copy}
                currentPath={controller.currentPath}
                basePath={props.basePath ?? ''}
                onNavigateUp={controller.navigateUp}
                canNavigateUp={controller.canNavigateUp()}
                scrollRef={listRef}
                expandedPaths={controller.expandedPaths}
                onToggleDirectory={controller.toggleDirectory}
                onLoadChildren={controller.loadChildren}
              />
            ) : null}
          </div>
        </div>

            </>
          }
          secondary={
        !isMobile && (
          <div data-testid="file-preview-surface" className="hidden sm:flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {controller.selectedFile && !controller.selectedFile.isDirectory ? (
              <FilePreview
                key={controller.selectedFile.path}
                file={controller.selectedFile}
              />
            ) : (
              <PanelMessage
                icon={<FileText />}
                title={t('repo.fileBrowser.selectFileToPreview')}
                detail={t('repo.fileBrowser.selectFileToPreviewHint')}
                size="sm"
                className="flex-1"
              />
            )}
          </div>
        )
          }
        />
      </CardContent>

      <div data-testid="file-preview-modal-host" hidden={!controller.isPreviewModalOpen}>
        <MobileFilePreviewModal
          isOpen={controller.isPreviewModalOpen}
          onClose={controller.closePreview}
          file={controller.selectedFile}
        />
      </div>
    </>
  )
})

export const FileBrowser = forwardRef<FileBrowserHandle, FileBrowserProps>(function FileBrowser(props, ref) {
  return <FileBrowserView ref={ref} {...props} />
})
