import type { Database } from 'bun:sqlite'
import type { Repo } from '../../types/repo'
import type { OpenCodeClient } from '../opencode/client'
import { getSiblingRepos } from './records'
import { purgeSessionsForDirectory, type PurgeSessionsResult } from './session-purge'
import type { Principal } from '../../auth/ownership'
import type { BffRepoWorkspace } from '@opencode-manager/shared/api/bff'

/**
 * What the agent said it could not do.
 *
 * The layer above asks for the work and is told no; this carries the no, and
 * what went with it. The sentence the person reads is the layer's own - the
 * layer is a layer for every backend, so it cannot say "the agent refused" -
 * and this is what goes with it in the details.
 */
export class AgentRefusalError extends Error {
  readonly status: number
  readonly detail: string

  constructor(status: number, detail: string) {
    super(detail || `the agent answered with ${status}`)
    this.name = 'AgentRefusalError'
    this.status = status
    this.detail = detail
  }
}

/**
 * The things about a project that the agent has to be asked.
 *
 * The rest of a project is this server's own - a row and a folder - and the
 * layer above can reach that itself. These are not: the worktrees that sit
 * next to a checkout belong to the agent, and so do the conversations inside
 * one. So the layer asks for them through this, and the manager answers with
 * whichever agent is behind the server.
 *
 * The layer must not know which agent that is - that is the whole point of
 * it - so this is the one name it knows it by.
 */
export interface ProjectAgentSide {
  /**
   * The other checkouts of the same project, and the worktrees next to them.
   */
  siblings(
    repoId: number,
    principal: Principal,
    gitEnv: Record<string, string>,
  ): Promise<Repo[]>
  /**
   * The conversations that live in a checkout, and whether they could be
   * removed.
   *
   * A purge that could not finish is worth nothing as an answer: the
   * conversations nobody read are still there, and they come straight back
   * if the project is added again.
   */
  purgeConversations(fullPath: string): Promise<PurgeSessionsResult>
  /**
   * A worktree made for a project.
   *
   * The worktree is the agent's, so the shape of it is the agent's too - and
   * the manager is the one that translates it into the shape this server
   * answers in.
   */
  createWorkspace(fullPath: string): Promise<BffRepoWorkspace>
  /**
   * A worktree taken away.
   */
  deleteWorkspace(fullPath: string, workspaceId: string): Promise<void>
  /**
   * The permissions a project runs with, put back to what they were.
   */
  resetPermissions(fullPath: string): Promise<void>
}

/**
 * The manager's answer to those questions.
 *
 * The agent is the manager's business: it is the one keeping it running, and
 * the one that knows its own worktrees. The layer above only ever sees the
 * questions.
 */
export function createProjectAgentSide(
  database: Database,
  agent: OpenCodeClient,
): ProjectAgentSide {
  return {
    async siblings(repoId, principal, gitEnv) {
      return await getSiblingRepos(database, repoId, principal, gitEnv, agent)
    },
    async purgeConversations(fullPath) {
      return await purgeSessionsForDirectory(agent, fullPath)
    },
    async createWorkspace(fullPath) {
      const response = await agent.forward({
        method: 'POST',
        path: '/experimental/workspace',
        directory: fullPath,
        headers: { 'Content-Type': 'application/json' },
        // The kind of worktree is asked for, not left to the backend's default:
        // a workspace that is not a worktree is a different thing, and the
        // answer says which one it is.
        body: JSON.stringify({ type: 'worktree', branch: null }),
      })

      if (!response.ok) {
        throw new AgentRefusalError(response.status, await response.text())
      }

      const body = await response.text()
      if (!body) {
        throw new AgentRefusalError(500, 'the agent answered with an empty workspace')
      }

      try {
        const workspace = JSON.parse(body) as BffRepoWorkspace
        return {
          id: String(workspace.id ?? ''),
          type: String(workspace.type ?? ''),
          name: workspace.name ?? null,
          branch: workspace.branch ?? null,
          directory: workspace.directory ?? null,
        }
      } catch {
        throw new AgentRefusalError(500, 'the agent answered with a workspace this server cannot read')
      }
    },
    async deleteWorkspace(fullPath, workspaceId) {
      const response = await agent.forward({
        method: 'DELETE',
        path: `/experimental/workspace/${encodeURIComponent(workspaceId)}`,
        directory: fullPath,
      })

      if (!response.ok) {
        throw new AgentRefusalError(response.status, await response.text())
      }
    },
    async resetPermissions(fullPath) {
      const response = await agent.forward({
        method: 'POST',
        path: '/instance/dispose',
        directory: fullPath,
      })

      if (!response.ok) {
        throw new AgentRefusalError(response.status, await response.text())
      }
    },
  }
}
