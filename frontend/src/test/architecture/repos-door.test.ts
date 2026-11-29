import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * The door the browser used to ask for the projects: `/api/repos`.
 *
 * The projects were twenty doors in the manager's own shape: a bare array for
 * the listing, a flat `{"error": "..."}` for everything else, and a list
 * that was refused looking exactly like a list that was empty.
 *
 * The old door is not written out as a constant here, because a prefix is not
 * what moved: `/api/repos` is the beginning of a dozen paths that are still
 * the manager's - the git operations, the work surfaces - and only eight of
 * them moved. So the doors that moved are named one by one further down.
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
 * The doors of the project itself, in the manager's own shape.
 *
 * The git operations and the rest of the project's surface are still the
 * manager's - they are a different family - so they are still asked of it.
 * These are the ones that moved, and each of them is spelled out rather than
 * matched by a prefix: `/api/repos` is the beginning of a dozen paths that
 * are still the manager's.
 */
const MOVED_DOORS: ReadonlyArray<readonly [string, RegExp]> = [
  ['the listing and the create', /\/api\/repos`/],
  ['the read, the rename and the delete', /\/api\/repos\/\$\{[^}]+\}`/],
  ['the order', /\/api\/repos\/order/],
  ['the discovery', /\/api\/repos\/discover/],
  ['the siblings', /\/api\/repos\/\$\{[^}]+\}\/siblings/],
]

describe('前端问项目的那扇门', () => {
  it('门禁自己看得见东西', () => {
    expect(browserSources().length, '一个前端源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(10)
  })

  it('前端问的是这一层', () => {
    const client = sourceOf('api', 'repos.ts')

    expect(
      client,
      '前端没有问这一层，那这一族还在用 manager 自己的形状。',
    ).toContain(NEW_DOOR)

    // The listing comes back under the name of what it is, and the client
    // unpacks it - or the refusal and the emptiness look the same.
    expect(
      client,
      '清单没有在「它是什么」的名下回来。',
    ).toMatch(/fetchWrapper<\{ repos: Repo\[\] \}>/)

    // And a listing of the wrong shape is a failure, not an empty list: the
    // truth is "nobody knows", not "there are none".
    expect(
      client,
      '形状不对的时候不许把它读成空清单。',
    ).toMatch(/throw new FetchError\('Unexpected projects response'/)
  })

  it('前端不许再问 manager 自己那几扇门', () => {
    const offenders: string[] = []
    for (const file of browserSources()) {
      const text = fs.readFileSync(file, 'utf8')
      for (const [what, pattern] of MOVED_DOORS) {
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

  it('被拒绝的时候不许说「空」', () => {
    // The listing was read as `[]` when it could not be had, so a refusal
    // looked like an empty shelf and the counts around it quietly got
    // smaller. A person walked away believing there were fewer things than
    // there are.
    const offenders: string[] = []
    for (const file of browserSources()) {
      const text = fs.readFileSync(file, 'utf8')
      if (/data:\s*repos\s*=\s*\[\]/.test(text)) {
        offenders.push(path.relative(SRC_DIR, file))
      }
    }

    expect(
      offenders,
      [
        `这些地方把被拒绝的清单读成了空数组：${offenders.join(', ')}`,
        '被拒绝不是没有；拒绝要单独带着走。',
      ].join('\n'),
    ).toEqual([])

    // And the refusal has to travel to the place the projects would have
    // been, or it is lost on the way. Each file is named with the shape it
    // has to carry - a branch that draws the refusal and the sentence it
    // draws - because a file that merely mentions the word is not carrying it.
    const expectations: ReadonlyArray<readonly [string, readonly string[]]> = [
      ['features/settings/GitSettings.tsx', ['reposError={reposError}']],
      ['features/settings/GitCredentialDialog.tsx', ['reposError ? (', 'reposError.message']],
      ['features/settings/SkillDialog.tsx', ['reposError && (', 'reposError.message']],
      ['features/settings/SkillInstallDialog.tsx', ['reposError && (', 'reposError.message']],
      ['features/schedules/ScheduleJobDialog.tsx', ['reposError={reposError}']],
      ['features/schedules/GeneralTab.tsx', ['reposError ? (', 'reposError.message']],
      ['framework/shell/RepoSwitcher.tsx', ['reposError && (', 'reposError.message']],
    ]

    for (const [file, needles] of expectations) {
      for (const needle of needles) {
        expect(
          sourceOf(...file.split('/')),
          `${file} 里没有「${needle}」——拒绝会在半路丢掉`,
        ).toContain(needle)
      }
    }
  })

  it('「没有项目」这句话只在清单真的到了时候才许说', () => {
    // An empty listing may say it is empty. A refused listing may not - it
    // says nothing about how many there are.
    const dialog = sourceOf('features', 'settings', 'GitCredentialDialog.tsx')

    expect(
      dialog,
      '清单被拒绝的时候不许说「没有项目」。',
    ).toMatch(/reposError\s*\?/)

    expect(
      dialog,
      '清单被拒绝的时候不许说「没有项目」。',
    ).toMatch(/reposError[\s\S]{0,400}repos\.length === 0/)
  })
})
