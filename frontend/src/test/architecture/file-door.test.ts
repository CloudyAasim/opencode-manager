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

/**
 * The file browser's own sources - the ones that talk about files.
 */
function fileBrowserSources(): string[] {
  const dir = path.join(SRC_DIR, 'features', 'file-browser')
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name))
    .map((entry) => path.join(dir, entry.name))
    .sort()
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

  it('前端不许把这一层的话换掉', () => {
    // The client asked the layer and then threw the layer's sentence away,
    // speaking its own instead: "Bad Request", a status word that says
    // nothing about which path was refused. One way of hearing "no" in this
    // client, and it is the one that reads the versioned envelope.
    const offenders: string[] = []
    for (const file of fileBrowserSources()) {
      const source = fs.readFileSync(file, 'utf8')
      if (source.includes('statusText')) {
        offenders.push(`${path.relative(SRC_DIR, file)}（statusText）`)
      }
      if (/(?<![.\w])fetch\(/.test(source)) {
        offenders.push(`${path.relative(SRC_DIR, file)}（自己发请求）`)
      }
    }

    expect(
      offenders,
      [
        `文件浏览器自己发请求、自己说话：${offenders.join(', ')}`,
        '前端问这一层，就得照这一层的话说话——信封里那句话，是为这个准备的。',
      ].join('\n'),
    ).toEqual([])

    const controller = fs.readFileSync(
      path.join(SRC_DIR, 'features', 'file-browser', 'useFileBrowserController.ts'),
      'utf8',
    )
    expect(
      controller,
      '文件浏览器要问这一层，得用那个会读信封的包装——不然它听不见这一层的话',
    ).toContain('fetchWrapper')

    // The sentence on screen has to be the layer's. A client that builds its
    // own refusal out of its own words says something different from what the
    // server said, and the difference is exactly what a person cannot act on.
    const ownWords: string[] = []
    for (const file of fileBrowserSources()) {
      const source = fs.readFileSync(file, 'utf8')
      if (/setError\(t\(/.test(source)) {
        ownWords.push(path.relative(SRC_DIR, file))
      }
    }

    expect(
      ownWords,
      [
        `这些地方自己编了拒绝的话：${ownWords.join(', ')}`,
        '客户端不许自己造那句拒绝——这一层的话，就是这一层的话。',
      ].join('\n'),
    ).toEqual([])
  })

  it('被拒绝的时候不许说「空」', () => {
    // The page claimed "this directory is empty" while the server had
    // refused the listing. The claim is only allowed where a listing really
    // arrived - so the tree may not be drawn when there is no listing, and
    // the refusal has to be on screen where the claim would have been.
    const view = fs.readFileSync(
      path.join(SRC_DIR, 'features', 'file-browser', 'FileBrowserView.tsx'),
      'utf8',
    )

    expect(
      view,
      '没有清单的时候不许画目录树——那棵树会说「这个目录是空的」',
    ).toContain('controller.files ?')

    const explorer = fs.readFileSync(
      path.join(SRC_DIR, 'features', 'file-browser', 'FileTreeExplorer.tsx'),
      'utf8',
    )
    expect(
      explorer,
      '打不开的文件夹不许当成空文件夹',
    ).not.toContain('setChildren([])')
  })
})
