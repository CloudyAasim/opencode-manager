import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'
import { FileNotFoundError } from '../../src/utils/errors'

const SRC = path.join(repoRoot, 'backend/src')
const ERRORS = path.join(SRC, 'utils', 'errors.ts')
const INDEX = path.join(SRC, 'index.ts')
const LAYER = path.join(SRC, 'routes', 'bff', 'files.ts')

/**
 * The sentence that says a file is not there.
 *
 * It used to be said six times in five ways, and one of the six was swallowed
 * by the catch that sat under it - so the person asking was told "not found or
 * cannot be read", which is two facts in one sentence and answers the wrong
 * half of the question half the time.
 */
const SENTENCE = 'No file is known under'

function sourceFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...sourceFiles(full))
      continue
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue
    // The tests are left out: a test that names the sentence is talking about
    // it, not saying it.
    if (/\.(test|spec)\.tsx?$/.test(entry.name)) continue
    found.push(full)
  }
  return found.sort()
}

describe('「它不在」这句话', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(ERRORS), '错的那个家不见了，这条门禁正在空跑').toBe(true)
    expect(fs.readFileSync(ERRORS, 'utf8')).toContain(SENTENCE)
    expect(sourceFiles(SRC).length, '一个源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(50)
  })

  it('这句话只住在一处', () => {
    const homes: Array<{ file: string; times: number }> = []
    for (const file of sourceFiles(SRC)) {
      const source = fs.readFileSync(file, 'utf8')
      const times = source.split(SENTENCE).length - 1
      if (times > 0) {
        homes.push({ file: path.relative(repoRoot, file), times })
      }
    }

    expect(
      homes,
      [
        `这句话说了 ${homes.reduce((n, home) => n + home.times, 0)} 遍，住在：`,
        ...homes.map((home) => `  ${home.file}（${home.times} 次）`),
        '一句话只说一次——说了六遍的那一遍，早晚会跟别的走岔。',
      ].join('\n'),
    ).toEqual([{ file: path.relative(repoRoot, ERRORS), times: 1 }])
  })

  it('这句话说出是哪一个文件', () => {
    // The sentence that names the file is worth more than the one that does
    // not: a person who is told which path is missing can go and look at that
    // path, and a client can say so without reading English.
    const error = new FileNotFoundError('repo/notes.md')

    expect(error.message).toBe(`${SENTENCE} "repo/notes.md"`)
    expect(error.message).toContain('repo/notes.md')
    expect(error.statusCode).toBe(404)
  })

  it('这一族只有一扇门', () => {
    // The manager used to answer for files itself, in its own shape, and the
    // browser asked it directly. Now the layer answers for files, and the
    // manager's own doors for them are gone: one family, one door.
    const index = fs.readFileSync(INDEX, 'utf8')
    const oldMounts = ["'/files'", "'/filesystem'"].filter((mount) => index.includes(`route(${mount}`))

    expect(
      oldMounts,
      [
        `manager 又挂起了文件这一族的门：${oldMounts.join(', ')}`,
        '这一族只有一扇门，在这一层。',
      ].join('\n'),
    ).toEqual([])

    expect(
      fs.existsSync(path.join(SRC, 'routes', 'files.ts')),
      'manager 自己那扇文件门还在——浏览器会又去问它。',
    ).toBe(false)
    expect(
      fs.existsSync(path.join(SRC, 'routes', 'filesystem.ts')),
      'manager 自己那扇挑文件夹的门还在——浏览器会又去问它。',
    ).toBe(false)
  })

  it('这一层的门用这一层的信封说话', () => {
    // Every answer the layer gives is either the versioned envelope or bytes:
    // a byte is a byte, but a JSON answer that is not in the envelope is the
    // old dialect wearing the new door.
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

  it('这一层不替文件服务解释路径', () => {
    // One path, one meaning. The file service reads an empty path as the
    // workspace root - it always has - and the client asks for the root that
    // way. The layer read it as "you did not say" for a while, and the file
    // page asked for the root and was told it had named nothing; the page
    // then said the directory was empty, which is a different sentence and a
    // false one.
    //
    // So the layer hands the path to the service and lets the service say
    // what it means. Two things may be refused here, and they are not the
    // same thing: a path that was never named at all is a question without a
    // subject, and an empty path is the root.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const start = layer.indexOf("app.get('/'")
    const next = layer.indexOf("app.get('", start + 1)
    const listing = layer.slice(start, next === -1 ? undefined : next)

    expect(start, '没找到清单门，这条门禁正在空跑').toBeGreaterThan(-1)
    expect(listing, '清单门不许自己解释路径：它把路径交给文件服务').toContain('fileService.getFile(path)')
    expect(
      listing,
      '清单门要问的是「有没有说」，不是「说是不是空」——空名就是根',
    ).toContain('path === undefined')
    expect(
      listing,
      '清单门不许把空名当「没有名字」——空名就是根，文件服务一直这么读',
    ).not.toContain('if (!path)')
  })
})
