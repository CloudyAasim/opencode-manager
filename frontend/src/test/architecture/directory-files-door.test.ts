import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * The doors the browser used to ask for the opencode directory files.
 *
 * The commands and the agents that opencode reads are markdown files next
 * to the configuration, and the browser asked the manager for them itself -
 * five doors, in the manager's own shape, where a refusal said "File not
 * found" and a listing came back as a bare array.
 */
const OLD_DOOR = '/api/settings/opencode-directory-files'

/**
 * The door the browser asks now.
 */
const NEW_DOOR = '/api/bff/directory-files'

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

describe('前端问目录文件的那扇门', () => {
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
    // looked like an empty directory and the count in the header quietly
    // got smaller. A person walked away believing there were fewer things
    // than there are.
    const manager = sourceOf('features', 'settings', 'OpenCodeConfigManager.tsx')

    expect(
      manager,
      '清单不许在源头就被读成空数组——被拒绝不是没有；拒绝要单独带着走。',
    ).not.toMatch(/data: directory(Commands|Agents) = \[\]/)

    // The refusal has to travel to the place the files would have been,
    // or it is lost on the way.
    expect(
      manager,
      '拒绝没有传到清单那里——它会在半路丢掉',
    ).toContain('directoryFilesError={directoryCommandsError}')
    expect(
      manager,
      '拒绝没有传到清单那里——它会在半路丢掉',
    ).toContain('directoryFilesError={directoryAgentsError}')

    // And the count may only say what the client knows: a listing that
    // was refused says nothing about how many there are.
    expect(
      manager,
      '清单被拒绝时，计数不许假装知道',
    ).toContain('settingsPanels.configManager.configuredUnknown')

    // The sentence on screen has to be the layer's. A client that builds
    // its own refusal out of its own words says something different from
    // what the server said.
    const list = sourceOf('features', 'settings', 'DirectoryFilesList.tsx')
    expect(
      list,
      '清单自己编了拒绝的话——这一层的话，就是这一层的话',
    ).toContain('error.message')
  })

  it('「没配置」这句话只在清单真的到了时候才许说', () => {
    // An empty listing may say it is empty. A refused listing may not -
    // it says nothing about how many there are.
    for (const editor of ['CommandsEditor.tsx', 'AgentsEditor.tsx']) {
      const source = sourceOf('features', 'settings', editor)
      expect(
        source,
        `${editor} 在清单被拒绝的时候不许说「没配置」`,
      ).toContain('!directoryFilesError')
    }
  })
})
