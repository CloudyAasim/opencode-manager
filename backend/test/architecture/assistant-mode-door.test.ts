import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'
import { MOVED_DOOR_TAILS, isMovedDoorTail } from '../../src/routes/repos'

const SRC = path.join(repoRoot, 'backend/src')
const LAYER = path.join(SRC, 'routes', 'bff', 'assistant-mode.ts')
const LAYER_INDEX = path.join(SRC, 'routes', 'bff', 'index.ts')
const MANAGER = path.join(SRC, 'routes', 'repos.ts')
const SHAPE = path.join(repoRoot, 'shared/src/api/bff.ts')

/**
 * The assistant's own workspace.
 *
 * Four doors, and all four of them are about one directory: the one the
 * assistant works in, which belongs to the person asking and is named after
 * them.
 *
 * They used to be the manager's own, under a project's number - and the number
 * was decoration. The browser always asked with the assistant's own number,
 * and the one door that reads the directory never looked at the number at
 * all: it answered about the assistant whichever project it was asked with.
 * So the question and the answer were two different things, and a door that
 * answers something other than what it was asked is a door that cannot be
 * reasoned about.
 *
 * These gates hold the shape they moved into: one door in this layer, the
 * layer's envelope, answers that come back under the name of what they are,
 * no project number left in the question, and a manager that no longer
 * answers for them at all.
 */
const DOOR = '/assistant-mode'

/**
 * The doors that left the manager, spelled out.
 *
 * The manager no longer answers for them, and the layer answers for them
 * instead - so the two lists have to agree, or the browser is asking a door
 * that is not there.
 */
const MOVED_DOORS = [
  "app.get('/:id/assistant-mode'",
  "app.get('/:id/assistant-mode/contents'",
  "app.post('/:id/assistant-mode'",
  "app.post('/:id/assistant-mode/reset'",
]

/**
 * The four doors of the layer, in the layer's own shapes.
 *
 * The paths are relative to the layer, so they carry no project number: the
 * question is the workspace itself, and a question with a project number in
 * it is a question about somebody's project.
 */
const LAYER_DOORS: ReadonlyArray<readonly [string, string]> = [
  ['get', '/'],
  ['get', '/contents'],
  ['post', '/'],
  ['post', '/reset'],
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
 * The doors a file declares.
 *
 * The literals it hangs its own handlers on - the shapes of the paths, not the
 * bodies behind them - and the families it mounts as a sub-router, which are
 * doors too: the manager mounts the schedules that way.
 */
function declaredDoors(source: string): Array<readonly [string, string]> {
  const doors: Array<readonly [string, string]> = []
  for (const match of source.matchAll(/app\.(get|post|patch|delete)\(\s*'(\/[^']*)'/g)) {
    doors.push([match[1] as string, match[2] as string])
  }
  for (const match of source.matchAll(/app\.route\(\s*'(\/[^']*)'/g)) {
    doors.push(['route', match[1] as string])
  }
  return doors
}

describe('「助手的工作区」这一族', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(LAYER), '这一层的那扇门不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(MANAGER), 'manager 那一半不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(LAYER_INDEX), '层的索引不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(SHAPE), '答案的形状不见了，这条门禁正在空跑').toBe(true)

    // And the scan has to find something, and the detector has to recognise a
    // door when one is handed to it. A gate that matches nothing is worse
    // than no gate.
    expect(
      declaredDoors(codeOf(fs.readFileSync(LAYER, 'utf8'))).length,
      '这一层一扇门都没读到，这条门禁正在空跑',
    ).toBeGreaterThan(0)
    expect(
      declaredDoors("app.get('/:id/assistant-mode')"),
      '检测器认不出内联的门样本',
    ).toEqual([['get', '/:id/assistant-mode']])
  })

  it('这一族只有一扇门', () => {
    // The manager used to answer for the assistant's workspace itself, under
    // a project's number. Now the layer answers, and the manager's own doors
    // for it are gone - and the question no longer names a project at all.
    const manager = codeOf(fs.readFileSync(MANAGER, 'utf8'))
    const stillThere = MOVED_DOORS.filter((door) => manager.includes(door))

    expect(
      stillThere,
      [
        `manager 还挂起了助手工作区的门：${stillThere.join(', ')}`,
        '这一族只有一扇门，在这一层。',
      ].join('\n'),
    ).toEqual([])

    const managerDoors = declaredDoors(manager)
    expect(
      managerDoors.filter(([, path]) => path.includes('assistant-mode')),
      'manager 还声明着助手工作区的门。',
    ).toEqual([])

    // The layer has all four of them, in the layer's own shapes.
    const layer = codeOf(fs.readFileSync(LAYER, 'utf8'))
    const layerDoors = declaredDoors(layer)
    for (const [method, path] of LAYER_DOORS) {
      expect(
        layerDoors,
        `这一层少了这一族的门：${method.toUpperCase()} ${path}`,
      ).toContainEqual([method, path])
    }

    // And none of them names a project: the number was decoration, and a
    // question with a project's number in it is a question about somebody's
    // project.
    expect(
      layerDoors.filter(([, path]) => path.includes(':id')),
      '这一层的门里还带着项目号。',
    ).toEqual([])

    // And the layer is mounted into the layer, so the assistant's workspace
    // answers behind the same gate and in the same envelope as every other
    // family.
    expect(
      fs.readFileSync(LAYER_INDEX, 'utf8'),
      '这一层没有挂起这一族的门，那它就不存在。',
    ).toContain(`app.route('${DOOR}', createBffAssistantModeRoutes`)
  })

  it('这一层用这一层的信封说话', () => {
    // Every answer the layer gives is either the layer's envelope or bytes. A
    // JSON answer that is not in the envelope is the old dialect wearing the
    // new door - and the old dialect was a flat `{"error": "..."}`, which the
    // client has to learn twice.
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
    // A client that is handed a bare status has to learn what a status means
    // from somewhere else, and there are two answers here that would both be
    // bare - so each answer comes back under the name of what it is, and the
    // shape says the same thing, so a client that reads the refusal and a
    // client that reads the shape are reading the same answer.
    const layer = codeOf(fs.readFileSync(LAYER, 'utf8'))
    const shape = fs.readFileSync(SHAPE, 'utf8')

    const ANSWERS: ReadonlyArray<readonly [string, RegExp]> = [
      ['状态', /ok\(\s*c,\s*BffAssistantModeStatusResponseSchema,\s*\{\s*status\s*\}\s*\)/],
      ['目录里有什么', /ok\(\s*c,\s*BffAssistantWorkspaceContentsResponseSchema,\s*\{\s*contents\s*\}\s*\)/],
    ]

    for (const [what, answer] of ANSWERS) {
      expect(layer, `${what}没有在「它是什么」的名下回来`).toMatch(answer)
    }

    // And the shapes say it too, so the answer is not something only this
    // server knows about.
    expect(shape, '「状态」的形状不见了').toMatch(
      /BffAssistantModeStatusResponseSchema = z\.object\(\{\s*status: AssistantModeStatusSchema/,
    )
    expect(shape, '「目录里有什么」的形状不见了').toMatch(
      /BffAssistantWorkspaceContentsResponseSchema = z\.object\(\{\s*contents: AssistantWorkspaceContentsSchema/,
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

    for (const tail of ['/assistant-mode', '/assistant-mode/contents', '/assistant-mode/reset']) {
      expect(
        MOVED_DOOR_TAILS,
        `搬走的门没有被点名：${tail}（护栏会拿项目那句话替一个已经不在的门作答）`,
      ).toContain(tail)
    }

    const manager = codeOf(fs.readFileSync(MANAGER, 'utf8'))
    const managerDoors = declaredDoors(manager)
    expect(managerDoors.length, 'manager 一扇门都没读到，这条门禁正在空跑').toBeGreaterThan(0)

    const unguarded: string[] = []
    for (const [, path] of managerDoors) {
      if (!path.startsWith('/:id')) continue
      const tail = path.slice('/:id'.length)
      if (isMovedDoorTail(tail)) unguarded.push(path)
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
