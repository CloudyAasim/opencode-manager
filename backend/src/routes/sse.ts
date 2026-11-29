import { Hono } from 'hono'
import type { Database } from 'bun:sqlite'
import { stream } from 'hono/streaming'
import { sseAggregator } from '../services/sse-aggregator'
import { SSESubscribeSchema, SSEVisibilitySchema } from '@opencode-manager/shared/schemas'
import { logger } from '../utils/logger'
import { DEFAULTS } from '@opencode-manager/shared/config'
import { createQueuedSSEWriter } from './sse-writer'
import { principalFrom, principalIsAdmin, resolveAccessRoots } from '../auth/ownership'
import { isWithinRoots } from '../auth/access-scope'
import type { Session } from '../auth'

const { HEARTBEAT_INTERVAL_MS } = DEFAULTS.SSE

function scopedDirectories(
  database: Database,
  directories: string[],
  principal: ReturnType<typeof principalFrom>,
) : string[] {
  // A request that cannot be placed on a person gets nothing rather than
  // everything. This is the same "null means no narrowing" default that sat in
  // `/api/logs`, `git-status-batch`, `GET /api/bff/repos` and
  // `POST /api/bff/repos/discover` - and here it is worth more than in any of them,
  // because this is not metadata about a directory but a live stream of
  // everything happening in it: messages, tool calls, permission requests.
  // An admin is the exception that has always applied.
  if (principalIsAdmin(principal)) return directories
  if (!principal) return []
  const roots = resolveAccessRoots(database, principal)
  return directories.filter((directory) => isWithinRoots(directory, roots))
}

export function createSSERoutes(database: Database) {
  const app = new Hono()

  const currentPrincipal = (c: unknown) =>
    principalFrom((c as { get?: (key: string) => Session['user'] | undefined }).get?.('user'))

  app.get('/stream', async (c) => {
    const directoriesParam = c.req.query('directories')
    const requested = directoriesParam ? directoriesParam.split(',').filter(Boolean) : []
    const directories = scopedDirectories(database, requested, currentPrincipal(c))
    const clientId = `client_${Date.now()}_${Math.random().toString(36).slice(2)}`

    c.header('Content-Type', 'text/event-stream')
    c.header('Cache-Control', 'no-cache, no-store, no-transform')
    c.header('Connection', 'keep-alive')
    c.header('X-Accel-Buffering', 'no')

    return stream(c, async (writer) => {
      let cleanup: () => void = () => {}

      const queuedWriter = createQueuedSSEWriter({
        write: (chunk) => writer.write(chunk),
        onError: (error) => {
          logger.error(`SSE write failed for ${clientId}:`, error)
          clearInterval(heartbeatInterval)
          cleanup()
        },
      })

      const heartbeatInterval = setInterval(() => {
        queuedWriter.writeSSE('heartbeat', JSON.stringify({ timestamp: Date.now() }))
      }, HEARTBEAT_INTERVAL_MS)

      cleanup = sseAggregator.addClient(
        clientId,
        (event, data) => {
          queuedWriter.writeSSE(event, data)
        },
        (frame) => {
          queuedWriter.writeFrame(frame)
        },
        directories
      )

      writer.onAbort(() => {
        queuedWriter.close()
        clearInterval(heartbeatInterval)
        cleanup()
      })

      queuedWriter.writeSSE('connected', JSON.stringify({ clientId, directories, ...sseAggregator.getConnectionStatus() }))

      await new Promise(() => {})
    })
  })

  app.post('/subscribe', async (c) => {
    const body = await c.req.json()
    const result = SSESubscribeSchema.safeParse(body)
    if (!result.success) {
      return c.json({ success: false, error: 'Invalid request', details: result.error.issues }, 400)
    }
    const success = sseAggregator.addDirectories(
      result.data.clientId,
      scopedDirectories(database, result.data.directories, currentPrincipal(c)),
    )
    if (!success) {
      return c.json({ success: false, error: 'Client not found' }, 404)
    }
    return c.json({ success: true })
  })

  app.post('/unsubscribe', async (c) => {
    const body = await c.req.json()
    const result = SSESubscribeSchema.safeParse(body)
    if (!result.success) {
      return c.json({ success: false, error: 'Invalid request', details: result.error.issues }, 400)
    }
    const success = sseAggregator.removeDirectories(result.data.clientId, result.data.directories)
    if (!success) {
      return c.json({ success: false, error: 'Client not found' }, 404)
    }
    return c.json({ success: true })
  })

  app.post('/visibility', async (c) => {
    const body = await c.req.json()
    const result = SSEVisibilitySchema.safeParse(body)
    if (!result.success) {
      return c.json({ success: false, error: 'Invalid request', details: result.error.issues }, 400)
    }
    const success = sseAggregator.setClientVisibility(result.data.clientId, result.data.visible, result.data.activeSessionId ?? null)
    if (!success) {
      return c.json({ success: false, error: 'Client not found' }, 404)
    }
    return c.json({ success: true })
  })

  app.get('/status', (c) => {
    return c.json({
      ...sseAggregator.getConnectionStatus(),
      clients: sseAggregator.getClientCount(),
      directories: sseAggregator.getActiveDirectories(),
      activeSessions: sseAggregator.getActiveSessions()
    })
  })

  return app
}
