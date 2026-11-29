import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import { serveStatic } from '@hono/node-server/serve-static'
import { readFile } from 'fs/promises'
import { readFileSync } from 'fs'
import { basename, join } from 'path'
import { initializeDatabase } from './db/schema'
import { createConditionalGetMiddleware } from './middleware/conditional-get'
import { createRepoRoutes } from './routes/repos'
import { createIPCServer, type IPCServer } from './ipc/ipcServer'
import { GitAuthService } from './services/git-auth'
import { createSettingsRoutes } from './routes/settings'
import { createHealthRoutes } from './routes/health'
import { createTTSRoutes, cleanupExpiredCache } from './routes/tts';
import { createSTTRoutes } from './routes/stt'
import { createScheduleRoutes } from './routes/schedules'

async function readAppVersion(): Promise<string> {
  try {
    const packageUrl = new URL('../../package.json', import.meta.url)
    const packageJsonRaw = await readFile(packageUrl, 'utf-8')
    const packageJson = JSON.parse(packageJsonRaw) as { version?: string }
    return packageJson.version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

let appVersion: Promise<string> | null = null

function getAppVersion(): Promise<string> {
  if (!appVersion) appVersion = readAppVersion()
  return appVersion
}
import { createProvidersRoutes } from './routes/providers'
import { createSSERoutes } from './routes/sse'
import { createSSHRoutes } from './routes/ssh'
import { createNotificationRoutes } from './routes/notifications'
import { createMcpOauthProxyRoutes } from './routes/mcp-oauth-proxy'
import { createAuthRoutes, createAuthInfoRoutes } from './routes/auth'
import { createAuth } from './auth'
import { createAuthMiddleware } from './auth/middleware'
import { runWithAccessScope } from './auth/access-scope'
import { migrateUserWorkspaceLayout } from './services/workspace-layout'
import { principalFrom, resolveAccessRoots, resolveBrowseRoot, resolveRepoBase } from './auth/ownership'
import type { Session } from './auth'
import { createSecurityHeadersMiddleware } from './middleware/security-headers'
import { createAdminUserRoutes } from './routes/admin-users'
import { createAuditRoutes } from './routes/admin-audit'
import { UserAdminService } from './services/user-admin'
import { createTerminalRoutes } from './routes/terminal'
import { TerminalManager } from './services/terminal/manager'
import { createPromptTemplateRoutes } from './routes/prompt-templates'
import { createSessionPinRoutes } from './routes/session-pins'
import { createLogRoutes } from './routes/logs'
import { createInternalRoutes } from './routes/internal'
import { sweepStaleUploadSessions } from './services/uploads/mirror-staging'
import { createOpenCodeProxyRoutes } from './routes/opencode-proxy'
import { createAuthenticatedOpenCodeProxyRoutes } from './routes/opencode-auth-proxy'
import { createApiV1Routes } from './routes/api-v1'
import { createBffRoutes, mountBffRepoRoutes } from './routes/bff'
import { createProjectAgentSide } from './services/repo/agent-side'
import { ProviderRegistry } from './providers/registry'
import { OpenCodeProvider } from './providers/opencode/adapter'
import { toVersionedEvent } from './providers/opencode/events'
import { ClaudeCodeProvider } from './providers/cli/claude-code'
import { PiProvider } from './providers/cli/pi'
import { HermesProvider } from './providers/hermes/adapter'
import { sseAggregator } from './services/sse-aggregator'
import { ensureDirectoryExists, writeFileContent, fileExists } from './services/file-operations'
import { SettingsService } from './services/settings'
import { opencodeServerManager } from './services/opencode-single-server'
import { createOpenCodeClient } from './services/opencode/client'
import { NotificationService } from './services/notification'
import { ScheduleRunner, ScheduleService } from './services/schedules'
import { CredentialProvider } from './services/credential-provider'
import { ScheduleWorktreeManager } from './services/schedule-worktree'
import { migrateGlobalSkills, reloadAfterSkillInstall, setSkillReload } from './services/skills'
import { installAssistantWorkspace } from './services/assistant-mode'
import { getOpenCodeImportStatus, syncOpenCodeImport } from './services/opencode-import'
import { readOpenCodeConfigFile } from './services/opencode-config-file'
import { seedOpenCodeConfigFile } from './services/opencode-config-apply'
import { OpenCodeSupervisor } from './services/opencode-supervisor'
import { OpenCodeRestartCoordinator } from './services/opencode-restart-coordinator'
import { setOpenCodeRestartCoordinator, reloadOpenCodeConfig } from './services/opencode-restart'
import { logger } from './utils/logger'
import { 
  getWorkspacePath, 
  getReposPath, 
  getConfigPath,
  getAgentsMdPath,
  getDatabasePath,
  ENV
} from '@opencode-manager/shared/config/env'


const { PORT, HOST } = ENV.SERVER
const DB_PATH = getDatabasePath()

const app = new Hono()

const REFLECT_ANY_ORIGIN_PREFIXES = ['/api/opencode-proxy/', '/api/internal/']

app.use('/*', createSecurityHeadersMiddleware())

/**
 * Built assets carry a content hash and are served immutable, so the gzip of
 * one is the same gzip every time. Compressing them per request meant a 921 KB
 * entry chunk took 19 s raw and 3.3 s compressed, with the compressing redone
 * for an answer that never changed. The build now writes a .gz beside each
 * one; this hands those over directly, and anything without a .gz still falls
 * through to serveStatic (and then to the compressing middleware).
 */
const PRECOMPRESSIBLE_TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const precompressedAssets = new Map<string, Uint8Array<ArrayBuffer>>();

app.use('/assets/*', async (c, next) => {
  const accept = c.req.header('accept-encoding') ?? '';
  if (!accept.includes('gzip')) return next();

  // basename first: a request path is never allowed to walk out of assets/.
  const name = basename(c.req.path);
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
  const contentType = PRECOMPRESSIBLE_TYPES[ext];
  if (!contentType) return next();

  let body: Uint8Array<ArrayBuffer> | undefined = precompressedAssets.get(name);
  if (!body) {
    try {
      // readFileSync hands back a Buffer whose backing store may be shared;
      // Hono wants a plain Uint8Array over a transferable ArrayBuffer.
      const buffer = readFileSync(join(process.cwd(), 'frontend/dist/assets', `${name}.gz`));
      body = new Uint8Array(buffer);
    } catch {
      return next();
    }
    precompressedAssets.set(name, body);
  }

  return c.body(body, 200, {
    'content-type': contentType,
    'content-encoding': 'gzip',
    'cache-control': 'public, max-age=31536000, immutable',
    vary: 'Accept-Encoding',
  });
});

app.use('/*', cors({
  origin: (origin, c) => {
    if (origin && REFLECT_ANY_ORIGIN_PREFIXES.some(prefix => c.req.path.startsWith(prefix))) {
      return origin
    }
    if (!origin) return undefined
    const trustedOrigins = ENV.AUTH.TRUSTED_ORIGINS.split(',').map(o => o.trim())
    if (trustedOrigins.includes(origin)) return origin
    return undefined
  },
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'CF-Access-Client-Id', 'CF-Access-Client-Secret'],
  credentials: true,
}))

const COMPRESS_EXCLUDED_PREFIXES = ['/api/sse/']

app.use('/*', async (c, next) => {
  if (COMPRESS_EXCLUDED_PREFIXES.some((prefix) => c.req.path.startsWith(prefix))) {
    await next()
    return
  }
  await compress()(c, next)
})

/**
 * Registered after the compressing middleware on purpose: this one computes
 * the validator over the *uncompressed* body, and the compressing one then
 * gzips on the way out. The validator is weak, which is what a body that
 * has two encodings needs.
 *
 * The event stream and the terminal stream are left alone - they never
 * end, and reading one to hash it would hang the response.
 */
app.use(
  '/api/*',
  createConditionalGetMiddleware({
    skipPrefixes: ['/api/sse/', '/api/terminal/'],
  }),
)

const db = initializeDatabase(DB_PATH)
const auth = createAuth(db)
const requireAuth = createAuthMiddleware(auth)
const userAdminService = new UserAdminService(db, auth)
const terminalManager = new TerminalManager(db)
const openCodeClient = createOpenCodeClient(
  () => new SettingsService(db).getOpenCodeServerPassword(),
  () => opencodeServerManager.getEffectiveServerHost(),
)

// The versioned API talks to agents through the registry, so the words it
// uses are its own and not any agent's. Which agents are registered is the
// registry's business; the API only asks for "the agent that answers when
// nobody says" and for a list.
const providerRegistry = new ProviderRegistry()
providerRegistry.register(
  new OpenCodeProvider(openCodeClient, {
    isReady: () => opencodeServerManager.isLifecycleInitialized(),
  }),
  { default: true },
)
// The agents that are not servers: a program on this machine, and one API
// server on this machine. They are registered like any other, and they say
// for themselves whether they are there today.
providerRegistry.register(new ClaudeCodeProvider())
providerRegistry.register(new PiProvider())
providerRegistry.register(new HermesProvider())

import { DEFAULT_AGENTS_MD } from './constants'
import { formatPersistenceWarning, readMountInfo, reportPersistence } from './services/persistence-check'
import { logDirectoryReconciliation, reconcileRepoDirectories } from './services/repo/directory-state'
import { runBootDuties } from './services/boot-duties'

let ipcServer: IPCServer | undefined
const gitAuthService = new GitAuthService()
let openCodeSupervisor: OpenCodeSupervisor | undefined
async function ensureOpenCodeConfigFileExists(): Promise<void> {
  const existing = await readOpenCodeConfigFile()
  if (existing) {
    if (!existing.isValid) {
      logger.warn('OpenCode config file has validation issues', existing.validationIssues)
    }
    return
  }

  const status = await getOpenCodeImportStatus()
  if (status.configSourcePath) {
    logger.info(`Found importable OpenCode config at ${status.configSourcePath}, importing...`)
    try {
      const result = await syncOpenCodeImport({ overwriteState: false, status })
      if (result.configImported) {
        logger.info(`Imported OpenCode config from ${status.configSourcePath} to workspace`)
        return
      }
    } catch (error) {
      logger.warn(`Failed to import OpenCode config from ${status.configSourcePath}`, error)
    }
  }

  await seedOpenCodeConfigFile()
  logger.info('Created minimal seed config')
}

async function ensureHomeStateImported(): Promise<void> {
  try {
    const status = await getOpenCodeImportStatus()
    if (status.workspaceStateExists) {
      return
    }

    if (!status.stateSourcePath) {
      return
    }

    const result = await syncOpenCodeImport({ overwriteState: false, importConfig: false, status })
    if (result.stateImported) {
      logger.info(`Imported OpenCode state from ${status.stateSourcePath}`)
    }
  } catch (error) {
    logger.warn('Failed to import OpenCode state, continuing without imported state', error)
  }
}

async function ensureDefaultAgentsMdExists(): Promise<void> {
  const agentsMdPath = getAgentsMdPath()
  const exists = await fileExists(agentsMdPath)
  
  if (!exists) {
    await writeFileContent(agentsMdPath, DEFAULT_AGENTS_MD)
    logger.info(`Created default AGENTS.md at: ${agentsMdPath}`)
  }
}

// The supervisor and the settings it reads are made before the bootstrap
// below rather than inside it: a bootstrap that fails half-way must not
// leave the host without a supervisor, because a host without a supervisor
// answers 503 to every door that talks to an agent.
try {
  const supervisorSettings = new SettingsService(db)
  supervisorSettings.initializeLastKnownGoodConfig()
  openCodeSupervisor = new OpenCodeSupervisor(opencodeServerManager, supervisorSettings)
} catch (error) {
  logger.error('Could not prepare the agent supervisor; the agent will not be started', error)
}

// The agent caches the skills it has read, so a skill that was just written
// is not there until the agent is told to look again. Telling it is the
// manager's work - it owns the agent - and the layer the client talks to only
// says whether a restart is still owed.
setSkillReload((scope, repoId) =>
  reloadAfterSkillInstall(db, openCodeClient, openCodeSupervisor, scope, repoId),
)

try {
  if (ENV.SERVER.NODE_ENV === 'production' && !ENV.AUTH.SECRET) {
    logger.error('AUTH_SECRET is required in production mode')
    logger.error('Generate one with: openssl rand -base64 32')
    logger.error('Set it as environment variable: AUTH_SECRET=your-secret')
    process.exit(1)
  }

  if (ENV.SERVER.NODE_ENV === 'production' && ENV.AUTH.ALLOW_SIGNUP) {
    logger.warn('AUTH_ALLOW_SIGNUP=true: anyone can create an account. This is unsafe for public deployments.')
  }

  await ensureDirectoryExists(getWorkspacePath())
  await ensureDirectoryExists(getReposPath())
  await ensureDirectoryExists(getConfigPath())
  // Before anything writes user data, find out whether a deploy would take it
  // with it. Repositories and chat history both live under WORKSPACE_PATH; only
  // a mounted volume survives an image rebuild on Dokku.
  {
    const persistence = reportPersistence({
      paths: [process.env.DATABASE_PATH ?? '', ENV.WORKSPACE.BASE_PATH],
      mountInfo: readMountInfo(),
      enabled: process.env.NODE_ENV === 'production',
    })
    if (!persistence.skipped && persistence.ephemeral.length > 0) {
      logger.error(formatPersistenceWarning(persistence))
    }
  }

  await migrateUserWorkspaceLayout()
  logger.info('Workspace directories initialized')

  // The same reasoning applied per repository. A row that says "ready" while
  // its directory is gone makes every session in it look alive and empty:
  // messages never load, nothing reports an error, and the only clue is that
  // nothing arrives. Check the disk against the database before serving any of
  // it, and say so loudly when they disagree.
  logDirectoryReconciliation(reconcileRepoDirectories(db))

  await cleanupExpiredCache()
  await sweepStaleUploadSessions()

  await ensureOpenCodeConfigFileExists()
  await ensureHomeStateImported()
  await ensureDefaultAgentsMdExists()

  await migrateGlobalSkills()

  await installAssistantWorkspace({ db })
  logger.info('Assistant workspace installed')

} catch (error) {
  logger.error('Failed to initialize workspace:', error)
}

// The rest of the host's life does not depend on the workspace above being
// perfect. These duties used to sit inside that block, so a failure
// anywhere in the bootstrap - a credential door this runtime could not
// open, a directory that was not writable - skipped all of them at once,
// and the host came up answering 503 to everything.
//
// Each duty is its own thing with its own failure, and each is reported.
await runBootDuties([
  {
    name: 'git credential door',
    run: async () => {
      ipcServer = await createIPCServer(process.env.STORAGE_PATH || undefined)
      logger.info(`Git IPC server running at ${ipcServer.ipcHandlePath}`)
    },
  },
  {
    // Without a door the credential service still starts: git simply has
    // nobody to ask, which is a smaller loss than not coming up at all.
    name: 'git credential service',
    run: async () => {
      await gitAuthService.initialize(ipcServer, db)
    },
  },
  {
    // The first administrator is a consequence of the environment naming
    // one, not of the workspace being ready.
    name: 'administrator account',
    run: async () => {
      await userAdminService.ensureAdminFromEnv()
      if (userAdminService.countUsers() === 0) {
        logger.warn('No user accounts exist. Set ADMIN_EMAIL and ADMIN_PASSWORD and restart to bootstrap the first administrator.')
      }
    },
  },
  {
    name: 'terminal manager',
    run: () => {
      terminalManager.start()
    },
  },
  {
    // The agent is the last thing, because everything before it is a thing
    // the host does for itself. Without the supervisor there is no agent,
    // and every door that talks to one says so.
    name: 'agent supervisor',
    run: async () => {
      if (!openCodeSupervisor) {
        throw new Error('the supervisor was never created')
      }
      opencodeServerManager.setDatabase(db)
      const openCodeStatus = await openCodeSupervisor.start()
      if (openCodeStatus.healthy) {
        logger.info(`OpenCode server running on port ${openCodeStatus.port}`)
      } else {
        logger.warn(`OpenCode server unavailable after startup recovery: ${openCodeStatus.lastError ?? openCodeStatus.state}`)
      }
    },
  },
])

const settingsServiceForSchedules = new SettingsService(db)
const credentialProvider = new CredentialProvider(db)
const scheduleWorktreeManager = new ScheduleWorktreeManager(gitAuthService, settingsServiceForSchedules, credentialProvider, db, openCodeClient)
const scheduleService = new ScheduleService(db, openCodeClient, scheduleWorktreeManager)
const scheduleRunnerInstance = new ScheduleRunner(scheduleService)

const notificationService = new NotificationService(db)

if (ENV.VAPID.PUBLIC_KEY && ENV.VAPID.PRIVATE_KEY) {
  if (!ENV.VAPID.SUBJECT) {
    logger.warn('VAPID_SUBJECT is not set — push notifications require a mailto: subject (e.g. mailto:you@example.com)')
  } else if (!ENV.VAPID.SUBJECT.startsWith('mailto:')) {
    logger.warn(`VAPID_SUBJECT="${ENV.VAPID.SUBJECT}" does not use mailto: format — iOS/Safari push notifications will fail`)
  }

  notificationService.configureVapid({
    publicKey: ENV.VAPID.PUBLIC_KEY,
    privateKey: ENV.VAPID.PRIVATE_KEY,
    subject: ENV.VAPID.SUBJECT || 'mailto:push@localhost',
  })
  sseAggregator.onEvent((directory, event) => {
    notificationService.handleSSEEvent(directory, event).catch((err) => {
      logger.error('Push notification dispatch error:', err)
    })
  })
}

sseAggregator.setPendingActionsFetcher(openCodeClient)
sseAggregator.setPasswordResolver(() => new SettingsService(db).getOpenCodeServerPassword())
// The conversation's events are said in the versioned dialect, by the same
// translator that says a conversation over HTTP. The stream does not know
// what an event means; this is who knows.
sseAggregator.setEventTranslator(toVersionedEvent)
sseAggregator.start()

sseAggregator.setScheduledSessionsResolver(
  () => scheduleService.getActiveRunSessions(),
)

const openCodeRestartCoordinator = new OpenCodeRestartCoordinator(openCodeClient, sseAggregator)
setOpenCodeRestartCoordinator(openCodeRestartCoordinator)

// Deliberately not `void`: `start()` registers every enabled cron job *after*
// awaiting recovery, so a rejection here would both leave the process with no
// schedules at all and - with no `unhandledRejection` handler installed - take
// the server down with it. Recovery failures are already handled per run; this
// only catches what escapes.
scheduleRunnerInstance.start().catch((error) => {
  logger.error('Failed to start the schedule runner:', error)
})

const settingsService = new SettingsService(db)

app.route('/api/auth', createAuthRoutes(auth))
app.route('/api/auth-info', createAuthInfoRoutes(auth, db))
app.route('/api/health', createHealthRoutes(db, openCodeSupervisor))

app.route('/api/mcp-oauth-proxy', createMcpOauthProxyRoutes(openCodeClient, requireAuth, db, providerRegistry))
app.route('/api/internal', createInternalRoutes(db, scheduleService, notificationService, settingsService, openCodeClient))
app.route('/api/opencode-proxy', createOpenCodeProxyRoutes(db, settingsService))

// Mounted here, above the rest of `/api`, because the versioned API brings
// its own gate: the same session rule, but answering in the versioned
// shape. Registered before the protected API below, so that this gate is
// the one that answers - the protected API's gate covers everything under
// `/api`, and whichever is registered first is the one that gets to say
// no.
app.route('/api/v1', createApiV1Routes(providerRegistry, db, {
  name: 'opencode-manager',
  version: getAppVersion,
  auth,
}))

const protectedApi = new Hono<{ Variables: { session: Session['session']; user: Session['user'] } }>()
protectedApi.use('/*', requireAuth)
protectedApi.use('/*', async (c, next) => {
  const principal = principalFrom(c.get('user'))
  const roots = resolveAccessRoots(db, principal)
  const browseRoot = resolveBrowseRoot(principal)
  const repoBase = resolveRepoBase(principal)
  await runWithAccessScope({ roots, browseRoot, repoBase, username: principal?.username ?? null }, () => next())
})

protectedApi.route('/repos', createRepoRoutes(db, gitAuthService, scheduleService, openCodeClient))
protectedApi.route('/admin/users', createAdminUserRoutes(userAdminService, {
  onUserWillBeDeleted: (id) => terminalManager.closeAllForUser(id),
}))
protectedApi.route('/admin/audit', createAuditRoutes(db))
protectedApi.route('/terminal', createTerminalRoutes(terminalManager))
protectedApi.route('/settings', createSettingsRoutes(db, gitAuthService, openCodeClient, openCodeSupervisor))
protectedApi.route('/providers', createProvidersRoutes(openCodeClient, openCodeSupervisor))
protectedApi.route('/tts', createTTSRoutes(db))
protectedApi.route('/stt', createSTTRoutes(db))
protectedApi.route('/sse', createSSERoutes(db))
protectedApi.route('/ssh', createSSHRoutes(gitAuthService))
protectedApi.route('/notifications', createNotificationRoutes(notificationService))
protectedApi.route('/prompt-templates', createPromptTemplateRoutes(db))
protectedApi.route('/session-pins', createSessionPinRoutes(db))
protectedApi.route('/schedules', createScheduleRoutes(scheduleService, db))
protectedApi.route('/logs', createLogRoutes())

app.route('/api', protectedApi)

app.route('/api/opencode', createAuthenticatedOpenCodeProxyRoutes(openCodeClient, requireAuth, db))

// The layer the web client talks to, mounted behind the protected API and
// beside the OpenCode proxy. It is the client's only door: the client asks
// this for the things it wants, and this asks the layers underneath. The
// client never reaches for `/api/v1` itself, because that contract is meant
// to be free to move and a client bound to it would move with it.
const bff = createBffRoutes(providerRegistry, db, {
  auth,
  // A provider that has just been logged in to has a credential the agent is
  // not holding yet, so the agent is told to read its configuration again.
  // That is the manager's own work: the manager is the one keeping it running.
  afterAuthorization: async () => {
    await reloadOpenCodeConfig(openCodeSupervisor)
  },
})

// The projects family is the manager's own - a project is a checkout on this
// server's disk, and the disk is the manager's business. So the door is
// built here, where those facts are, and mounted into the layer rather than
// beside it: it answers in the same envelope and behind the same gate as
// every other family, and it is one family with one door.
mountBffRepoRoutes(
  bff,
  db,
  gitAuthService,
  scheduleService,
  createProjectAgentSide(db, openCodeClient),
)

app.route('/api/bff', bff)

const isProduction = ENV.SERVER.NODE_ENV === 'production'

if (isProduction) {
  const immutableExtensions = new Set([
    '.js', '.mjs', '.css', '.map', '.woff', '.woff2', '.ttf', '.otf',
    '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif', '.ico',
  ])
  let cachedIndexHtml: string | null = null

  app.use('/*', async (c, next) => {
    await next()
    const requestPath = c.req.path
    if (requestPath.startsWith('/assets/')) {
      c.res.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
      return
    }
    if (requestPath === '/sw.js' || requestPath === '/' || requestPath.endsWith('.html')) {
      c.res.headers.set('Cache-Control', 'no-cache, no-store, must-revalidate')
      c.res.headers.set('Pragma', 'no-cache')
      c.res.headers.set('Expires', '0')
      return
    }
    const dot = requestPath.lastIndexOf('.')
    const ext = dot >= 0 ? requestPath.slice(dot).toLowerCase() : ''
    if (immutableExtensions.has(ext)) {
      c.res.headers.set('Cache-Control', 'public, max-age=86400')
    }
  })

  app.use('/*', serveStatic({ root: './frontend/dist' }))

  app.get('*', async (c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.notFound()
    }
    if (cachedIndexHtml === null) {
      const fs = await import('fs/promises')
      const path = await import('path')
      const indexPath = path.join(process.cwd(), 'frontend/dist/index.html')
      cachedIndexHtml = await fs.readFile(indexPath, 'utf-8')
    }
    c.header('Cache-Control', 'no-cache, no-store, must-revalidate')
    return c.html(cachedIndexHtml)
  })
} else {
  app.get('/', async (c) => {
    const version = await getAppVersion()
    return c.json({
      name: 'OpenCode WebUI',
      version,
      status: 'running',
      endpoints: {
        health: '/api/health',
        repos: '/api/bff/repos',
        settings: '/api/settings',
        sessions: '/api/sessions',
        files: '/api/files',
        providers: '/api/providers',
        opencode_proxy: '/api/opencode/*'
      }
    })
  })

  app.get('/api/network-info', async (c) => {
    const os = await import('os')
    const interfaces = os.networkInterfaces()
    const ips = Object.values(interfaces)
      .flat()
      .filter(info => info && !info.internal && info.family === 'IPv4')
      .map(info => info!.address)
    
    const requestHost = c.req.header('host') || `localhost:${PORT}`
    const protocol = c.req.header('x-forwarded-proto') || 'http'
    
    return c.json({
      host: HOST,
      port: PORT,
      requestHost,
      protocol,
      availableIps: ips,
      apiUrls: [
        `${protocol}://localhost:${PORT}`,
        ...ips.map(ip => `${protocol}://${ip}:${PORT}`)
      ]
    })
  })
}

let isShuttingDown = false

const shutdown = async (signal: string) => {
  if (isShuttingDown) return
  isShuttingDown = true

  logger.info(`${signal} received, shutting down gracefully...`)
  try {
    terminalManager.shutdown()
    logger.info('Terminal sessions stopped')
    sseAggregator.shutdown()
    logger.info('SSE Aggregator stopped')
    if (ipcServer) {
      await ipcServer.dispose()
      logger.info('Git IPC server stopped')
    }
    if (openCodeSupervisor) {
      await openCodeSupervisor.stop()
    }
    scheduleRunnerInstance?.stop()
    logger.info('Schedule runner stopped')
    if (!openCodeSupervisor) {
      await opencodeServerManager.stop()
    }
    logger.info('OpenCode server stopped')
  } catch (error) {
    logger.error('Error during shutdown:', error)
  }
  process.exit(0)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

serve({
  fetch: app.fetch,
  port: PORT,
  hostname: HOST,
})

logger.info(`🚀 OpenCode WebUI API running on http://${HOST}:${PORT}`)
