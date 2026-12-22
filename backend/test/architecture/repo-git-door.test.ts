import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'

const SRC = path.join(repoRoot, 'backend/src')
const LAYER = path.join(SRC, 'routes', 'bff', 'repo-git.ts')
const LAYER_INDEX = path.join(SRC, 'routes', 'bff', 'index.ts')
const PROJECT = path.join(SRC, 'routes', 'bff', 'project.ts')
const MANAGER = path.join(SRC, 'routes', 'repos.ts')
const OLD = path.join(SRC, 'routes', 'repo-git.ts')
const ERRORS = path.join(SRC, 'utils', 'errors.ts')
const GIT_ERRORS = path.join(SRC, 'utils', 'git-errors.ts')
const SHAPE = path.join(repoRoot, 'shared/src/api/bff.ts')

/**
 * The git family.
 *
 * A project's git state used to be sixteen doors in the manager's own shape: a
 * bare object for a status, a bare string for a patch, and git's own three-field
 * refusal `{"error": ..., "detail": ..., "code": ...}` for everything that went
 * wrong - so the browser knew a second way of hearing "no" on the same screens
 * where every other family already answered in the layer's.
 *
 * So the family moved behind the layer, and these gates hold the shape it moved
 * into: one door, the layer's envelope, git's own reason carried in the
 * details, and one sentence for a commit that is not there.
 */
const DOOR = '/repos'

/**
 * The doors that moved.
 *
 * Sixteen of them, spelled out rather than matched by a prefix: `/api/repos` is
 * still the beginning of the paths the manager kept - the work surfaces, the
 * schedules, `git-credential` - and a prefix would not tell the two apart.
 */
const MOVED_DOORS = [
  "app.get('/:id/git/status'",
  "app.post('/git-status-batch'",
  "app.get('/:id/git/diff'",
  "app.get('/:id/git/diff-full'",
  "app.post('/:id/git/fetch'",
  "app.post('/:id/git/pull'",
  "app.post('/:id/git/commit'",
  "app.post('/:id/git/push'",
  "app.post('/:id/git/stage'",
  "app.post('/:id/git/unstage'",
  "app.post('/:id/git/discard'",
  "app.get('/:id/git/commit/:hash'",
  "app.get('/:id/git/commit/:hash/diff'",
  "app.get('/:id/git/log'",
  "app.post('/:id/git/reset'",
  "app.get('/:id/git/branches'",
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
    // The tests are left out: a test that names a door is talking about it,
    // not walking through it.
    if (/\.(test|spec)\.tsx?$/.test(entry.name)) continue
    found.push(full)
  }
  return found.sort()
}

/**
 * The source without its comments.
 *
 * A gate that reads a file reads the words, and the words include the sentences
 * that remember why something is the way it is. Those sentences are worth
 * keeping - but a gate that turns red because a comment quoted the old way of
 * doing something is a gate that teaches people to stop writing down why.
 */
function codeOf(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^[ \t]*\/\/.*$/gm, ' ')
}

describe('「项目的 git」这一族', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(LAYER), '这一层的那扇门不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(GIT_ERRORS), 'git 那些理由的家不见了，这条门禁正在空跑').toBe(true)
    expect(sourceFiles(SRC).length, '一个源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(50)
  })

  it('这一族只有一扇门', () => {
    // The manager used to answer for git itself, in its own shape, and the
    // browser asked it directly. Now the layer answers, and the manager's own
    // doors for it are gone - the file with them in it too.
    expect(
      fs.existsSync(OLD),
      [
        'manager 那一族 git 的门还在：backend/src/routes/repo-git.ts',
        '这一族只有一扇门，在这一层。',
      ].join('\n'),
    ).toBe(false)

    const manager = codeOf(fs.readFileSync(MANAGER, 'utf8'))
    expect(
      manager,
      'manager 还挂起了 git 这一族的门——这一族只有一扇门，在这一层。',
    ).not.toContain('createRepoGitRoutes')

    const layer = fs.readFileSync(LAYER, 'utf8')
    for (const door of MOVED_DOORS) {
      expect(layer, `这一层少了这一族的门：${door}`).toContain(door)
    }

    // And the layer is mounted into the layer, so git answers behind the same
    // gate and in the same envelope as every other family.
    expect(
      fs.readFileSync(LAYER_INDEX, 'utf8'),
      '这一层没有挂起这一族的门，那它就不存在。',
    ).toContain(`app.route('${DOOR}', createBffRepoGitRoutes`)
  })

  it('这一层用这一层的信封说话', () => {
    // Every answer the layer gives is either the versioned envelope or bytes.
    // A JSON answer that is not in the envelope is the old dialect wearing the
    // new door - and git's old dialect was its own three fields.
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

  it('git 自己的理由走 details，句子还是 git 的那句', () => {
    // The layer's vocabulary of codes is a coarse one: "conflict" alone cannot
    // tell a rejected push from a locked index, and a client that cannot tell
    // them apart shows the same words for both. So the reason travels in the
    // details - and the sentence a person reads is git's own summary, not a
    // sentence this layer wrote: one fact, one sentence.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const shape = fs.readFileSync(SHAPE, 'utf8')

    expect(layer, '这一层没有把 git 的理由带出去。').toContain('BffGitFailureDetailsSchema')
    expect(layer, '这一层没有用 git 自己的那句话。').toContain('info.summary')
    expect(layer, '这一层没有把 git 的理由放进 details。').toMatch(/reason:\s*info\.code/)
    expect(
      shape,
      '理由的形状不见了——它得是 git 那十四个理由里的一个。',
    ).toMatch(/BffGitFailureDetailsSchema = z\.object\(\{\s*reason: GitErrorCodeSchema/)

    // The reasons themselves are one set, in one place, and the server that
    // recognises them is typed with it - so a reason the server can send is a
    // reason the client has heard of.
    const gitErrors = fs.readFileSync(GIT_ERRORS, 'utf8')
    expect(gitErrors, 'git 那些理由没有自己的类型。').toContain('GitErrorCode')
  })

  it('「读不到」不许说成「不在表里」', () => {
    // A project that is missing from the batch answer is a project the answer
    // says nothing about, and there are two reasons for that: the caller may not
    // have it, which is not this answer's to give away, and git could not read
    // it, which is. A client handed only the map reads the second as "nothing
    // changed here".
    const shape = fs.readFileSync(SHAPE, 'utf8')
    const layer = fs.readFileSync(LAYER, 'utf8')

    expect(shape, '批量答案里没有「读不到」这一项。').toMatch(/unreadable: z\.array\(z\.number\(\)\.int\(\)\)/)
    expect(layer, '这一层没有把读不到的项目放进那一项。').toContain('unreadable.push')
  })

  it('「提交不在了」这句话只说一次', () => {
    // It used to be "Commit not found", which did not say which commit - and
    // the client, which had to turn a 404 into words, answered "Repository or
    // file not found" for it: a sentence about two other things.
    const errors = fs.readFileSync(ERRORS, 'utf8')
    const SENTENCE = 'No commit is known under'

    expect(errors, '「提交不在了」这句话不见了。').toContain(SENTENCE)
    expect(
      errors,
      '「提交不在了」没有自己的类型，也没有说它是什么状态码——它得是一个 404。',
    ).toMatch(/class CommitNotFoundError extends NotFoundError \{/)

    const homes: string[] = []
    for (const file of sourceFiles(SRC)) {
      if (!codeOf(fs.readFileSync(file, 'utf8')).includes(SENTENCE)) continue
      homes.push(path.relative(repoRoot, file))
    }

    expect(
      homes,
      [
        `「提交不在了」这句话住在 ${homes.length} 个地方：${homes.join(', ')}`,
        '它应该只住在那个说这句话的错误里。',
      ].join('\n'),
    ).toEqual([path.relative(repoRoot, ERRORS)])

    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      const code = codeOf(fs.readFileSync(file, 'utf8'))
      if (code.includes("'Commit not found'") || code.includes('"Commit not found"')) {
        offenders.push(path.relative(repoRoot, file))
      }
    }

    expect(
      offenders,
      [
        `这些地方还在用旧的说法：${offenders.join(', ')}`,
        '一个事实一句话。',
      ].join('\n'),
    ).toEqual([])

    // And a door that asked for a commit says it about a commit. Git's reason
    // for a revision that is not there is the branch's - "unknown revision" is
    // what git says for either - so a door that asked for a commit has to say
    // which thing it was, or it answers "Branch not found. Check the branch
    // name" about a commit.
    const layer = fs.readFileSync(LAYER, 'utf8')
    expect(layer, '提交门没有把 git 的「不在」翻译成提交那句话。').toContain('function commitMissing(')
    expect(
      layer,
      '提交门没有认出 git 说的是「这个版本不在」。',
    ).toMatch(/parseGitError\(error\)\.code === 'BRANCH_NOT_FOUND'/)
    expect(
      layer,
      'reset 那扇门没有把它要去的提交交给同一句话——打错哈希会被当成 git 自己坏了。',
    ).toMatch(/afterGitChange\(\s*c,\s*named\.id,\s*\(\) => git\.resetToCommit[\s\S]{0,200}?parsed\.data\.commitHash,\s*\)/)
  })

  it('「编号不是编号」这句话只住在一处', () => {
    // Two families ask which project the client named, and the sentence that
    // answers "that is not a number" is one fact: written down twice, it is a
    // fact that gets said two ways the first time somebody rewords one of them.
    const SENTENCE = 'The project id must be a number'
    const homes: string[] = []

    for (const file of sourceFiles(SRC)) {
      if (!codeOf(fs.readFileSync(file, 'utf8')).includes(SENTENCE)) continue
      homes.push(path.relative(repoRoot, file))
    }

    expect(
      homes,
      [
        `「编号不是编号」这句话住在 ${homes.length} 个地方：${homes.join(', ')}`,
        '它应该只住在两个家族共用的那一个地方。',
      ].join('\n'),
    ).toEqual([path.relative(repoRoot, PROJECT)])

    // And both families ask it there, rather than each reading the number for
    // itself: a door that parsed the id on its own would answer the wrong
    // thing the moment the other one changed its mind about what a number is.
    const project = fs.readFileSync(PROJECT, 'utf8')
    expect(project, '共用的那个地方没有读这个编号。').toMatch(/\/\^\\d\+\$\//)
    expect(
      fs.readFileSync(LAYER, 'utf8'),
      'git 这一族没有问共用的那个地方。',
    ).toContain("import { projectIdOf, projectOf } from './project'")
    expect(
      fs.readFileSync(path.join(SRC, 'routes', 'bff', 'repos.ts'), 'utf8'),
      '项目那一族没有问共用的那个地方。',
    ).toContain("import { projectIdOf, projectOf } from './project'")
  })

  it('批量门自己收窄，而且认不出是谁就拒绝', () => {
    // This door is not under a project's number, so the shape the manager's
    // access guard watches does not cover it. It narrows by hand, and a
    // request it cannot place on a person is refused rather than answered with
    // everything: a batch is precisely the shape that sweeps ids.
    //
    // The words alone would not say that this door is the one doing it - the
    // per-project doors narrow as well, through the one place both families
    // ask. So the shape is what is checked: the ids are filtered by the access
    // check, and this door refuses an unattributable request itself.
    const layer = fs.readFileSync(LAYER, 'utf8')

    expect(
      layer,
      '批量门没有自己收窄——它把问到的编号全都答了。',
    ).toMatch(/repoIds\.filter\(\(id\) => canAccessRepo\(database, id, principal\)\)/)
    expect(
      layer,
      '批量门没有自己拒绝认不出是谁的请求——它不在项目编号下面，护栏管不着它。',
    ).toContain('throw new UnattributedRequestError()')
  })

  it('护栏放行的是 git 这一段，不是名字里带 git 的门', () => {
    // The guard let the doors that left past it, and it must not have let the
    // doors that stayed past it as well: `/:id/git-credential` is still the
    // manager's, and `git` as a whole segment is what tells the two apart.
    //
    // What is checked is the fact, not the way the guard spells it: the
    // manager says which paths left, and a path under `/git/` is one of them.
    const manager = codeOf(fs.readFileSync(MANAGER, 'utf8'))

    expect(
      manager,
      '护栏没有放行搬走的 git 门——它会拿项目那句话替一个已经不在的门作答。',
    ).toContain("'/git/'")
    expect(
      manager,
      '护栏整个不见了——剩下的门就没有东西管着了。',
    ).toContain("app.use('/:id/*', repoAccessGuard)")
  })

  it('这一层不许认识任何一个具体的 agent', () => {
    // The layer is a layer for every backend: a client that has to change when
    // the backend changes has been bound to the backend.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const AGENT_WORD = /(?<![\w-])opencode(?![\w-])/i

    expect(
      AGENT_WORD.test(layer),
      '这一层把某一个 agent 的名字写在了正文里——它得对所有后端说同一套话。',
    ).toBe(false)
  })
})
