import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'
import { MOVED_DOOR_TAILS, MOVED_DOOR_PREFIXES } from '../../src/routes/repos'

const SRC = path.join(repoRoot, 'backend/src')
const LAYER = path.join(SRC, 'routes', 'bff', 'repo-actions.ts')
const LAYER_INDEX = path.join(SRC, 'routes', 'bff', 'index.ts')
const MANAGER = path.join(SRC, 'routes', 'repos.ts')
const SHAPE = path.join(repoRoot, 'shared/src/api/bff.ts')

/**
 * The work surface.
 *
 * What you do to a project besides looking at its git state: open it, give it
 * a credential, make a worktree, pull, switch a branch, make a branch, take
 * the whole thing home as a file, put the permissions back.
 *
 * Those nine doors used to be the manager's own, in the manager's own shape: a
 * bare project for the answers, `{"success": true}` for the two that only say
 * they did it, and a flat `{"error": "..."}` for every refusal - six
 * sentences for six facts, none of which said which fact it was.
 *
 * So they moved behind the layer, and these gates hold the shape they moved
 * into: one door, the layer's envelope, answers that come back under the name
 * of what they are, and a manager that no longer answers for them at all.
 */
const DOOR = '/repos'

/**
 * The doors that moved.
 *
 * Nine of them, spelled out rather than matched by a prefix: the manager
 * still serves `/api/repos` for the schedules and the assistant mode, and a
 * prefix would not tell the two apart.
 */
const MOVED_DOORS = [
  "app.post('/:id/access'",
  "app.patch('/:id/git-credential'",
  "app.post('/:id/workspaces'",
  "app.delete('/:id/workspaces/:workspaceId'",
  "app.post('/:id/pull'",
  "app.post('/:id/branch/switch'",
  "app.post('/:id/branch/create'",
  "app.get('/:id/download'",
  "app.post('/:id/reset-permissions'",
]

/**
 * The source without its comments.
 *
 * A gate that reads a file reads the words, and the words include the
 * sentences that remember why something is the way it is. Those sentences are
 * worth keeping - but a gate that turns red because a comment quoted the old
 * way of doing something is a gate that teaches people to stop writing down
 * why.
 */
function codeOf(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*\/\/.*$/gm, ' ')
}

/**
 * The doors the manager declares.
 *
 * The literals it hangs its own handlers on - the shapes of the paths, not
 * the bodies behind them. A door it mounts as a sub-router is not one of
 * these: the schedules are a family of their own, mounted under a project's
 * number.
 */
function declaredDoors(source: string): string[] {
  const doors: string[] = []
  for (const match of source.matchAll(/app\.(?:get|post|patch|delete)\(\s*'(\/[^']*)'/g)) {
    if (match[1]) doors.push(match[1])
  }
  return doors
}

/**
 * The doors the manager still serves.
 *
 * The literals it declares, and the families it mounts as a sub-router - a
 * mounted family is a door too, and the guard has to be holding it.
 *
 * The manager does not declare a door of its own any more: the work surface
 * moved out from under it, and so did the assistant's workspace. What is left
 * is the schedules, which are mounted rather than declared, so a gate that
 * only counted the literals would be looking at an empty room.
 */
function servedDoors(source: string): string[] {
  const doors = declaredDoors(source)
  for (const match of source.matchAll(/app\.route\(\s*'\/(:id[^']*)'/g)) {
    if (match[1]) doors.push(`/${match[1]}`)
  }
  return doors
}

describe('「项目的活儿面」这一族', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(LAYER), '这一层的那扇门不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(MANAGER), 'manager 那一半不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(SHAPE), '答案的形状不见了，这条门禁正在空跑').toBe(true)
    expect(servedDoors(codeOf(fs.readFileSync(MANAGER, 'utf8'))).length, 'manager 什么都不剩了，这条门禁正在空跑')
      .toBeGreaterThan(0)
  })

  it('这一族只有一扇门', () => {
    // The manager used to answer for the work surface itself, in its own
    // shape, and the browser asked it directly. Now the layer answers, and
    // the manager's own doors for it are gone.
    const manager = codeOf(fs.readFileSync(MANAGER, 'utf8'))
    const stillThere = MOVED_DOORS.filter((door) => manager.includes(door))

    expect(
      stillThere,
      [
        `manager 还挂起了活儿面的门：${stillThere.join(', ')}`,
        '这一族只有一扇门，在这一层。',
      ].join('\n'),
    ).toEqual([])

    const layer = fs.readFileSync(LAYER, 'utf8')
    for (const door of MOVED_DOORS) {
      expect(layer, `这一层少了这一族的门：${door}`).toContain(door)
    }

    // And the layer is mounted into the layer, so the work surface answers
    // behind the same gate and in the same envelope as every other family.
    expect(
      fs.readFileSync(LAYER_INDEX, 'utf8'),
      '这一层没有挂起这一族的门，那它就不存在。',
    ).toContain(`app.route('${DOOR}', createBffRepoActionRoutes`)
  })

  it('这一层用这一层的信封说话', () => {
    // Every answer the layer gives is either the layer's envelope or bytes.
    // A JSON answer that is not in the envelope is the old dialect wearing
    // the new door - and the old dialect was a flat `{"error": "..."}`, which
    // the client has to learn twice.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const bare = layer.split('c.json(').length - 1

    expect(
      bare,
      [
        `这一层有 ${bare} 处自己写信封（c.json）：`,
        '这一层只有两种回答：这一层的信封，或者字节。',
      ].join('\n'),
    ).toBe(0)
  })

  it('答案是有名字的', () => {
    // A client that is handed `{"success": true}` has to learn what success
    // means from somewhere else, and there are three of them here that all
    // say it - so each answer comes back under the name of what it is, and
    // the shape says the same thing, so a client that reads the refusal and a
    // client that reads the shape are reading the same answer.
    const layer = codeOf(fs.readFileSync(LAYER, 'utf8'))
    const shape = fs.readFileSync(SHAPE, 'utf8')

    const ANSWERS: ReadonlyArray<readonly [string, RegExp]> = [
      ['去过一次', /ok\(\s*c,\s*BffRepoAccessedResponseSchema,\s*\{\s*accessed:\s*true\s*\}\s*\)/],
      ['工作区没了', /ok\(\s*c,\s*BffRepoWorkspaceDeletedResponseSchema,\s*\{\s*deleted:\s*true\s*\}\s*\)/],
      ['权限放回去了', /ok\(\s*c,\s*BffRepoPermissionsResetResponseSchema,\s*\{\s*permissionsReset:\s*true\s*\}\s*\)/],
      ['项目', /ok\(\s*c,\s*BffRepoResponseSchema,\s*\{\s*repo:/],
      ['工作区', /ok\(\s*c,\s*BffRepoWorkspaceResponseSchema,\s*\{\s*workspace\s*\}\s*\)/],
    ]

    for (const [what, answer] of ANSWERS) {
      expect(layer, `${what}没有在「它是什么」的名下回来`).toMatch(answer)
    }

    // And the shapes say it too, so the answer is not something only this
    // server knows about.
    expect(shape, '「去过一次」的形状不见了').toMatch(
      /BffRepoAccessedResponseSchema = z\.object\(\{\s*accessed: z\.literal\(true\)/,
    )
    expect(shape, '「工作区没了」的形状不见了').toMatch(
      /BffRepoWorkspaceDeletedResponseSchema = z\.object\(\{\s*deleted: z\.literal\(true\)/,
    )
    expect(shape, '「权限放回去了」的形状不见了').toMatch(
      /BffRepoPermissionsResetResponseSchema = z\.object\(\{\s*permissionsReset: z\.literal\(true\)/,
    )
    expect(shape, '「工作区」的形状不见了').toMatch(
      /BffRepoWorkspaceResponseSchema = z\.object\(\{\s*workspace: BffRepoWorkspaceSchema/,
    )
    expect(shape, '「项目」的形状不见了').toMatch(
      /BffRepoResponseSchema = z\.object\(\{\s*repo: BffRepoSchema/,
    )
  })

  it('搬走的门都被放过了护栏，剩下的门都还在护栏底下', () => {
    // The guard answers for the paths the manager still serves. For the paths
    // that left it must not: "there is no project under that number" is a
    // fact about a project, and a path that is no longer about a project must
    // not be answered with it - the server's own "there is no such door here"
    // is the honest answer for a door that is gone.
    //
    // So the manager says which paths left, by name, and the gate checks the
    // other way round: every door the manager still has must be covered by
    // the guard, or a door added later would have no guard at all.
    expect(MOVED_DOOR_TAILS.length, '搬走的门一个都没被点名，护栏会替它们作答').toBeGreaterThan(0)
    expect(MOVED_DOOR_PREFIXES.length, '搬走的门一个都没被点名，护栏会替它们作答').toBeGreaterThan(0)

    const notLetPast: string[] = []
    for (const door of MOVED_DOORS) {
      const path = door.slice(door.indexOf("'") + 1, door.lastIndexOf("'"))
      const tail = path.slice('/:id'.length)
      const covered =
        MOVED_DOOR_TAILS.includes(tail) ||
        MOVED_DOOR_PREFIXES.some((prefix) => tail.startsWith(prefix))
      if (!covered) notLetPast.push(path)
    }

    expect(
      notLetPast,
      [
        `这些搬走的门没有被点名：${notLetPast.join(', ')}`,
        '护栏会拿项目那句话替一个已经不在的门作答。',
      ].join('\n'),
    ).toEqual([])

    const manager = codeOf(fs.readFileSync(MANAGER, 'utf8'))
    const unguarded: string[] = []
    for (const door of servedDoors(manager)) {
      if (!door.startsWith('/:id')) continue
      const tail = door.slice('/:id'.length)
      const moved =
        MOVED_DOOR_TAILS.includes(tail) ||
        MOVED_DOOR_PREFIXES.some((prefix) => tail.startsWith(prefix))
      if (moved) unguarded.push(door)
    }

    expect(
      unguarded,
      [
        `manager 留下的门里，这些被当成了搬走的：${unguarded.join(', ')}`,
        '护栏不再管着它们了，而它们还在 manager 手里。',
        '留下的门都得在护栏底下。',
      ].join('\n'),
    ).toEqual([])
  })
})
