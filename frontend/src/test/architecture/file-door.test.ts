import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/**
 * The doors the browser used to ask for files.
 *
 * The browser asked the manager for files itself, and the manager's doors
 * answered in the manager's shape - a flat `{"error": "..."}` - while the
 * layer answered in the versioned one. So the browser knew two ways of
 * hearing "no" about the same kind of thing, and the sentences it heard for
 * a file that was not there were the manager's: five ways to say one thing.
 */
const OLD_DOORS = ['/api/files', '/api/filesystem']

/**
 * The door the browser asks now.
 */
const NEW_DOOR = '/api/bff/files'

const SRC_DIR = path.resolve(__dirname, '..', '..')

/**
 * The browser's own sources - the ones that run in the app.
 *
 * The tests are left out on purpose: a test that names a door is talking
 * about it, not walking through it.
 */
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

describe('前端问文件的那扇门', () => {
  it('门禁自己看得见东西', () => {
    expect(browserSources().length, '一个前端源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(10)
  })

  it('前端不许再问 manager 自己那扇门', () => {
    const offenders: string[] = []
    for (const file of browserSources()) {
      const source = fs.readFileSync(file, 'utf8')
      for (const door of OLD_DOORS) {
        // The lookbehind is the difference between naming a door and walking
        // through it: `import ... from '@/api/files'` is the browser reaching
        // for its own client module, not for the manager's door.
        const asked = new RegExp(`(?<!@)${door}`).test(source)
        if (asked) {
          offenders.push(`${path.relative(SRC_DIR, file)}（${door}）`)
        }
      }
    }

    expect(
      offenders,
      [
        `前端还在问 manager 自己那扇门：${offenders.join(', ')}`,
        '那扇门用 manager 自己的话说「它不在」，说了五种说法；这一层说一种。',
        '前端要问这一层。',
      ].join('\n'),
    ).toEqual([])
  })

  it('前端问的是这一层', () => {
    const asking = browserSources()
      .filter((file) => fs.readFileSync(file, 'utf8').includes(NEW_DOOR))
      .map((file) => path.relative(SRC_DIR, file))
      .sort()

    // The gate above says the browser may not ask those doors. It says nothing
    // about whether there is another one - so check that the browser really
    // does ask this layer, or the gate is guarding an empty room.
    expect(
      asking.length,
      '前端一处也没问这一层，那上面那条门禁只是在说一件没有发生的事',
    ).toBeGreaterThan(0)
  })
})
