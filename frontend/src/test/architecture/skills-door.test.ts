import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * The door the browser used to ask for the skills.
 *
 * The skills an agent can be given were six doors in the manager's own shape:
 * a bare array for the listing, a flat `{"error": "..."}` for everything
 * else, and a status code that was read out of the wording of the message.
 */
const OLD_DOOR = '/api/settings/skills'

/**
 * The door the browser asks now.
 */
const NEW_DOOR = '/api/bff/skills'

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

describe('前端问技能的那扇门', () => {
  it('门禁自己看得见东西', () => {
    expect(browserSources().length, '一个前端源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(10)
  })

  it('前端不许再问 manager 自己那扇门', () => {
    const offenders: string[] = []
    for (const file of browserSources()) {
      if (fs.readFileSync(file, 'utf8').includes(OLD_DOOR)) {
        offenders.push(path.relative(SRC_DIR, file))
      }
    }

    expect(
      offenders,
      [
        `前端还在问 manager 自己那扇门：${offenders.join(', ')}`,
        '那扇门用 manager 自己的话说「它不在」；这一层说一种。',
        '前端要问这一层。',
      ].join('\n'),
    ).toEqual([])
  })

  it('前端问的是这一层', () => {
    const asking = browserSources()
      .filter((file) => fs.readFileSync(file, 'utf8').includes(NEW_DOOR))
      .map((file) => path.relative(SRC_DIR, file))
      .sort()

    // The gate above says the browser may not ask those doors. It says
    // nothing about whether there is another one - so check that the
    // browser really does ask this layer, or the gate is guarding an empty
    // room.
    expect(
      asking.length,
      '前端一处也没问这一层，那上面那条门禁只是在说一件没有发生的事',
    ).toBeGreaterThan(0)
  })

  it('被拒绝的时候不许说「空」', () => {
    // The listing was read as `[]` when it could not be had, so a refusal
    // looked like an empty shelf and the count in the header quietly got
    // smaller. A person walked away believing there were fewer things than
    // there are.
    const manager = sourceOf('features', 'settings', 'OpenCodeConfigManager.tsx')

    expect(
      manager,
      '清单不许在源头就被读成空数组——被拒绝不是没有；拒绝要单独带着走。',
    ).not.toMatch(/data: managedSkills = \[\]/)

    // The refusal has to travel to the place the skills would have been, or
    // it is lost on the way.
    expect(
      manager,
      '拒绝没有传到清单那里——它会在半路丢掉',
    ).toContain('skillsError={managedSkillsError}')

    // And the count may only say what the client knows: a listing that was
    // refused says nothing about how many there are.
    expect(
      manager,
      '清单被拒绝时，计数不许假装知道',
    ).toContain('settingsPanels.configManager.configuredUnknown')

    // The editor hands the refusal to the list, and the list shows it where
    // the skills would have been.
    const editor = sourceOf('features', 'settings', 'SkillsEditor.tsx')
    expect(
      editor,
      '拒绝没有传到清单那里——它会在半路丢掉',
    ).toContain('error={skillsError}')

    // The list hands the refusal on, and the sentence on screen is the
    // server's - not one the client made up out of its own words.
    const list = sourceOf('components', 'skills', 'SkillLibraryList.tsx')
    expect(
      list,
      '清单没有把拒绝交出去——它会在半路丢掉',
    ).toContain('error={error}')

    const settingsList = sourceOf('components', 'ui', 'settings-list.tsx')
    expect(
      settingsList,
      '屏幕上那句话必须是服务器说的那句',
    ).toContain('error.message')
  })

  it('「没配置」这句话只在清单真的到了时候才许说', () => {
    // An empty listing may say it is empty. A refused listing may not - it
    // says nothing about how many there are.
    const list = sourceOf('components', 'skills', 'SkillLibraryList.tsx')
    expect(
      list,
      '清单被拒绝的时候不许说「没有技能」',
    ).toContain('!error &&')

    const tab = sourceOf('features', 'schedules', 'SkillsTab.tsx')
    expect(
      tab,
      '定时任务里的技能挑选不许在被拒绝时说「没有技能」',
    ).toContain('skillsError')
  })
})
