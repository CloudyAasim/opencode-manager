import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'
import { SessionNotFoundError } from '../../src/providers/contract'

const SRC = path.join(repoRoot, 'backend/src')
const CONTRACT = path.join(SRC, 'providers', 'contract.ts')

/**
 * The sentence that says a conversation is not there.
 *
 * It used to be typed out sixteen times: fifteen in the routes the client
 * talks to, one in the versioned API. Sixteen copies of one sentence is
 * sixteen chances to say it differently, and one of them already did - the
 * error that means it names the conversation, the routes did not.
 */
const SENTENCE = 'No session is known'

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

describe('「没有会话」这句话', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(CONTRACT), '契约不见了，这条门禁正在空跑').toBe(true)
    expect(
      fs.readFileSync(CONTRACT, 'utf8'),
      '契约里没有那句话了，所以这一层没有地方说它',
    ).toContain(SENTENCE)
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
        '一句话只说一次——说十六遍的那一遍，早晚会跟别的走岔。',
      ].join('\n'),
    ).toEqual([{ file: path.relative(repoRoot, CONTRACT), times: 1 }])
  })

  it('这句话说出是哪一次会话', () => {
    // The sentence that names the thing is worth more than the one that does
    // not: a client that is told which conversation went missing can say so.
    const error = new SessionNotFoundError('ses_abc')

    expect(error.message).toBe(`${SENTENCE} under "ses_abc"`)
    expect(error.message).toContain('ses_abc')
  })

  it('这一层的门不许自己写那句话', () => {
    // The layer's doors answer in the versioned dialect, and they say the
    // sentence by throwing the error that means it. A door that writes the
    // sentence out is a door that will write it differently one day.
    const offenders: string[] = []
    for (const file of sourceFiles(path.join(SRC, 'routes'))) {
      if (fs.readFileSync(file, 'utf8').includes(SENTENCE)) {
        offenders.push(path.relative(repoRoot, file))
      }
    }

    expect(
      offenders,
      [
        `这些门自己写了那句话：${offenders.join(', ')}`,
        '这一层要说的那句话，住在那个说它的错里。',
      ].join('\n'),
    ).toEqual([])
  })
})
