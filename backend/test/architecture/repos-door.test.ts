import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'

const SRC = path.join(repoRoot, 'backend/src')
const LAYER = path.join(SRC, 'routes', 'bff', 'repos.ts')
const LAYER_INDEX = path.join(SRC, 'routes', 'bff', 'index.ts')
const PROJECT = path.join(SRC, 'routes', 'bff', 'project.ts')
const MANAGER = path.join(SRC, 'routes', 'repos.ts')
const ERRORS = path.join(SRC, 'utils', 'errors.ts')
const SHAPE = path.join(repoRoot, 'shared/src/api/bff.ts')
const SHARED_REPO = path.join(repoRoot, 'shared/src/schemas/repo.ts')

/**
 * The projects family.
 *
 * The projects used to be twenty doors in the manager's own shape: a bare
 * array for the listing, a flat `{"error": "..."}` for everything else, and
 * "there is no project under that number" said six different ways in one
 * server - "Repo not found", "Repository not found", "Repository with id 5
 * not found", "Repo not found: 5" and two more.
 *
 * So the family moved behind the layer, and these gates hold the shape it
 * moved into: one door, the layer's envelope, a listing that is not a bare
 * array, and one sentence for "it is not there".
 */
const DOOR = '/repos'

/**
 * The doors that moved.
 *
 * They are the doors of the project itself - the listing, the read, the
 * create, the rename, the delete, the order, the siblings and the discovery.
 * The git operations and the rest of the project's surface stayed with the
 * manager, and they are a different family.
 */
const MOVED_DOORS = [
  "app.get('/'",
  "app.post('/'",
  "app.put('/order'",
  "app.get('/:id'",
  "app.get('/:id/siblings'",
  "app.patch('/:id'",
  "app.delete('/:id'",
  "app.post('/discover'",
]

function sourceFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...sourceFiles(full))
      continue
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue
    // The tests are left out: a test that names a door is talking about
    // it, not walking through it.
    if (/\.(test|spec)\.tsx?$/.test(entry.name)) continue
    found.push(full)
  }
  return found.sort()
}

/**
 * The source without its comments.
 *
 * A gate that reads a file reads the words, and the words include the
 * sentences that remember why something is the way it is. Those sentences are
 * worth keeping - but a gate that turns red because a comment quoted the old
 * way of doing something is a gate that teaches people to stop writing down
 * why. So the shape of the code is what gets checked, and the comments are
 * left alone.
 */
function codeOf(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^[ \t]*\/\/.*$/gm, ' ')
}

describe('「项目」这一族', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(LAYER), '这一层的那扇门不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(ERRORS), '那句话的家不见了，这条门禁正在空跑').toBe(true)
    expect(sourceFiles(SRC).length, '一个源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(50)
  })

  it('这一族只有一扇门', () => {
    // The manager used to answer for the projects itself, in its own shape,
    // and the browser asked it directly. Now the layer answers, and the
    // manager's own doors for them are gone: one family, one door.
    const manager = codeOf(fs.readFileSync(MANAGER, 'utf8'))
    const stillThere = MOVED_DOORS.filter((door) => manager.includes(door))

    expect(
      stillThere,
      [
        `manager 还挂起了项目这一族的门：${stillThere.join(', ')}`,
        '这一族只有一扇门，在这一层。',
      ].join('\n'),
    ).toEqual([])

    const layer = fs.readFileSync(LAYER, 'utf8')
    for (const door of MOVED_DOORS) {
      expect(layer, `这一层少了这一族的门：${door}`).toContain(door)
    }

    // And the layer is mounted into the layer, so the projects answer behind
    // the same gate and in the same envelope as every other family.
    expect(fs.readFileSync(LAYER_INDEX, 'utf8'), '这一层没有挂起这一族的门，那它就不存在。')
      .toContain(`app.route('${DOOR}', createBffRepoRoutes`)
  })

  it('这一层用这一层的信封说话', () => {
    // Every answer the layer gives is either the versioned envelope or bytes.
    // A JSON answer that is not in the envelope is the old dialect wearing the
    // new door - and the old dialect is the flat `{"error": "..."}`, which the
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

  it('清单不再是一个光秃秃的数组', () => {
    // A listing that is a bare array is a shape the client has to learn
    // twice - once here and once wherever else a list of things comes back.
    // And a list that was refused and a list that was empty looked the same,
    // so the client read the refusal as "there are no projects".
    const layer = fs.readFileSync(LAYER, 'utf8')

    expect(
      layer,
      '清单没有在「它是什么」的名下回来——被拒绝和没有，长得不一样。',
    ).toMatch(/ok\(\s*c,\s*BffRepoListResponseSchema,\s*\{\s*repos:/)

    const shape = fs.readFileSync(SHAPE, 'utf8')
    expect(
      shape,
      '清单的形状不见了，它得是「项目们」而不是一个数组。',
    ).toMatch(/BffRepoListResponseSchema = z\.object\(\{\s*repos: z\.array\(BffRepoSchema\)/)
  })

  it('状态码来自失败的种类，不来自它的措辞', () => {
    // The status comes from the kind of failure, not from the sentence. A
    // sentence that was reworded would otherwise have changed what the
    // server said about it.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const layerCode = codeOf(layer)

    expect(
      layerCode,
      '这一层还在按措辞猜状态码——那件事是服务的事。',
    ).not.toMatch(/\.\s*(message|msg)\s*\.\s*includes\s*\(/)
    expect(
      layerCode,
      '这一层还在读消息里的字来猜状态码——那件事是服务的事。',
    ).not.toMatch(/includes\s*\(\s*['"](already exists|not found|404)/)

    // And the door does not catch failures itself: it hands them to the one
    // place that knows what a kind of failure means, so the status comes from
    // the kind and not from the sentence.
    expect(
      layerCode,
      '这一层自己接住了失败，而不是交给那个知道失败种类的地方。',
    ).toMatch(/handle\(\s*c,\s*async\s*\(\)/)

    // The kinds are typed, in one place, so the door can read them. The
    // class is named here rather than the base class alone: the file and the
    // skill errors extend NotFoundError as well, so a check that only looked
    // for the base class would pass while this one had stopped being a 404.
    const errors = fs.readFileSync(ERRORS, 'utf8')
    expect(errors, '「项目不在了」这件事没有自己的类型。').toContain('class ProjectNotFoundError')
    expect(
      errors,
      '「项目不在了」没有说它是什么状态码——它得是一个 404。',
    ).toMatch(/class ProjectNotFoundError extends NotFoundError \{/)
  })

  it('「项目不在了」这句话只说一次', () => {
    // Six sentences for one fact, in one server, on one screen. The one
    // sentence lives in one place - the error that means it - so a reader who
    // meets two dialects on one page knows at once that something is wrong.
    const SENTENCE = 'No project is known under id'
    const homes: string[] = []

    for (const file of sourceFiles(SRC)) {
      if (!codeOf(fs.readFileSync(file, 'utf8')).includes(SENTENCE)) continue
      homes.push(path.relative(repoRoot, file))
    }

    expect(
      homes,
      [
        `「项目不在了」这句话住在 ${homes.length} 个地方：${homes.join(', ')}`,
        '它应该只住在那个说这句话的错误里。',
      ].join('\n'),
    ).toEqual([path.relative(repoRoot, ERRORS)])

    // And the six old ways of saying it are gone from the code. The one that
    // is left - the one about an address rather than about a project - is a
    // different fact: it says that there is no repository at that address.
    const OLD = [
      "'Repo not found'",
      '"Repo not found"',
      "'Repository not found'",
      '"Repository not found"',
      '`Repo not found:',
      '`Repository with id ',
    ]
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      const code = codeOf(fs.readFileSync(file, 'utf8'))
      for (const sentence of OLD) {
        if (code.includes(sentence)) {
          offenders.push(`${path.relative(repoRoot, file)}  ${sentence}`)
        }
      }
    }

    expect(
      offenders,
      [
        `这些地方还在用旧的说法：${offenders.length} 处`,
        ...offenders,
        '一个事实一句话。说六遍的地方，改一句就会漏掉五句。',
      ].join('\n'),
    ).toEqual([])
  })

  it('两个「不」分开说', () => {
    // "The id you named is not a number" and "there is no project under that
    // number" are two different facts, and one sentence that covered both
    // would answer the wrong half of the question half the time.
    //
    // The first one moved: two families ask which project the client named, so
    // the sentence and the reading of it live in one place they both use.
    const project = fs.readFileSync(PROJECT, 'utf8')
    const errors = fs.readFileSync(ERRORS, 'utf8')

    expect(project, '「编号不是编号」那句话不见了。').toContain('The project id must be a number')
    expect(project, '「编号不是编号」说得太笼统了。').toMatch(
      /fail\(c,\s*400,\s*'bad_request',\s*'The project id must be a number'\)/,
    )

    expect(errors, '「项目不在了」那句话不见了。').toContain('No project is known under id')
    expect(
      errors,
      '「项目不在了」没有说它是什么状态码——它得是一个 404。',
    ).toMatch(/class ProjectNotFoundError extends NotFoundError \{/)
  })

  it('「项目从哪里来」这句话也只说一次', () => {
    // The shape says it as well as the door, and a client that reads the
    // refusal and a client that reads the shape are reading the same thing.
    const shared = fs.readFileSync(SHARED_REPO, 'utf8')
    expect(shared, '「项目从哪里来」那句话不见了。').toContain(
      'Name where the project comes from: a repository address or a local folder',
    )
    expect(shared, '那句话没有被形状说出来。').toContain('message: PROJECT_SOURCE_REQUIRED')
  })

  it('这一层不许认识任何一个具体的 agent', () => {
    // The layer is a layer for every backend: a client that has to change
    // when the backend changes has been bound to the backend. So the door
    // may not name one - and the two facts about a project that only the
    // agent knows are asked for through the manager's own answer.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const AGENT_WORD = /(?<![\w-])opencode(?![\w-])/i

    expect(
      AGENT_WORD.test(layer),
      '这一层把某一个 agent 的名字写在了正文里——它得对所有后端说同一套话。',
    ).toBe(false)
  })
})
