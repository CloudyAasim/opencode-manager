import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * The door the browser asks for the assistant's own workspace.
 *
 * Four doors, and all four of them are about one directory: the one the
 * assistant works in, which belongs to the person asking and is named after
 * them.
 *
 * They used to be asked for under a project's number - a number that was
 * always the assistant's own, and that the one door which reads the directory
 * never looked at. So the browser was holding a project number it did not
 * mean, and asking a question the server was not really being asked.
 *
 * Now the browser asks about the workspace itself, and these gates hold the
 * shape it moved into: one door in this layer, answers that come back under
 * the name of what they are, and no project number left in the question.
 */

/**
 * The door the browser asks now.
 */
const NEW_DOOR = '/api/bff/assistant-mode'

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
  /** The name the answer comes back under. */
  answer: string
}

const DOORS: ReadonlyArray<Door> = [
  {
    what: 'the status of the workspace',
    fn: 'getAssistantModeStatus',
    path: '/api/bff/assistant-mode',
    answer: 'status',
  },
  {
    what: 'the workspace, written again',
    fn: 'initializeAssistantMode',
    path: '/api/bff/assistant-mode',
    answer: 'status',
  },
  {
    what: 'what is in the directory',
    fn: 'getAssistantWorkspaceContents',
    path: '/api/bff/assistant-mode/contents',
    answer: 'contents',
  },
  {
    what: 'the directory, taken away and written again',
    fn: 'resetAssistantWorkspace',
    path: '/api/bff/assistant-mode/reset',
    answer: 'status',
  },
]

/**
 * The manager's own doors for this family, matched one by one.
 */
const MANAGER_DOORS: ReadonlyArray<readonly [string, RegExp]> = [
  ['the status', /\/api\/repos\/[^`'"]*\/assistant-mode/],
  ['the contents', /\/api\/repos\/[^`'"]*\/assistant-mode\/contents/],
  ['the reset', /\/api\/repos\/[^`'"]*\/assistant-mode\/reset/],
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

describe('前端问助手工作区的那扇门', () => {
  it('门禁自己看得见东西', () => {
    expect(browserSources().length, '一个前端源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(10)
  })

  it('前端问的是这一层，而且四扇门都在', () => {
    const client = sourceOf('api', 'repos.ts')

    expect(client, '前端没有问这一层，那这一族还在用 manager 自己的形状。').toContain(NEW_DOOR)

    for (const door of DOORS) {
      expect(
        client,
        `前端有一扇助手工作区的门没有改问这一层：${door.path}`,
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
        '那几扇门把工作区挂在项目号底下，而那一族已经不住在项目底下了。',
        '前端要问这一层。',
      ].join('\n'),
    ).toEqual([])
  })

  it('答案在「它是什么」的名下回来，不是整个交出去', () => {
    const client = sourceOf('api', 'repos.ts')

    for (const door of DOORS) {
      const body = functionBody(client, door.fn)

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

  it('问的不再是项目号', () => {
    const client = sourceOf('api', 'repos.ts')

    for (const door of DOORS) {
      const body = functionBody(client, door.fn)

      // The workspace belongs to the person asking, so there is no project to
      // name. A client that still threads a project number through is asking
      // a question the server does not answer - and it is one that used to be
      // answered about somebody else's directory.
      expect(
        body,
        `${door.fn} 还在带项目号——这一族问的不是项目。`,
      ).not.toMatch(/\$\{id\}|\$\{repoId\}/)
      expect(
        functionSignature(client, door.fn),
        `${door.fn} 的签名里还有项目号。`,
      ).not.toMatch(/\bid\b/)
    }
  })
})

/**
 * The parameters one function takes.
 *
 * Cut out of the signature rather than out of the body, because a body may
 * mention an id in a comment or in a message, and what matters here is what
 * the caller is asked for.
 */
function functionSignature(source: string, name: string): string {
  const at = source.search(new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${name}\\s*\\(`))
  if (at === -1) return ''
  const open = source.indexOf('(', at)
  if (open === -1) return ''
  const close = source.indexOf(')', open)
  if (close === -1) return ''
  return source.slice(open + 1, close)
}
