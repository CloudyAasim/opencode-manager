import type { Database } from 'bun:sqlite'
import type { Repo } from '../../types/repo'
import type { OpenCodeClient } from '../opencode/client'
import { getSiblingRepos } from './records'
import { purgeSessionsForDirectory, type PurgeSessionsResult } from './session-purge'
import type { Principal } from '../../auth/ownership'

/**
 * The two things about a project that the agent has to be asked.
 *
 * The rest of a project is this server's own - a row and a folder - and the
 * layer above can reach that itself. These two are not: the worktrees that
 * sit next to a checkout belong to the agent, and so do the conversations
 * inside one. So the layer asks for them through this, and the manager
 * answers with whichever agent is behind the server.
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
}

/**
 * The manager's answer to those two questions.
 *
 * The agent is the manager's business: it is the one keeping it running, and
 * the one that knows its own worktrees. The layer above only ever sees the
 * two questions.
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
  }
}
