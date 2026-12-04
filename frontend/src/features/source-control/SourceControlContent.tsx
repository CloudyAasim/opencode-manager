import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FetchError } from '@opencode-manager/shared/types/errors'
import { useGitStatus, getApiErrorMessage } from '@/api/git'
import { getRepo } from '@/api/repos'

import { useGit } from '@/hooks/useGit'
import { ChangesTab } from './ChangesTab'
import { CommitsTab } from './CommitsTab'
import { BranchesTab } from './BranchesTab'
import { CommitDetailView } from './CommitDetailView'
import { GitErrorBanner } from './GitErrorBanner'
import { FileDiffView } from '@/features/source-control/FileDiffView'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { GIT_UI_COLORS } from '@/lib/git-status-styles'
import {
  Loader2,
  GitBranch,
  FileCode,
  History,
  Upload,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  ArrowDownFromLine,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { invalidateRepoGitCaches } from '@/lib/queryInvalidation'
import { useRefreshOnOpen } from '@/hooks/useRefreshOnOpen'
import { useI18n } from '@/lib/i18n'

export interface SourceControlContentProps {
  repoId: number
  currentBranch: string
  isMobile: boolean
  active?: boolean
}

type Tab = 'changes' | 'commits' | 'branches'
type View = 'default' | 'commit-detail'

export function SourceControlContent({
  repoId,
  currentBranch,
  isMobile,
  active = true,
}: SourceControlContentProps) {
  const { t } = useI18n()
  const [activeTab, setActiveTab] = useState<Tab>('changes')
  const [selectedFile, setSelectedFile] = useState<{path: string, staged: boolean} | undefined>()
  const [currentView, setCurrentView] = useState<View>('default')
  const [selectedCommit, setSelectedCommit] = useState<string | undefined>()
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | undefined>()
  const [gitError, setGitError] = useState<{ summary: string; detail?: string } | null>(null)
  const queryClient = useQueryClient()
  const { data: status, error: statusError } = useGitStatus(repoId)
  const { data: repo } = useQuery({
    queryKey: ['repo', repoId],
    queryFn: () => getRepo(repoId),
    enabled: active,
  })
  const displayBranch = repo?.currentBranch || repo?.branch || currentBranch

  useRefreshOnOpen(active, () => { invalidateRepoGitCaches(queryClient, repoId) })

  const handleGitError = (error: unknown) => {
    if (error instanceof FetchError) {
      setGitError({ summary: getApiErrorMessage(error), detail: error.detail })
    } else {
      setGitError({ summary: getApiErrorMessage(error) })
    }
  }

  const git = useGit(repoId, handleGitError)

  const handleGitAction = async (action: () => Promise<unknown>) => {
    try {
      setGitError(null)
      await action()
    } catch {
    void 0
    }
  }

  const handleSelectCommit = (hash: string) => {
    setSelectedCommit(hash)
    setCurrentView('commit-detail')
  }

  const handleBackToCommits = () => {
    setSelectedCommit(undefined)
    setSelectedCommitFile(undefined)
    setCurrentView('default')
    setActiveTab('commits')
  }

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: 'changes', label: t('misc.sourceControl.changes'), icon: FileCode },
    { id: 'commits', label: t('misc.sourceControl.commits'), icon: History },
    { id: 'branches', label: t('misc.sourceControl.branches'), icon: GitBranch },
  ]

  const changesCount = status?.files.length || 0
  const stagedCount = status?.files.filter(f => f.staged).length || 0

  const content = (
    <div className="flex flex-col h-full gap-0">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border flex-shrink-0">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className={cn('size-4', GIT_UI_COLORS.current)} />
            <span className={cn('text-sm font-medium', GIT_UI_COLORS.current)}>{displayBranch}</span>
          </div>
          {status && (status.ahead > 0 || status.behind > 0) && (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              {status.ahead > 0 && (
                <span className={`flex items-center gap-0.5 ${GIT_UI_COLORS.ahead}`}>
                  <ArrowUp className="size-3" />{status.ahead}
                </span>
              )}
              {status.behind > 0 && (
                <span className={`flex items-center gap-0.5 ${GIT_UI_COLORS.behind}`}>
                  <ArrowDown className="size-3" />{status.behind}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => handleGitAction(() => git.fetch.mutateAsync())}
            disabled={git.fetch.isPending}
            title={t('misc.sourceControl.fetchFromRemote')}
          >
            {git.fetch.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => handleGitAction(() => git.pull.mutateAsync())}
            disabled={git.pull.isPending}
            title={t('misc.sourceControl.pull')}
          >
            {git.pull.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ArrowDownFromLine className="size-4" />
            )}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => handleGitAction(() => git.push.mutateAsync(undefined))}
            disabled={git.push.isPending}
            title={t('misc.sourceControl.push')}
          >
            {git.push.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Upload className="size-4" />
            )}
          </Button>
        </div>
      </div>

      {/* A status that was refused is not a status with nothing in it. The tab
          below shows no badge when there is no status, so without this line a
          refused status and a clean one look exactly alike - and "there is
          nothing to commit" is not what a refusal says. */}
      {(gitError || statusError) && (
        <GitErrorBanner
          error={gitError ?? {
            summary: getApiErrorMessage(statusError),
            detail: statusError instanceof FetchError ? statusError.detail : undefined,
          }}
          onDismiss={() => {
            setGitError(null)
            void queryClient.invalidateQueries({ queryKey: ['gitStatus', repoId] })
          }}
        />
      )}

      {!((currentView === 'commit-detail' && selectedCommitFile) || (isMobile && selectedFile && activeTab === 'changes')) && (
        <Tabs
          value={activeTab}
          onValueChange={(next) => setActiveTab(next as typeof activeTab)}
          className="flex border-b border-border flex-shrink-0"
        >
          <TabsList variant="bar" className="w-full justify-start">
            {tabs.map((tab) => {
              const Icon = tab.icon
              return (
                <TabsTrigger
                  key={tab.id}
                  value={tab.id}
                  variant="bar"
                  className="flex items-center gap-1.5 px-3 py-2 -mb-px text-muted-foreground data-[state=active]:text-foreground"
                >
                  <Icon className="size-4" />
                  <span>{tab.label}</span>
                  {tab.id === 'changes' && changesCount > 0 && (
                    <span className="text-xs px-1.5 py-0.5 rounded-full bg-accent">
                      {stagedCount > 0 ? `${stagedCount}/${changesCount}` : changesCount}
                    </span>
                  )}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>
      )}

      <div className={cn('flex-1 min-h-0', isMobile ? 'flex flex-col gap-0' : 'flex')}>
        <div className={cn(
          'overflow-hidden min-h-0 h-full flex flex-col',
          isMobile 
            ? 'flex-1' 
            : currentView === 'commit-detail' 
              ? 'flex-1' 
              : selectedFile 
                ? 'w-[35%] border-r border-border' 
                : 'flex-1'
        )}>
          {activeTab === 'changes' && (
            <ChangesTab
              repoId={repoId}
              onFileSelect={(path, staged) => setSelectedFile({ path, staged })}
              onClearFileSelection={() => setSelectedFile(undefined)}
              selectedFile={selectedFile}
              isMobile={isMobile}
              onError={handleGitError}
            />
          )}
          {activeTab === 'commits' && currentView === 'default' && (
            <CommitsTab repoId={repoId} branch={displayBranch} onSelectCommit={handleSelectCommit} />
          )}
          {activeTab === 'branches' && currentView === 'default' && (
            <BranchesTab repoId={repoId} currentBranch={displayBranch} />
          )}

          {currentView === 'commit-detail' && selectedCommit && (
            <div className="flex flex-1 min-h-0 overflow-hidden flex-col">
              <CommitDetailView
                repoId={repoId}
                commitHash={selectedCommit}
                onBack={handleBackToCommits}
                onFileSelect={setSelectedCommitFile}
                selectedFile={selectedCommitFile}
              />
            </div>
          )}
        </div>

        {selectedFile && !isMobile && currentView === 'default' && (
          <div className="flex-1 overflow-hidden flex flex-col">
            <div className="flex-1 overflow-auto">
              <FileDiffView repoId={repoId} filePath={selectedFile.path} includeStaged={selectedFile.staged} onClose={() => setSelectedFile(undefined)} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
  return content
}
