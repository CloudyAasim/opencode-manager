import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * The door the browser used to ask for a project's git state: `/api/repos/:id/git/...`.
 *
 * Those were sixteen doors in the manager's own shape: a bare object for a
 * status, a bare string for a patch, and git's own three-field refusal for
 * everything that went wrong - so the client had to learn a second way of
 * hearing "no", and it turned that refusal into sentences of its own.
 *
 * The doors that moved are named one by one rather than matched by a prefix:
 * `/api/repos` is still the beginning of the paths the manager kept, and
 * `git-credential` has the same three letters in it without being a git door.
 */

const NEW_DOOR = '/api/bff/repos'

const SRC_DIR = path.resolve(__dirname, '..', '..')

function browserSources(): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) {
        found.push(full)
      }
    }
  }
  walk(SRC_DIR)
  return found.sort()
}

function sourceOf(...parts: string[]): string {
  return fs.readFileSync(path.join(SRC_DIR, ...parts), 'utf8')
}

/**
 * The sixteen doors, as the client asks for them.
 *
 * Each is a fragment of the template literal the client writes, because the
 * client has to write the path out: a path built from a prefix would be a path
 * the timeout table cannot find, and a route that cannot be found is a route
 * that gets the wrong budget.
 */
const LAYER_DOORS = [
  '/api/bff/repos/${repoId}/git/status',
  '/api/bff/repos/git-status-batch',
  '/api/bff/repos/${repoId}/git/diff-full',
  '/api/bff/repos/${repoId}/git/commit/${commitHash}/diff',
  '/api/bff/repos/${repoId}/git/diff',
  '/api/bff/repos/${repoId}/git/log',
  '/api/bff/repos/${repoId}/git/commit/${hash}',
  '/api/bff/repos/${repoId}/git/branches',
  '/api/bff/repos/${repoId}/git/fetch',
  '/api/bff/repos/${repoId}/git/pull',
  '/api/bff/repos/${repoId}/git/push',
  '/api/bff/repos/${repoId}/git/commit',
  '/api/bff/repos/${repoId}/git/stage',
  '/api/bff/repos/${repoId}/git/unstage',
  '/api/bff/repos/${repoId}/git/discard',
  '/api/bff/repos/${repoId}/git/reset',
]

describe('前端问 git 的那扇门', () => {
  it('门禁自己看得见东西', () => {
    expect(browserSources().length, '一个前端源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(10)
  })

  it('前端问的是这一层，而且每一扇门都在', () => {
    const client = sourceOf('api', 'git.ts')

    expect(client, '前端没有问这一层，那这一族还在用 manager 自己的形状。').toContain(NEW_DOOR)
    for (const door of LAYER_DOORS) {
      expect(client, `前端有一扇 git 的门没有改问这一层：${door}`).toContain(door)
    }
  })

  it('前端不许再问 manager 自己那几扇 git 的门', () => {
    // `/api/repos/:id/git/...` is the manager's own door for this family, and it
    // is gone. A client still asking it would be asking a door that answers
    // "there is no such door here" and showing that as git's answer.
    const offenders: string[] = []
    for (const file of browserSources()) {
      const text = fs.readFileSync(file, 'utf8')
      if (/\/api\/repos\/[^`'"]*\/git\//.test(text) || text.includes('/api/repos/git-status-batch')) {
        offenders.push(path.relative(SRC_DIR, file))
      }
    }

    expect(
      offenders,
      [
        `前端还在问 manager 自己的 git 门：${offenders.join(', ')}`,
        '那几扇门用 git 自己的话说「不」；这一层说一种。',
      ].join('\n'),
    ).toEqual([])
  })

  it('答案在「它是什么」的名下回来，形状不对就是失败', () => {
    // A status that came back without its name would be a status that reads as
    // "there is none", and a client that handed that on would be saying
    // "nothing has changed here" about a server that never said that.
    const client = sourceOf('api', 'git.ts')

    expect(client, '前端没有按名字解包这一层的答案。').toContain('function named<T>')
    expect(
      client,
      '形状不对的时候没有当成失败——它被读成了「没有」。',
    ).toMatch(/throw new FetchError\(`Unexpected \$\{what\} response`/)
    expect(
      client,
      '批量答案里的「读不到」没有跟着走——读不到的项目会被当成干净的项目。',
    ).toMatch(/unreadable: named</)
  })

  it('分支那扇门住在 git 这一族里', () => {
    // It used to live in the projects' client, because the door it asks is
    // named after a project. It answers what git says, so it belongs here - and
    // a client that kept it there would be one family answering from two
    // modules.
    expect(
      sourceOf('api', 'repos.ts'),
      '项目那个客户端里还留着分支那扇门——它是 git 的门。',
    ).not.toContain('listBranches')
    expect(sourceOf('api', 'git.ts'), 'git 这个客户端里没有分支那扇门。').toContain('listBranches')
  })

  it('客户端不许自己造句子', () => {
    // The client's own translation had two branches that could never fire (it
    // looked for `CONFLICT` and `NOT_FOUND`, and git has never sent either), it
    // turned every 409 into "Merge conflict detected" - wrong for a rejected
    // push, a locked index, a branch that exists and uncommitted changes - and
    // it rewrote the server's sentence about a push with no upstream into
    // advice that contradicted it.
    const client = sourceOf('api', 'git.ts')

    expect(client, '客户端还在按状态码自己造句子。').not.toMatch(/statusCode === (401|404|409)/)
    expect(client, '客户端还在按 git 的码自己造句子。').not.toMatch(/error\.code === '(CONFLICT|NOT_FOUND|AUTH_FAILED)'/)
    expect(client, '客户端还在改写服务器自己的那句话。').not.toContain('parseGitErrorMessage')
    expect(
      client,
      '客户端没有把服务器那句话原样给人看。',
    ).toMatch(/if \(error instanceof FetchError\) return error\.message/)
  })

  it('被拒绝的时候不许说「空」', () => {
    // A status that was refused is not a status with nothing in it. The list
    // showed no badges for both, and the source-control tab showed no count
    // for both - so a refused batch and a clean batch looked exactly alike.
    const list = sourceOf('features', 'repos', 'RepoList.tsx')
    const panel = sourceOf('features', 'source-control', 'SourceControlContent.tsx')

    expect(list, '项目列表没有接住批量状态被拒这件事。').toContain('error: gitStatusesError')
    expect(list, '项目列表没有把那句拒绝说出来。').toContain('getApiErrorMessage(gitStatusesError)')
    expect(list, '项目列表没有把「读不到」说出来。').toContain('gitStatusUnreadable')

    expect(panel, '源码面板没有接住状态被拒这件事。').toContain('error: statusError')
    expect(panel, '源码面板没有把那句拒绝说出来。').toContain('getApiErrorMessage(statusError)')
  })

  it('这一层的 details 要读得到', () => {
    // The layer keeps what a program needs inside `error.details`, and a reader
    // that only looked at the top of the body read that as "there are none" -
    // so git's own reason never reached the client at all.
    const wrapper = sourceOf('api', 'fetchWrapper.ts')

    expect(wrapper, '客户端没有读这一层信封里的 details。').toContain('nestedDetails')
    expect(
      wrapper,
      '客户端读的是顶层的 details——这一层把它们放在 error 里面。',
    ).toMatch(/data\.details \?\? nestedDetails/)
    expect(wrapper, '客户端没有把 details 交给错误。').toMatch(/details,\s*\n\s*validationIssues/)
  })
})
