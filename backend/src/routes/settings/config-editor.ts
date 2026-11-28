import { Hono } from 'hono'
import { z } from 'zod'
import { writeFileContent, readFileContent, fileExists } from '../../services/file-operations'
import { getAgentsMdPath } from '@opencode-manager/shared/config/env'
import { logger } from '../../utils/logger'
import { restartOpenCode } from '../../services/opencode-restart'
import { DEFAULT_AGENTS_MD } from '../../constants'
import { listManagedSkills } from '../../services/skills'
import type { SettingsRouteContext } from './context'
import * as helpers from './helpers'
import { CreateCustomCommandSchema, UpdateCustomCommandSchema } from '@opencode-manager/shared/schemas'
import { canAccessRepo, resolveAccessRoots } from '../../auth/ownership'
import { isWithinRoots } from '../../auth/access-scope'

export function createConfigEditorRoutes(ctx: SettingsRouteContext) {
  const { db, openCodeClient, openCodeSupervisor, settingsService, currentUserId, currentPrincipal } = ctx
  const app = new Hono()
  app.get('/custom-commands', async (c) => {
    try {
      const userId = currentUserId(c)
      const settings = settingsService.getSettings(userId)
      return c.json(settings.preferences.customCommands)
    } catch (error) {
      logger.error('Failed to get custom commands:', error)
      return c.json({ error: 'Failed to get custom commands' }, 500)
    }
  })

  app.post('/custom-commands', async (c) => {
    try {
      const userId = currentUserId(c)
      const body = await c.req.json()
      const validated = CreateCustomCommandSchema.parse(body)
      
      const settings = settingsService.getSettings(userId)
      const existingCommand = settings.preferences.customCommands.find(cmd => cmd.name === validated.name)
      if (existingCommand) {
        return c.json({ error: 'Command with this name already exists' }, 409)
      }
      
      settingsService.updateSettings({
        customCommands: [...settings.preferences.customCommands, validated]
      }, userId)
      
      return c.json(validated)
    } catch (error) {
      logger.error('Failed to create custom command:', error)
      if (error instanceof z.ZodError) {
        return c.json({ error: 'Invalid command data', details: error.issues }, 400)
      }
      return c.json({ error: 'Failed to create custom command' }, 500)
    }
  })

  app.put('/custom-commands/:name', async (c) => {
    try {
      const userId = currentUserId(c)
      const commandName = decodeURIComponent(c.req.param('name'))
      const body = await c.req.json()
      const validated = UpdateCustomCommandSchema.parse(body)
      
      const settings = settingsService.getSettings(userId)
      const commandIndex = settings.preferences.customCommands.findIndex(cmd => cmd.name === commandName)
      if (commandIndex === -1) {
        return c.json({ error: 'Command not found' }, 404)
      }
      
      const updatedCommands = [...settings.preferences.customCommands]
      updatedCommands[commandIndex] = {
        name: commandName,
        description: validated.description,
        promptTemplate: validated.promptTemplate
      }
      
      settingsService.updateSettings({
        customCommands: updatedCommands
      }, userId)
      
      return c.json(updatedCommands[commandIndex])
    } catch (error) {
      logger.error('Failed to update custom command:', error)
      if (error instanceof z.ZodError) {
        return c.json({ error: 'Invalid command data', details: error.issues }, 400)
      }
      return c.json({ error: 'Failed to update custom command' }, 500)
    }
  })

  app.delete('/custom-commands/:name', async (c) => {
    try {
      const userId = currentUserId(c)
      const commandName = decodeURIComponent(c.req.param('name'))
      
      const settings = settingsService.getSettings(userId)
      const commandExists = settings.preferences.customCommands.some(cmd => cmd.name === commandName)
      if (!commandExists) {
        return c.json({ error: 'Command not found' }, 404)
      }
      
      const updatedCommands = settings.preferences.customCommands.filter(cmd => cmd.name !== commandName)
      settingsService.updateSettings({
        customCommands: updatedCommands
      }, userId)
      
      return c.json({ success: true })
    } catch (error) {
      logger.error('Failed to delete custom command:', error)
      return c.json({ error: 'Failed to delete custom command' }, 500)
    }
  })

  app.get('/agents-md', async (c) => {
    try {
      const agentsMdPath = getAgentsMdPath()
      const exists = await fileExists(agentsMdPath)
      
      if (!exists) {
        return c.json({ content: '' })
      }
      
      const content = await readFileContent(agentsMdPath)
      return c.json({ content })
    } catch (error) {
      logger.error('Failed to get AGENTS.md:', error)
      return c.json({ error: 'Failed to get AGENTS.md' }, 500)
    }
  })

  app.get('/agents-md/default', async (c) => {
    return c.json({ content: DEFAULT_AGENTS_MD })
  })

  app.put('/agents-md', async (c) => {
    try {
      const body = await c.req.json()
      const { content } = z.object({ content: z.string() }).parse(body)
      
      const agentsMdPath = getAgentsMdPath()
      await writeFileContent(agentsMdPath, content)
      logger.info(`Updated AGENTS.md at: ${agentsMdPath}`)
      
      await restartOpenCode(openCodeSupervisor)
      logger.info('Restarted OpenCode server after AGENTS.md update')
      
      return c.json({ success: true })
    } catch (error) {
      logger.error('Failed to update AGENTS.md:', error)
      if (error instanceof z.ZodError) {
        return c.json({ error: 'Invalid request data', details: error.issues }, 400)
      }
      return c.json({ error: 'Failed to update AGENTS.md' }, 500)
    }
  })

  /**
   * Skills for a project directory, or for one repo.
   *
   * Both query parameters used to go straight through. `directory` reaches
   * `openCodeClient.forward({ path: '/skill', directory })`, so any directory
   * on the host produced a listing of that directory's `.opencode` tree -
   * readable by any signed-in user, with no ownership question asked. `repoId`
   * was the same hole one indirection over, because the lookup that used it was
   * not scoped either. Both are checked against the caller's own roots now, and
   * an unattributable request is refused rather than served as somebody.
   */
  app.get('/skills', async (c) => {
    try {
      const principal = currentPrincipal(c)
      if (!principal) {
        return c.json({ error: 'Forbidden' }, 403)
      }

      const repoId = helpers.parseOptionalRepoId(c.req.query('repoId'))
      if (repoId !== undefined && !canAccessRepo(db, repoId, principal)) {
        return c.json({ error: 'Forbidden' }, 403)
      }

      const directory = c.req.query('directory')
      if (directory && !isWithinRoots(directory, resolveAccessRoots(db, principal))) {
        return c.json({ error: 'Forbidden' }, 403)
      }

      const skills = await listManagedSkills(db, openCodeClient, repoId, directory)
      return c.json(skills)
    } catch (error) {
      logger.error('Failed to list skills:', error)
      return c.json({ error: 'Failed to list skills' }, 500)
    }
  })

  return app
}
