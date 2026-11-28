import { useState, useRef, useId } from 'react'
import { PanelLoading } from '@/components/ui/panel-loading'
import { cn } from '@/lib/utils'
import { useCancellableTimer } from '@/hooks/use-cancellable-timer'
import { Loader2, Edit, Download, RotateCcw, FileText, ChevronDown, AlertTriangle } from 'lucide-react'
import { PanelMessage } from '@/components/ui/panel-message'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { RestartServerDialog } from './RestartServerDialog'
import { OpenCodeConfigEditor } from './OpenCodeConfigEditor'
import { OpenCodeConfigSourcesNotice } from './OpenCodeConfigSourcesNotice'
import { CommandsEditor } from './CommandsEditor'
import { AgentsEditor } from './AgentsEditor'
import { AgentsMdEditor } from './AgentsMdEditor'
import { McpManager } from './McpManager'
import { SkillsEditor } from './SkillsEditor'
import { OpenCodeModelsEditor, type ConfigProvider } from './OpenCodeModelsEditor'
import { scrollSectionIntoView } from '@/lib/settingsScroll'
import { VersionSelectDialog } from './VersionSelectDialog'
import { settingsApi } from '@/api/settings'
import { listDirectoryFiles } from '@/api/directory-files'
import { listSkills } from '@/api/skills'
import { configApi } from '@/api/config'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useServerHealth } from '@/hooks/useServerHealth'
import { useOpenCodeServerActions } from '@/hooks/useOpenCodeServerActions'
import { useOpenCodeConfigFile, OPEN_CODE_CONFIG_QUERY_KEY } from '@/hooks/useOpenCodeConfigFile'
import { showToast } from '@/lib/toast'
import { invalidateConfigCaches, skillsQueryKey } from '@/lib/queryInvalidation'
import { getOpenCodeApiErrorMessage } from '@/lib/opencode-errors'
import { FetchError } from '@/api/fetchWrapper'
import { getPreferredOpenCodeConfigSource, downloadOpenCodeConfigSource } from '@/api/types/settings'
import { useI18n } from '@/lib/i18n'
import type { OpenCodeConfigFile, OpenCodeConfigSaveResponse, OpenCodeImportStatus } from '@/api/types/settings'

interface Command {
  template: string
  description?: string
  agent?: string
  model?: string
  subtask?: boolean
  topP?: number
}

interface Agent {
  prompt?: string
  description?: string
  mode?: 'subagent' | 'primary' | 'all'
  temperature?: number
  topP?: number
  top_p?: number
  model?: string
  tools?: Record<string, boolean>
  permission?: {
    edit?: 'ask' | 'allow' | 'deny'
    bash?: 'ask' | 'allow' | 'deny' | Record<string, 'ask' | 'allow' | 'deny'>
    webfetch?: 'ask' | 'allow' | 'deny'
  }
  disable?: boolean
  [key: string]: unknown
}

type ConfigSectionKey = 'agentsMd' | 'commands' | 'agents' | 'skills' | 'mcp' | 'models' | 'hostImport'

const SECTION_LIST_CLASS = 'divide-y divide-border/60 border-t border-border/60'
const SECTION_HEADER_CLASS = 'flex w-full min-w-0 items-center justify-between gap-3 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2'
const SECTION_CONTENT_CLASS = 'pb-4'
const SECTION_CHEVRON_CLASS = 'h-4 w-4 shrink-0 transition-transform'
const SECTION_TITLE_CLASS = 'text-sm font-medium truncate'
const SECTION_META_CLASS = 'text-xs text-muted-foreground'

const getConfigFileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

export function OpenCodeConfigManager() {
  const { t } = useI18n()
  const sectionIdPrefix = useId()
  const agentsMdContentId = `${sectionIdPrefix}-agents-md`
  const commandsContentId = `${sectionIdPrefix}-commands`
  const agentsContentId = `${sectionIdPrefix}-agents`
  const skillsContentId = `${sectionIdPrefix}-skills`
  const mcpContentId = `${sectionIdPrefix}-mcp`
  const modelsContentId = `${sectionIdPrefix}-models`
  const hostImportContentId = `${sectionIdPrefix}-host-import`

  const queryClient = useQueryClient()
  const { data: health } = useServerHealth()
  const [expandedSections, setExpandedSections] = useState<Record<ConfigSectionKey, boolean>>({
    agentsMd: false,
    commands: false,
    agents: false,
    skills: false,
    mcp: false,
    models: false,
    hostImport: false,
  })
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false)
  const [isVersionDialogOpen, setIsVersionDialogOpen] = useState(false)
  const { schedule } = useCancellableTimer()
  const {
    restartServerMutation,
    confirmOpen: isRestartPromptOpen,
    setConfirmOpen: setIsRestartPromptOpen,
    activeSessionCount,
    requestRestart,
    confirmRestart,
  } = useOpenCodeServerActions()
  
  const agentsMdRef = useRef<HTMLButtonElement>(null)
  const commandsRef = useRef<HTMLButtonElement>(null)
  const agentsRef = useRef<HTMLButtonElement>(null)
  const skillsRef = useRef<HTMLButtonElement>(null)
  const mcpRef = useRef<HTMLButtonElement>(null)
  const modelsRef = useRef<HTMLButtonElement>(null)
  const hostImportRef = useRef<HTMLButtonElement>(null)
  
  const { data: config, isLoading } = useOpenCodeConfigFile()

  /**
   * The skills the manager knows about.
   *
   * The listing used to be read as `[]` when it could not be had, which made
   * a refusal look like an empty shelf - and the count in the header quietly
   * got smaller, so the person walked away believing there were fewer skills
   * than there are. So the refusal is kept: it is carried down to the list,
   * and the count says it does not know.
   */
  const { data: managedSkills, error: managedSkillsError } = useQuery({
    queryKey: skillsQueryKey(undefined, undefined),
    queryFn: () => listSkills(),
    staleTime: 5 * 60 * 1000,
  })

  const { data: importStatus, isLoading: isImportStatusLoading } = useQuery<OpenCodeImportStatus>({
    queryKey: ['opencode-import-status'],
    queryFn: () => settingsApi.getOpenCodeImportStatus(),
    staleTime: 30 * 1000,
  })

  /**
   * The files that live in the opencode configuration directory.
   *
   * The listing used to be read as `[]` when it could not be had, which
   * made a refusal look like an empty directory - and the count in the
   * header quietly got smaller, so the person walked away believing there
   * were fewer commands than there are. So the refusal is kept: it is
   * carried down to the list, and the count says it does not know.
   */
  const { data: directoryCommands, error: directoryCommandsError } = useQuery({
    queryKey: ['directory-files', 'commands'],
    queryFn: () => listDirectoryFiles('commands'),
    staleTime: 30 * 1000,
  })

  const { data: directoryAgents, error: directoryAgentsError } = useQuery({
    queryKey: ['directory-files', 'agents'],
    queryFn: () => listDirectoryFiles('agents'),
    staleTime: 30 * 1000,
  })

  const toggleSection = (section: ConfigSectionKey, ref?: React.RefObject<HTMLButtonElement | null>) => {
    const isExpanding = !expandedSections[section]
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }))
    if (isExpanding) {
      schedule('section', () => scrollSectionIntoView(ref?.current ?? null), 0)
    }
  }

  const syncOpenCodeImportMutation = useMutation({
    mutationFn: async () => settingsApi.syncOpenCodeImport(),
    onSuccess: () => {
      invalidateConfigCaches(queryClient)
      queryClient.invalidateQueries({ queryKey: ['opencode-import-status'] })
    },
  })

  const getApiErrorMessage = getOpenCodeApiErrorMessage

  const getOpenCodeImportErrorMessage = (error: unknown): string => {
    if (error instanceof FetchError && error.code === 'OPENCODE_IMPORT_PROTECTED') {
      return error.detail || error.message
    }

    return getApiErrorMessage(error, t('settingsPanels.configManager.importFailed'))
  }

  const applyOpenCodeConfigSave = (result: OpenCodeConfigSaveResponse) => {
    queryClient.setQueryData<OpenCodeConfigFile>(OPEN_CODE_CONFIG_QUERY_KEY, result)
    if (result.restartRequired) {
      showToast.success(t('settingsPanels.configManager.configurationSaved'))
    } else {
      showToast.success(t('settingsPanels.configManager.configurationUpdated'))
    }
    // A credential is not the browser's to change, and the server keeps its
    // own value. When the client tried anyway, the answer names the places
    // where the edit did not happen - otherwise the person walks away
    // believing they changed a key that never changed.
    const overridden = result.overriddenCredentials ?? []
    if (overridden.length > 0) {
      showToast.warning(
        t('settingsPanels.configManager.credentialsOverridden', { paths: overridden.join(', ') }),
      )
    }
    invalidateConfigCaches(queryClient, { skipOpenCodeConfig: true })
  }

  const updateConfigContent = async (newContent: Record<string, unknown>) => {
    const expectedRevision = queryClient.getQueryData<OpenCodeConfigFile>(
      OPEN_CODE_CONFIG_QUERY_KEY,
    )?.revision
    const result = await configApi.updateConfiguration({
      content: newContent,
      expectedRevision,
    })
    applyOpenCodeConfigSave(result)
  }

  const updateConfigContentSafely = (newContent: Record<string, unknown>) => {
    void updateConfigContent(newContent).catch((error) => {
      showToast.error(getApiErrorMessage(error, t('settingsPanels.configManager.updateConfigFailed')))
    })
  }

  const downloadConfig = (config: OpenCodeConfigFile) => {
    const preferredSource = getPreferredOpenCodeConfigSource(config)
    if (preferredSource) {
      downloadOpenCodeConfigSource(preferredSource)
    }
  }

  if (isLoading) {
    return (
      <PanelLoading />
    )
  }

  const canImportFromHost = Boolean(importStatus?.configSourcePath || importStatus?.stateSourcePath)
  const workspaceConfigPathsToRemove = importStatus?.workspaceConfigPathsToRemove ?? []
  const hostConfigSourcePaths = importStatus?.configSourcePaths ?? []

  return (
    <div className="min-w-0 space-y-4">
       {health?.opencodeRestartPending && (
         <div className="flex flex-col gap-2 rounded-md border border-warning bg-warning p-3 sm:flex-row sm:items-center sm:justify-between">
           <div className="flex items-center gap-2">
             <AlertTriangle className="size-4 shrink-0 text-warning" />
             <p className="text-sm">
               {t('settingsPanels.configManager.restartPending')}
             </p>
           </div>
           <Button
             size="sm"
             onClick={requestRestart}
             disabled={restartServerMutation.isPending}

           >
             {restartServerMutation.isPending ? (
               <Loader2 className="size-3 mr-1 animate-spin" />
             ) : (
               <RotateCcw className="size-3 mr-1" />
             )}
             {t('settingsPanels.configManager.restartNow')}
           </Button>
         </div>
       )}

      <VersionSelectDialog
        open={isVersionDialogOpen}
        onOpenChange={setIsVersionDialogOpen}
      />

      {!config ? (
        <PanelMessage
  icon={<FileText />}
  title={t('settingsPanels.configManager.noConfig')}
  detail={t('settingsPanels.configManager.noConfigHint')}
  className="py-8"
/>
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-2">
              <FileText className="mt-0.5 size-4 shrink-0 text-primary" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{getConfigFileName(config.path)}</p>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer select-none">{t('settingsPanels.configManager.fileLocation')}</summary>
                  <p className="mt-1 break-all">{config.path}</p>
                  <p className="mt-1">{t('settingsPanels.configManager.updatedAt', { time: new Date(config.updatedAt).toLocaleString() })}</p>
                </details>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!config.isValid && (
                <Badge variant="destructive">{t('settingsPanels.configManager.invalidConfig')}</Badge>
              )}
              <Button
                variant="ghost"
                size="compact"
                onClick={() => setIsEditDialogOpen(true)}
              >
                <Edit className="size-3.5 mr-1" />
                {t('settingsPanels.configManager.edit')}
              </Button>
              <Button
                variant="ghost"
                size="compact"
                onClick={() => downloadConfig(config)}
              >
                <Download className="size-3.5 mr-1" />
                {t('settingsPanels.configManager.download')}
              </Button>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {t('settingsPanels.configManager.mergedSettings')}
          </p>

          <OpenCodeConfigSourcesNotice config={config} />

          {!config.isValid && config.validationIssues && config.validationIssues.length > 0 && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4">
              <p className="font-medium text-destructive">{t('settingsPanels.configManager.validationIssuesTitle')}</p>
              <p className="mt-1 text-sm text-destructive/90">
                {t('settingsPanels.configManager.validationIssuesBody')}
              </p>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-destructive/90">
                {config.validationIssues.slice(0, 8).map((issue) => (
                  <li key={`${issue.path}-${issue.message}`}>
                    <span className="font-mono text-xs">{issue.path}</span>: {issue.message}
                  </li>
                ))}
              </ul>
              {config.validationIssues.length > 8 && (
                <p className="mt-2 text-xs text-destructive/80">
                  {t('settingsPanels.configManager.validationIssuesMore', { count: config.validationIssues.length })}
                </p>
              )}
            </div>
          )}

          <OpenCodeConfigEditor
            config={config}
            isOpen={isEditDialogOpen}
            onClose={() => setIsEditDialogOpen(false)}
            onUpdate={async ({ content, source, expectedRevision }) => {
              const result = await configApi.updateConfiguration({
                content,
                source,
                expectedRevision,
              })
              applyOpenCodeConfigSave(result)
            }}
          />
        </>
      )}

      <div className={cn('mt-6', SECTION_LIST_CLASS)}>
        <div>
          <button
            ref={agentsMdRef}
            type="button"
            aria-expanded={expandedSections.agentsMd}
            aria-controls={agentsMdContentId}
            className={cn(SECTION_HEADER_CLASS, 'flex-wrap sm:flex-nowrap')}
            onClick={() => toggleSection('agentsMd', agentsMdRef)}
          >
            <div className="flex min-w-0 items-center gap-3">
              <FileText className="size-4 shrink-0 text-primary" />
              <div className="min-w-0 text-left">
                <h4 className="text-sm font-medium">{t('settingsPanels.configManager.agentsMdTitle')}</h4>
                <p className={SECTION_META_CLASS}>{t('settingsPanels.configManager.agentsMdMeta')}</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="text-xs font-medium text-primary">{t('settingsPanels.configManager.editAgentsMd')}</span>
              <ChevronDown className={cn(SECTION_CHEVRON_CLASS, expandedSections.agentsMd && 'rotate-180')} />
            </div>
          </button>
          <div
            id={agentsMdContentId}
            className={cn(SECTION_CONTENT_CLASS, expandedSections.agentsMd ? 'block' : 'hidden')}
          >
            <AgentsMdEditor />
          </div>
        </div>

        {config && (
          <>
            <div>
              <button
                ref={commandsRef}
                type="button"
                aria-expanded={expandedSections.commands}
                aria-controls={commandsContentId}
                className={SECTION_HEADER_CLASS}
                onClick={() => toggleSection('commands', commandsRef)}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <h4 className={SECTION_TITLE_CLASS}>{t('settingsPanels.configManager.commands')}</h4>
                  <span className={SECTION_META_CLASS}>
                    {directoryCommandsError
                      ? t('settingsPanels.configManager.configuredUnknown')
                      : t('settingsPanels.configManager.configured', { count: Object.keys((config.content.command as Record<string, Command> | undefined) ?? {}).length + (directoryCommands?.length ?? 0) })}
                  </span>
                </div>
                <ChevronDown className={cn(SECTION_CHEVRON_CLASS, expandedSections.commands && 'rotate-180')} />
              </button>
              <div
                id={commandsContentId}
                className={cn(SECTION_CONTENT_CLASS, expandedSections.commands ? 'block' : 'hidden')}
              >
                <CommandsEditor
                  commands={(config.content.command as Record<string, Command> | undefined) ?? {}}
                  directoryCommands={directoryCommands ?? []}
                  directoryFilesError={directoryCommandsError}
                  onChange={(commands) => {
                    updateConfigContentSafely({
                      ...config.content,
                      command: commands
                    })
                  }}
                />
              </div>
            </div>

            <div>
              <button
                ref={agentsRef}
                type="button"
                aria-expanded={expandedSections.agents}
                aria-controls={agentsContentId}
                className={SECTION_HEADER_CLASS}
                onClick={() => toggleSection('agents', agentsRef)}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <h4 className={SECTION_TITLE_CLASS}>{t('settingsPanels.configManager.agents')}</h4>
                  <span className={SECTION_META_CLASS}>
                    {directoryAgentsError
                      ? t('settingsPanels.configManager.configuredUnknown')
                      : t('settingsPanels.configManager.configured', { count: Object.keys((config.content.agent as Record<string, Agent> | undefined) ?? {}).length + (directoryAgents?.length ?? 0) })}
                  </span>
                </div>
                <ChevronDown className={cn(SECTION_CHEVRON_CLASS, expandedSections.agents && 'rotate-180')} />
              </button>
              <div
                id={agentsContentId}
                className={cn(SECTION_CONTENT_CLASS, expandedSections.agents ? 'block' : 'hidden')}
              >
                <AgentsEditor
                  agents={(config.content.agent as Record<string, Agent> | undefined) ?? {}}
                  directoryAgents={directoryAgents ?? []}
                  directoryFilesError={directoryAgentsError}
                  onChange={(agents) => {
                    updateConfigContentSafely({
                      ...config.content,
                      agent: agents
                    })
                  }}
                />
              </div>
            </div>

            <div>
              <button
                ref={skillsRef}
                type="button"
                aria-expanded={expandedSections.skills}
                aria-controls={skillsContentId}
                className={SECTION_HEADER_CLASS}
                onClick={() => toggleSection('skills', skillsRef)}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <h4 className={SECTION_TITLE_CLASS}>{t('settingsPanels.configManager.skills')}</h4>
                  <span className={SECTION_META_CLASS}>
                    {managedSkillsError
                      ? t('settingsPanels.configManager.configuredUnknown')
                      : t('settingsPanels.configManager.configured', { count: managedSkills?.length ?? 0 })}
                  </span>
                </div>
                <ChevronDown className={cn(SECTION_CHEVRON_CLASS, expandedSections.skills && 'rotate-180')} />
              </button>
              <div
                id={skillsContentId}
                className={cn(SECTION_CONTENT_CLASS, expandedSections.skills ? 'block' : 'hidden')}
              >
                <SkillsEditor
                  managedSkills={managedSkills}
                  skillsError={managedSkillsError}
                />
              </div>
            </div>

            <div>
              <button
                ref={mcpRef}
                type="button"
                aria-expanded={expandedSections.mcp}
                aria-controls={mcpContentId}
                className={SECTION_HEADER_CLASS}
                onClick={() => toggleSection('mcp', mcpRef)}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <h4 className={SECTION_TITLE_CLASS}>{t('settingsPanels.configManager.mcpServers')}</h4>
                  <span className={SECTION_META_CLASS}>
                    {t('settingsPanels.configManager.configured', { count: Object.keys((config.content.mcp as Record<string, unknown> | undefined) ?? {}).length })}
                  </span>
                </div>
                <ChevronDown className={cn(SECTION_CHEVRON_CLASS, expandedSections.mcp && 'rotate-180')} />
              </button>
              <div
                id={mcpContentId}
                className={cn(SECTION_CONTENT_CLASS, expandedSections.mcp ? 'block' : 'hidden')}
              >
                <McpManager
                  config={config}
                  onUpdate={updateConfigContent}
                />
              </div>
            </div>

            <div>
              <button
                ref={modelsRef}
                type="button"
                aria-expanded={expandedSections.models}
                aria-controls={modelsContentId}
                className={SECTION_HEADER_CLASS}
                onClick={() => toggleSection('models', modelsRef)}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <h4 className={SECTION_TITLE_CLASS}>{t('settingsPanels.configManager.models')}</h4>
                  <span className={SECTION_META_CLASS}>
                    {t('settingsPanels.configManager.configured', {
                      count: (() => {
                        const provider = config.content.provider as Record<string, unknown> | undefined
                        if (!provider) return 0
                        return Object.values(provider).reduce<number>((acc, p) => {
                          const models = (p as { models?: Record<string, unknown> })?.models
                          return acc + (models ? Object.keys(models).length : 0)
                        }, 0)
                      })(),
                    })}
                  </span>
                </div>
                <ChevronDown className={cn(SECTION_CHEVRON_CLASS, expandedSections.models && 'rotate-180')} />
              </button>
              <div
                id={modelsContentId}
                className={cn(SECTION_CONTENT_CLASS, expandedSections.models ? 'block' : 'hidden')}
              >
                <OpenCodeModelsEditor
                  providers={(config.content.provider as Record<string, ConfigProvider> | undefined) ?? {}}
                  onChange={(providers) => {
                    updateConfigContentSafely({
                      ...config.content,
                      provider: providers
                    })
                  }}
                />
              </div>
            </div>
          </>
        )}

        <div>
          <button
            ref={hostImportRef}
            type="button"
            aria-expanded={expandedSections.hostImport}
            aria-controls={hostImportContentId}
            className={SECTION_HEADER_CLASS}
            onClick={() => toggleSection('hostImport', hostImportRef)}
          >
            <div className="flex min-w-0 items-center gap-3">
              <Download className="size-4 shrink-0 text-primary" />
              <h4 className={SECTION_TITLE_CLASS}>{t('settingsPanels.configManager.hostImportTitle')}</h4>
            </div>
            <ChevronDown className={cn(SECTION_CHEVRON_CLASS, expandedSections.hostImport && 'rotate-180')} />
          </button>
          <div
            id={hostImportContentId}
            className={cn(SECTION_CONTENT_CLASS, 'space-y-3 text-sm', expandedSections.hostImport ? 'block' : 'hidden')}
          >
            <p className="text-muted-foreground">
              {t('settingsPanels.configManager.hostImportDescription')}
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={!canImportFromHost || syncOpenCodeImportMutation.isPending || isImportStatusLoading}
              onClick={async () => {
                showToast.loading(t('settingsPanels.configManager.importLoading'), { id: 'opencode-import' })
                try {
                  const result = await syncOpenCodeImportMutation.mutateAsync()
                  const importedParts = [result.configImported && t('settingsPanels.configManager.importPartConfig'), result.stateImported && t('settingsPanels.configManager.importPartState')]
                    .filter(Boolean)
                    .join(t('settingsPanels.configManager.importPartAnd'))
                  const relinkSummary = result.relinkedRepos
                    ? t('settingsPanels.configManager.importRelinkSummary', {
                        relinked: result.relinkedRepos.relinkedCount,
                        existing: result.relinkedRepos.existingCount,
                        nonRepo: result.relinkedRepos.nonRepoPathCount,
                        duplicate: result.relinkedRepos.duplicatePathCount,
                      })
                    : ''
                  showToast.success(t('settingsPanels.configManager.importSuccess', { parts: importedParts || t('settingsPanels.configManager.importPartData'), relink: relinkSummary }), { id: 'opencode-import' })
                } catch (error) {
                  showToast.error(getOpenCodeImportErrorMessage(error), { id: 'opencode-import' })
                }
              }}
            >
              {syncOpenCodeImportMutation.isPending ? (
                <Loader2 className="size-3 sm:size-4 mr-1 animate-spin" />
              ) : (
                <Download className="size-3 sm:size-4 mr-1" />
              )}
              <span className="text-sm">{t('settingsPanels.configManager.importFromHost')}</span>
            </Button>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-border p-3">
                <p className="font-medium">{t('settingsPanels.configManager.configSource')}</p>
                <p className="mt-1 break-all text-muted-foreground">
                  {isImportStatusLoading ? t('settingsPanels.configManager.checking') : importStatus?.configSourcePath || t('settingsPanels.configManager.noConfigFound')}
                </p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="font-medium">{t('settingsPanels.configManager.stateSource')}</p>
                <p className="mt-1 break-all text-muted-foreground">
                  {isImportStatusLoading ? t('settingsPanels.configManager.checking') : importStatus?.stateSourcePath || t('settingsPanels.configManager.noStateFound')}
                </p>
              </div>
            </div>
            {!isImportStatusLoading && workspaceConfigPathsToRemove.length > 0 && (
              <p className="flex items-start gap-2 text-xs text-warning">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {t('settingsPanels.configManager.importingRemoves', { files: workspaceConfigPathsToRemove.map(getConfigFileName).join(', ') })}{' '}
                  {hostConfigSourcePaths.length > 1 && (
                    <>{t('settingsPanels.configManager.hostFilesImported', { files: hostConfigSourcePaths.map(getConfigFileName).join(', ') })}</>
                  )}
                </span>
              </p>
            )}
            <div className="rounded-lg border border-border p-3">
              <p className="font-medium">{t('settingsPanels.configManager.workspaceState')}</p>
              <p className="mt-1 break-all text-muted-foreground">
                {importStatus?.workspaceStatePath || t('settingsPanels.configManager.unavailable')}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                {importStatus?.workspaceStateExists
                  ? t('settingsPanels.configManager.workspaceStateExists')
                  : t('settingsPanels.configManager.workspaceStateAbsent')}
              </p>
            </div>
            {syncOpenCodeImportMutation.error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                <p className="font-medium text-destructive">{t('settingsPanels.configManager.importBlocked')}</p>
                <p className="mt-1 text-sm text-destructive/90">
                  {getOpenCodeImportErrorMessage(syncOpenCodeImportMutation.error)}
                </p>
                <p className="mt-2 text-xs text-destructive/80">
                  {t('settingsPanels.configManager.importBlockedDetail')}
                </p>
              </div>
            )}
            {syncOpenCodeImportMutation.data?.relinkedRepos && (
              <div className="rounded-lg border border-border p-3">
                <p className="font-medium">{t('settingsPanels.configManager.lastRelinkResult')}</p>
                <p className="mt-1 text-muted-foreground">
                  {t('settingsPanels.configManager.relinkResult', {
                    relinked: syncOpenCodeImportMutation.data.relinkedRepos.relinkedCount,
                    existing: syncOpenCodeImportMutation.data.relinkedRepos.existingCount,
                    nonRepo: syncOpenCodeImportMutation.data.relinkedRepos.nonRepoPathCount,
                    duplicate: syncOpenCodeImportMutation.data.relinkedRepos.duplicatePathCount,
                  })}
                </p>
                {syncOpenCodeImportMutation.data.relinkedRepos.errors.length > 0 && (
                  <p className="mt-2 text-xs text-destructive">
                    {t('settingsPanels.configManager.relinkErrors', { count: syncOpenCodeImportMutation.data.relinkedRepos.errors.length })}
                  </p>
                )}
              </div>
            )}
            {!canImportFromHost && !isImportStatusLoading && (
              <p className="text-xs text-muted-foreground">
                {t('settingsPanels.configManager.noHostData')}
              </p>
            )}
          </div>
        </div>
      </div>

      <RestartServerDialog
        open={isRestartPromptOpen}
        onOpenChange={setIsRestartPromptOpen}
        activeSessionCount={activeSessionCount}
        isRestarting={restartServerMutation.isPending}
        onCancel={() => setIsRestartPromptOpen(false)}
        onConfirm={confirmRestart}
      />
    </div>
  )
}
