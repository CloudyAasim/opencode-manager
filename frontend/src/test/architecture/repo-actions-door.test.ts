import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * The door the browser used to ask for a project's work surface: the nine
 * doors under `/api/repos/:id` that are about doing something to a project
 * rather than looking at its git state.
 *
 * They were the manager's own, in the manager's own shape: a bare project
 * for the answers, `{"success": true}` for the two that only said they did
 * it, and a flat `{"error": "..."}` for every refusal - six sentences for
 * six facts, none of which said which fact it was.
 *
 * Now they answer in the layer's shape: the answers come back under the name
 * of what they are, and a refusal is the layer's envelope, with the fact it
 * is about named in its details.
 *
 * The doors that moved are named one by one rather than matched by a prefix:
 * `/api/repos` is still the beginning of the paths the manager kept - the
 * schedules, the assistant's own directory - and a prefix that flagged those
 * too would be a gate that is wrong about the server.
 */

/**
 * The door the browser asks now.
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
 * One door: what it is, the client method that asks for it, the path as the
 * client writes it, and the name its answer comes back under.
 *
 * The path is written out in full, because a path built from a prefix is a
 * path the timeout table cannot find - and a route that cannot be found is a
 * route that gets the wrong budget.
 */
interface Door {
  what: string
  fn: string
  path: string
  /** The name the answer comes back under - null when the answer is bytes. */
  answer: string | null
}

const DOORS: ReadonlyArray<Door> = [
  {
    what: 'the visit that was recorded',
    fn: 'touchRepoActivity',
    path: '/api/bff/repos/${id}/access',
    answer: 'accessed',
  },
  {
    what: 'the git credential',
    fn: 'updateRepoGitCredential',
    path: '/api/bff/repos/${id}/git-credential',
    answer: 'repo',
  },
  {
    what: 'the workspace that was made',
    fn: 'createRepoWorkspace',
    path: '/api/bff/repos/${repoId}/workspaces',
    answer: 'workspace',
  },
  {
    what: 'the workspace that was taken away',
    fn: 'deleteRepoWorkspace',
    path: '/api/bff/repos/${repoId}/workspaces/${workspaceId}',
    answer: 'deleted',
  },
  {
    what: 'the pull',
    fn: 'pullRepo',
    path: '/api/bff/repos/${id}/pull',
    answer: 'repo',
  },
  {
    what: 'the branch that was checked out',
    fn: 'switchBranch',
    path: '/api/bff/repos/${id}/branch/switch',
    answer: 'repo',
  },
  {
    what: 'the branch that was made',
    fn: 'createBranch',
    path: '/api/bff/repos/${id}/branch/create',
    answer: 'repo',
  },
  {
    what: 'the download',
    fn: 'downloadRepo',
    path: '/api/bff/repos/${id}/download',
    answer: null,
  },
  {
    what: 'the permissions that were put back',
    fn: 'resetRepoPermissions',
    path: '/api/bff/repos/${id}/reset-permissions',
    answer: 'permissionsReset',
  },
]

/**
 * The manager's own doors for this family, matched one by one.
 *
 * Each pattern is the shape of one path, not a prefix: `/api/repos` is still
 * the beginning of the paths the manager kept - the schedules, the
 * assistant's own directory - and a prefix that flagged those too would be
 * a gate that sends the client after doors that did not move.
 */
const MANAGER_DOORS: ReadonlyArray<readonly [string, RegExp]> = [
  ['the visit that was recorded', /\/api\/repos\/[^`'"]*\/access/],
  ['the git credential', /\/api\/repos\/[^`'"]*\/git-credential/],
  ['the workspaces', /\/api\/repos\/[^`'"]*\/workspaces/],
  ['the pull', /\/api\/repos\/[^`'"]*\/pull/],
  ['the branches', /\/api\/repos\/[^`'"]*\/branch\//],
  ['the download', /\/api\/repos\/[^`'"]*\/download/],
  ['the permissions', /\/api\/repos\/[^`'"]*\/reset-permissions/],
]

/**
 * The body of one function.
 *
 * Found by the name of the function and cut at the next one, so that a rule
 * about it cannot be satisfied by a neighbouring function, and so that a
 * sentence in a comment cannot stand in for the code.
 */
function functionBody(source: string, name: string): string {
  const at = source.search(new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`))
  if (at === -1) return ''
  const rest = source.slice(at)
  const end = rest.slice(1).search(/\n(?:export\s+)?(?:async\s+)?(?:function|const|class|interface|type)\s/)
  return end === -1 ? rest : rest.slice(0, end + 1)
}

describe('前端问项目工作面的那扇门', () => {
  it('门禁自己看得见东西', () => {
    expect(browserSources().length, '一个前端源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(10)
  })

  it('前端问的是这一层，而且九扇门都在', () => {
    const client = sourceOf('api', 'repos.ts')

    expect(client, '前端没有问这一层，那这一族还在用 manager 自己的形状。').toContain(NEW_DOOR)

    for (const door of DOORS) {
      // The path is written out, from the base URL to the last word of it: a
      // path built from a prefix is a path the timeout table cannot find.
      expect(
        client,
        `前端有一扇项目的门没有改问这一层：${door.path}`,
      ).toContain('${API_BASE_URL}' + door.path)

      const body = functionBody(client, door.fn)
      expect(body, `${door.fn} 里没有那一扇门：${door.path}`).toContain(door.path)
      expect(body, `${door.fn} 没有把那扇门问出去。`).toContain('fetchWrapper')
    }
  })

  it('前端不许再问 manager 自己那几扇门', () => {
    const offenders: string[] = []
    for (const file of browserSources()) {
      const text = fs.readFileSync(file, 'utf8')
      for (const [what, pattern] of MANAGER_DOORS) {
        if (pattern.test(text)) {
          offenders.push(`${path.relative(SRC_DIR, file)}  ${what}`)
        }
      }
    }

    expect(
      offenders,
      [
        `前端还在问 manager 自己那几扇门：${offenders.length} 处`,
        ...offenders,
        '那几扇门用 manager 自己的话说「它不在」；这一层说一种。',
        '前端要问这一层。',
      ].join('\n'),
    ).toEqual([])
  })

  it('答案在「它是什么」的名下回来，不是整个交出去', () => {
    const client = sourceOf('api', 'repos.ts')

    for (const door of DOORS) {
      const body = functionBody(client, door.fn)

      if (!door.answer) {
        // The download answers in bytes: a download is a download, and
        // wrapping it in JSON would only make the browser work harder to
        // save what it asked for.
        expect(body, `${door.fn} 不该把下载的东西解包。`).toContain('fetchWrapperBlob')
        continue
      }

      expect(
        body,
        `${door.fn} 没有按名字解包这一层的答案（${door.answer}）。`,
      ).toContain(`body.${door.answer}`)
      expect(
        body,
        `${door.fn} 把整个答案原样交出去了——答案在「它是什么」的名下。`,
      ).not.toMatch(/return (await )?fetchWrapper/)
    }
  })

  it('认证失败是从 details 里的原因认出来的', () => {
    const client = sourceOf('api', 'repos.ts')

    for (const fn of ['switchBranch', 'createBranch']) {
      const body = functionBody(client, fn)

      expect(body, `${fn} 没有按 AUTH_FAILED 认认证失败。`).toContain('AUTH_FAILED')
      // The layer's codes are coarse: every git failure that comes back
      // through it carries the same code, so a client that read the code
      // would know "git failed" and not "the credentials were refused" -
      // and those two need different ways out.
      expect(
        body,
        `${fn} 还在按顶层的码认认证失败——这一层的码是粗的。`,
      ).not.toContain("error.code === 'AUTH_FAILED'")
      // And the reason has to be read out of the details, which is where the
      // server put it. A client that read the code instead would know "git
      // failed" and not "the credentials were refused" - and those two need
      // different ways out.
      expect(
        body,
        `${fn} 没有从 details 里的原因认认证失败。`,
      ).toContain('gitFailureReason(')
    }

    // The reason travels in the details, so the details are what is read.
    const reason = functionBody(client, 'gitFailureReason')
    expect(reason, '客户端没有从这一层的 details 里读失败的原因。').toContain('error.details')
    expect(reason, '客户端没有读 details 里的 reason。').toContain('reason')
  })
})
