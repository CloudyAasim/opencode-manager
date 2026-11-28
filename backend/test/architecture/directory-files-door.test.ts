import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'

const SRC = path.join(repoRoot, 'backend/src')
const LAYER = path.join(SRC, 'routes', 'bff', 'directory-files.ts')
const LAYER_INDEX = path.join(SRC, 'routes', 'bff', 'index.ts')
const MANAGER_DOOR = path.join(SRC, 'routes', 'settings', 'config-editor.ts')
const SERVICE = path.join(SRC, 'services', 'directory-files.ts')
const ERRORS = path.join(SRC, 'utils', 'errors.ts')

/**
 * The files of the configuration directory.
 *
 * The commands and the agents that an agent reads are markdown files that
 * sit next to the configuration, and the browser used to ask the manager
 * for them itself - five doors, in the manager's own shape, saying "File
 * not found" in the manager's own words.
 *
 * So the family moved behind the layer, and these gates hold the shape it
 * moved into: one door, the layer's envelope, and one sentence for "it is
 * not there" - the one that names the path.
 */
const DOOR = '/directory-files'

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

describe('「目录文件」这一族', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(LAYER), '这一层的那扇门不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(SERVICE), '服务不见了，这条门禁正在空跑').toBe(true)
    expect(sourceFiles(SRC).length, '一个源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(50)
  })

  it('这一族只有一扇门', () => {
    // The manager used to answer for these files itself, in its own shape,
    // and the browser asked it directly. Now the layer answers, and the
    // manager's own doors for them are gone: one family, one door.
    const offenders: string[] = []
    for (const file of sourceFiles(SRC)) {
      if (file === LAYER || file === LAYER_INDEX) continue
      if (fs.readFileSync(file, 'utf8').includes(`'${DOOR}'`)) {
        offenders.push(path.relative(repoRoot, file))
      }
    }

    expect(
      offenders,
      [
        `manager 又挂起了目录文件这一族的门：${offenders.join(', ')}`,
        '这一族只有一扇门，在这一层。',
      ].join('\n'),
    ).toEqual([])

    const managerDoor = fs.readFileSync(MANAGER_DOOR, 'utf8')
    expect(
      managerDoor,
      'manager 自己那扇目录文件的门还在——浏览器会又去问它。',
    ).not.toContain('directory-files')

    const layerIndex = fs.readFileSync(LAYER_INDEX, 'utf8')
    expect(layerIndex, '这一层没有挂起这一族的门，那它就不存在。').toContain(`'${DOOR}'`)
  })

  it('这一层用这一层的信封说话', () => {
    // Every answer the layer gives is either the versioned envelope or
    // bytes. A JSON answer that is not in the envelope is the old dialect
    // wearing the new door - and the old dialect is the flat `{"error":
    // "..."}`, which the client has to learn twice.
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

  it('「它不在」只说一次，而且说的是那一句', () => {
    // The manager said it in its own words - "File not found" - and the
    // file family says it in the one sentence that names the path. Two
    // sentences for one fact is how a client ends up saying two different
    // things about the same missing file.
    const layer = fs.readFileSync(LAYER, 'utf8')
    expect(
      layer,
      '这一层自己说了「File not found」——那句话是错的那个家的。',
    ).not.toContain('File not found')
    expect(
      layer,
      '这一层不许自己认 ENOENT——那件事是服务的事。',
    ).not.toContain('ENOENT')

    // The translation happens in the service, once: the syscall's word
    // becomes the error that means it, and the door says what it says.
    const service = fs.readFileSync(SERVICE, 'utf8')
    expect(service, '服务不再把那件事翻成那句话了。').toContain('FileNotFoundError')
    expect(service, '服务不再认 ENOENT 了。').toContain('ENOENT')

    // And it happens everywhere the disk is touched - reading, writing and
    // removing are three chances to say the same thing in three ways.
    const translations = service.split('asFileNotFound(').length - 1
    expect(
      translations,
      [
        `服务只翻了 ${translations} 处（一次定义，三处使用）：`,
        '读、写、删三处都要问那句话。',
      ].join('\n'),
    ).toBe(4)

    // And that sentence is the one in the errors file - the one that names
    // the path, so a person who is told where to look can go and look.
    expect(fs.readFileSync(ERRORS, 'utf8')).toContain('No file is known under')
  })

  it('这一层不替服务解释路径', () => {
    // The path inside the kind's own directory is the service's to read.
    // The layer hands it over as it was named and lets the service say what
    // it means - the same rule the file family follows.
    const layer = fs.readFileSync(LAYER, 'utf8')

    expect(
      layer,
      '这一层没有把路径原样交给服务——路径是服务读的。',
    ).toContain('getDirectoryFile(kind.kind, relativePath)')
    expect(
      layer,
      '这一层没有把路径原样交给服务——路径是服务读的。',
    ).toContain('deleteDirectoryFile(kind.kind, relativePath)')
    expect(
      layer,
      '这一层没有把路径原样交给服务——路径是服务读的。',
    ).toContain('updateDirectoryFile(')
  })

  it('这一层不许认识任何一个具体的 agent', () => {
    // The layer is a layer for every backend: a client that has to change
    // when the backend changes has been bound to the backend. So the door
    // may not name one - where those files actually live is the manager's
    // business, not the layer's.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const AGENT_WORD = /(?<![\w-])opencode(?![\w-])/i

    expect(
      AGENT_WORD.test(layer),
      '这一层把某一个 agent 的名字写在了正文里——它得对所有后端说同一套话。',
    ).toBe(false)
  })
})
