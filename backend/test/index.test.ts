import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'

const serveMock = vi.fn()

vi.mock('@hono/node-server', () => ({
  serve: serveMock,
}))

const supervisorMock = vi.hoisted(() => ({
  start: vi.fn().mockResolvedValue({ healthy: true, port: 5551, state: 'running', resumedSessionIDs: [] }),
  stop: vi.fn().mockResolvedValue(undefined),
  restart: vi.fn().mockResolvedValue({ healthy: true, resumedSessionIDs: [] }),
  getLastStartupError: vi.fn().mockReturnValue(null),
}))

vi.mock('../src/services/opencode-supervisor', () => ({
  OpenCodeSupervisor: vi.fn().mockImplementation(() => supervisorMock),
}))

const scheduleRunnerMock = vi.hoisted(() => ({
  // `start` is `async` in the real class and the entrypoint chains a `.catch`
  // onto it, so a bare `vi.fn()` that returns undefined makes the module throw
  // at import time. Return a resolved promise, as the real thing does.
  start: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
}))

vi.mock('../src/services/schedules', () => ({
  ScheduleService: vi.fn().mockImplementation(() => ({
    getActiveRunSessions: vi.fn().mockResolvedValue([]),
  })),
  ScheduleRunner: vi.fn().mockImplementation(() => scheduleRunnerMock),
}))

const ipcServerMock = vi.hoisted(() => ({
  ipcHandlePath: '/tmp/opencode-test-ipc.sock',
  dispose: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../src/ipc/ipcServer', () => ({
  createIPCServer: vi.fn().mockResolvedValue(ipcServerMock),
}))

vi.mock('../src/services/opencode-import', () => ({
  getOpenCodeImportStatus: vi.fn().mockResolvedValue({
    configSourcePath: null,
    configSourcePaths: [],
    stateSourcePath: null,
    workspaceConfigPath: '/tmp/test-workspace/.config/opencode/opencode.json',
    workspaceConfigPathsToRemove: [],
    workspaceStatePath: '/tmp/test-workspace/.opencode/state/opencode',
    workspaceStateExists: true,
  }),
  syncOpenCodeImport: vi.fn().mockResolvedValue({ configImported: false, stateImported: false }),
}))

vi.mock('../src/services/assistant-mode', () => ({
  installAssistantWorkspace: vi.fn().mockResolvedValue(undefined),
}))

const seedOpenCodeConfigFileMock = vi.hoisted(() => vi.fn().mockResolvedValue({
  path: '',
  rawContent: '',
  content: {},
  isValid: true,
  updatedAt: 0,
  sources: [],
  revision: '',
}))

vi.mock('../src/services/opencode-config-apply', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/opencode-config-apply')>()),
  seedOpenCodeConfigFile: seedOpenCodeConfigFileMock,
}))

vi.mock('../src/services/skills', () => ({
  migrateGlobalSkills: vi.fn().mockResolvedValue(undefined),
  // The manager tells the service how the agent is reloaded after an install.
  // It is wired here, so the entrypoint has both of them; the mock has to
  // carry both, or the entrypoint says it never heard of the first one.
  setSkillReload: vi.fn(),
  reloadAfterSkillInstall: vi.fn().mockResolvedValue(true),
}))

const sseAggregatorMock = vi.hoisted(() => ({
  onEvent: vi.fn(),
  setPendingActionsFetcher: vi.fn(),
  setPasswordResolver: vi.fn(),
  setScheduledSessionsResolver: vi.fn(),
  setEventTranslator: vi.fn(),
  start: vi.fn(),
  shutdown: vi.fn(),
  reconnect: vi.fn(),
}))

vi.mock('../src/services/sse-aggregator', () => ({
  sseAggregator: sseAggregatorMock,
}))

const serverManagerMock = vi.hoisted(() => ({
  getVersion: vi.fn().mockReturnValue('1.2.27'),
  fetchVersion: vi.fn().mockResolvedValue('1.2.27'),
  setDatabase: vi.fn(),
  start: vi.fn().mockResolvedValue({ healthy: true, port: 5551, state: 'running', resumedSessionIDs: [] }),
  stop: vi.fn().mockResolvedValue(undefined),
  getEffectiveServerHost: vi.fn().mockReturnValue('127.0.0.1'),
  getLastStartupError: vi.fn().mockReturnValue(null),
  clearStartupError: vi.fn(),
  markRestartPending: vi.fn(),
  isRestartPending: vi.fn().mockReturnValue(false),
  restart: vi.fn().mockResolvedValue(undefined),
  checkHealth: vi.fn().mockResolvedValue(true),
}))

vi.mock('../src/services/opencode-single-server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/opencode-single-server')>()
  return {
    ...actual,
    opencodeServerManager: serverManagerMock,
  }
})

const restartCoordinatorMock = vi.hoisted(() => ({
  runWithResume: vi.fn(),
  captureResumableSessions: vi.fn().mockReturnValue([]),
}))

vi.mock('../src/services/opencode-restart-coordinator', () => ({
  OpenCodeRestartCoordinator: vi.fn().mockImplementation(() => restartCoordinatorMock),
}))

vi.mock('../src/services/git-auth', () => ({
  GitAuthService: vi.fn().mockImplementation(() => ({
    initialize: vi.fn().mockResolvedValue(undefined),
    getGitEnvironment: vi.fn().mockReturnValue({}),
  })),
}))

vi.mock('../src/services/schedule-worktree', () => ({
  ScheduleWorktreeManager: vi.fn().mockImplementation(() => ({})),
}))

vi.mock('../src/services/credential-provider', () => ({
  CredentialProvider: vi.fn().mockImplementation(() => ({})),
}))

describe('backend entrypoint', () => {
  let tempWorkspace: string
  let previousWorkspace: string | undefined

  beforeEach(async () => {
    vi.resetModules()
    vi.clearAllMocks()
    tempWorkspace = await mkdtemp(join(tmpdir(), 'ocm-entrypoint-'))
    previousWorkspace = process.env.WORKSPACE_PATH
    process.env.WORKSPACE_PATH = tempWorkspace
  })

  afterEach(async () => {
    const { sseAggregator } = await import('../src/services/sse-aggregator')
    sseAggregator.shutdown()
    if (previousWorkspace === undefined) {
      delete process.env.WORKSPACE_PATH
    } else {
      process.env.WORKSPACE_PATH = previousWorkspace
    }
    await rm(tempWorkspace, { recursive: true, force: true })
  })

  it('initializes the workspace, registers every route group, and serves the app', async () => {
    await import('../src/index')

    expect(serveMock).toHaveBeenCalledTimes(1)
    const options = serveMock.mock.calls[0]![0] as { fetch: unknown; port: number; hostname: string }
    expect(typeof options.fetch).toBe('function')
    expect(options.port).toBe(3001)
    expect(options.hostname).toBeDefined()

    expect(serverManagerMock.setDatabase).toHaveBeenCalledTimes(1)
    expect(supervisorMock.start).toHaveBeenCalledTimes(1)
    expect(scheduleRunnerMock.start).toHaveBeenCalledTimes(1)
    expect(sseAggregatorMock.start).toHaveBeenCalledTimes(1)
    expect(ipcServerMock.dispose).not.toHaveBeenCalled()
  })

  it('imports home state without rewriting an existing valid config', async () => {
    const configDir = join(tempWorkspace, '.config', 'opencode')
    await mkdir(configDir, { recursive: true })
    await writeFile(join(configDir, 'opencode.json'), '{"$schema":"https://opencode.ai/config.json"}')

    const { getOpenCodeImportStatus, syncOpenCodeImport } = await import('../src/services/opencode-import')
    vi.mocked(getOpenCodeImportStatus).mockResolvedValueOnce({
      configSourcePath: '/import/opencode.json',
      configSourcePaths: ['/import/opencode.json'],
      stateSourcePath: '/import/state',
      workspaceConfigPath: join(configDir, 'opencode.json'),
      workspaceConfigPathsToRemove: [],
      workspaceStatePath: join(tempWorkspace, '.opencode', 'state', 'opencode'),
      workspaceStateExists: false,
    })
    vi.mocked(syncOpenCodeImport).mockResolvedValueOnce({
      configSourcePath: '/import/opencode.json',
      configSourcePaths: ['/import/opencode.json'],
      stateSourcePath: '/import/state',
      workspaceConfigPath: join(configDir, 'opencode.json'),
      workspaceConfigPathsToRemove: [],
      workspaceStatePath: join(tempWorkspace, '.opencode', 'state', 'opencode'),
      workspaceStateExists: false,
      configImported: false,
      stateImported: true,
    })

    await import('../src/index')

    expect(syncOpenCodeImport).toHaveBeenCalledWith(expect.objectContaining({
      overwriteState: false,
      importConfig: false,
    }))
  })

  it('seeds the default config when no workspace or importable host config exists', async () => {
    await import('../src/index')

    expect(seedOpenCodeConfigFileMock).toHaveBeenCalledTimes(1)
  })

  /**
   * A door that will not open is a smaller loss than a host that never came
   * up. The credential door used to sit inside the workspace bootstrap, where
   * its failure skipped the administrator, the terminal manager and the agent
   * supervisor - and the host answered 503 to everything, saying so in one
   * line of log.
   */
  it('comes up even when the git credential door cannot be opened', async () => {
    const { createIPCServer } = await import('../src/ipc/ipcServer')
    vi.mocked(createIPCServer).mockRejectedValueOnce(
      new Error("ENOENT: no such file or directory, listen '\\\\.\\pipe\\opencode-git-0123456789-sock'"),
    )

    await import('../src/index')

    expect(supervisorMock.start).toHaveBeenCalledTimes(1)
    expect(serverManagerMock.setDatabase).toHaveBeenCalledTimes(1)
    expect(serveMock).toHaveBeenCalledTimes(1)

    const options = serveMock.mock.calls[0]![0] as { fetch: (request: Request) => Promise<Response> }
    const response = await options.fetch(new Request('http://localhost/'))
    expect(response.status).toBe(200)
  })

  /**
   * The workspace is the host's room, not the host's life. A room that
   * cannot be prepared must not keep the host from answering.
   */
  it('comes up even when the workspace bootstrap fails', async () => {
    const { installAssistantWorkspace } = await import('../src/services/assistant-mode')
    vi.mocked(installAssistantWorkspace).mockRejectedValueOnce(new Error('the workspace is read-only'))

    await import('../src/index')

    expect(supervisorMock.start).toHaveBeenCalledTimes(1)
    expect(serveMock).toHaveBeenCalledTimes(1)

    const options = serveMock.mock.calls[0]![0] as { fetch: (request: Request) => Promise<Response> }
    const response = await options.fetch(new Request('http://localhost/'))
    expect(response.status).toBe(200)
  })

  /**
   * Built assets are content-hashed and served immutable, so their gzip is
   * never going to change. Recompressing one per request cost seconds on a
   * 900 KB entry chunk; the build writes a .gz and this hands it over as-is.
   */
  it('serves the precompressed asset instead of compressing it again', async () => {
    const distAssets = join(tempWorkspace, 'frontend/dist/assets')
    await mkdir(distAssets, { recursive: true })
    const original = 'console.log("precompressed");'
    await writeFile(join(distAssets, 'entry-test.js'), original)
    await writeFile(
      join(distAssets, 'entry-test.js.gz'),
      gzipSync(Buffer.from(original)),
    )
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tempWorkspace)

    try {
      await import('../src/index')
      const options = serveMock.mock.calls[0]![0] as { fetch: (req: Request) => Promise<Response> }

      const gzipped = await options.fetch(
        new Request('https://x/assets/entry-test.js', {
          headers: { 'accept-encoding': 'gzip' },
        }),
      )
      expect(gzipped.status).toBe(200)
      expect(gzipped.headers.get('content-encoding')).toBe('gzip')
      expect(gzipped.headers.get('cache-control')).toContain('immutable')
      expect(gunzipSync(Buffer.from(await gzipped.arrayBuffer())).toString()).toBe(original)

      // Without the header the client cannot read a gzip body.
      const plain = await options.fetch(new Request('https://x/assets/entry-test.js'))
      expect(plain.headers.get('content-encoding')).toBeNull()

      // Nothing precompressed: fall through instead of inventing a 404.
      await writeFile(join(distAssets, 'plain-test.js'), 'x')
      const fallback = await options.fetch(
        new Request('https://x/assets/plain-test.js', {
          headers: { 'accept-encoding': 'gzip' },
        }),
      )
      expect(fallback.status).not.toBe(200)
    } finally {
      cwdSpy.mockRestore()
    }
  })

  it('answers the root route with service metadata outside production', async () => {
    await import('../src/index')

    const options = serveMock.mock.calls[0]![0] as { fetch: (request: Request) => Promise<Response> }
    const response = await options.fetch(new Request('http://localhost/'))
    const body = await response.json() as { name: string; status: string; endpoints: Record<string, string> }

    expect(response.status).toBe(200)
    expect(body.name).toBe('OpenCode WebUI')
    expect(body.status).toBe('running')
    expect(body.endpoints.repos).toBe('/api/bff/repos')
  })

  it.each(['opencode.jsonc', 'config.json'])('does not seed opencode.json when %s already exists', async (name) => {
    const configDir = join(tempWorkspace, '.config', 'opencode')
    const rawContent = '{\n  // preserve this source\n  "model": "test/model"\n}\n'
    await mkdir(configDir, { recursive: true })
    await writeFile(join(configDir, name), rawContent)

    await import('../src/index')

    expect(await readFile(join(configDir, name), 'utf8')).toBe(rawContent)
    await expect(readFile(join(configDir, 'opencode.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('ignores unknown API routes through the not-found handler', async () => {
    await import('../src/index')

    const options = serveMock.mock.calls[0]![0] as { fetch: (request: Request) => Promise<Response> }
    const response = await options.fetch(new Request('http://localhost/unknown-route'))

    expect(response.status).toBe(404)
  })
})
