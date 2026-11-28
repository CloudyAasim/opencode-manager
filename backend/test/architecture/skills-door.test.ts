import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { repoRoot } from '../helpers/repo-root'

const SRC = path.join(repoRoot, 'backend/src')
const LAYER = path.join(SRC, 'routes', 'bff', 'skills.ts')
const LAYER_INDEX = path.join(SRC, 'routes', 'bff', 'index.ts')
const SERVICE = path.join(SRC, 'services', 'skills.ts')
const ERRORS = path.join(SRC, 'utils', 'errors.ts')

/**
 * The skills family.
 *
 * The skills an agent can be given used to be six doors in the manager's own
 * shape: a bare array for the listing, a flat `{"error": "..."}` for
 * everything else, and - the worst of it - a status code that was read out of
 * the wording of the message, because the door had thrown away the typed
 * error the service had already thrown.
 *
 * So the family moved behind the layer, and these gates hold the shape it
 * moved into: one door, the layer's envelope, a status that comes from the
 * kind of failure, and two refusals that are two refusals.
 */
const DOOR = '/skills'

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

/**
 * The source without its comments.
 *
 * A gate that reads a file reads the words, and the words include the
 * sentences that remember why something is the way it is. Those sentences are
 * worth keeping - but a gate that turns red because a comment quoted the old
 * way of doing something is a gate that teaches people to stop writing down
 * why. So the shape of the code is what gets checked, and the comments are
 * left alone.
 */
function codeOf(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^[ \t]*\/\/.*$/gm, ' ')
}

describe('「技能」这一族', () => {
  it('门禁自己看得见东西', () => {
    expect(fs.existsSync(LAYER), '这一层的那扇门不见了，这条门禁正在空跑').toBe(true)
    expect(fs.existsSync(SERVICE), '服务不见了，这条门禁正在空跑').toBe(true)
    expect(sourceFiles(SRC).length, '一个源文件都没扫到，这条门禁正在空跑').toBeGreaterThan(50)
  })

  it('这一族只有一扇门', () => {
    // The manager used to answer for these itself, in its own shape, and the
    // browser asked it directly. Now the layer answers, and the manager's own
    // doors for them are gone: one family, one door.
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
        `manager 又挂起了技能这一族的门：${offenders.join(', ')}`,
        '这一族只有一扇门，在这一层。',
      ].join('\n'),
    ).toEqual([])

    const layerIndex = fs.readFileSync(LAYER_INDEX, 'utf8')
    expect(layerIndex, '这一层没有挂起这一族的门，那它就不存在。').toContain(`'${DOOR}'`)
  })

  it('这一层用这一层的信封说话', () => {
    // Every answer the layer gives is either the versioned envelope or bytes.
    // A JSON answer that is not in the envelope is the old dialect wearing the
    // new door - and the old dialect is the flat `{"error": "..."}`, which the
    // client has to learn twice.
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

  it('状态码来自失败的种类，不来自它的措辞', () => {
    // The old door read the message and looked for the words: "already
    // exists" meant 409, "404" meant 404, "not found" meant 404. So a sentence
    // that was reworded would have changed what the server said about it, and
    // a broken server whose message mentioned a missing file was a 404.
    //
    // The service already knew what had happened - it throws a typed error for
    // each kind - and the door threw that knowledge away.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const layerCode = codeOf(layer)

    expect(
      layerCode,
      '这一层还在按措辞猜状态码——那件事是服务的事。',
    ).not.toContain('matchErrorStatus')
    // The wording itself is not what is checked: a comment that remembers
    // what the old door did is worth keeping, and a gate that turns red over
    // a word in a sentence is a gate that teaches people to stop writing
    // down why. What is checked is the shape of the mistake - reading a
    // message and looking for a word in it.
    expect(
      layerCode,
      '这一层还在读消息里的字来猜状态码——那件事是服务的事。',
    ).not.toMatch(/\.\s*(message|msg)\s*\.\s*includes\s*\(/)
    expect(
      layerCode,
      '这一层还在读消息里的字来猜状态码——那件事是服务的事。',
    ).not.toMatch(/includes\s*\(\s*['"](already exists|not found|404)/)

    // And the door does not catch failures itself: it hands them to the one
    // place that knows what a kind of failure means, so the status comes from
    // the kind and not from the sentence.
    expect(
      layerCode,
      '这一层自己接住了失败，而不是交给那个知道失败种类的地方。',
    ).toMatch(/handle\(\s*c,\s*async\s*\(\)/)

    // And the kinds are typed, in one place, so the door can read them.
    const errors = fs.readFileSync(ERRORS, 'utf8')
    expect(errors, '「它不在」这件事没有自己的类型。').toContain('class SkillNotFoundError')
    expect(errors, '「它已经在了」这件事没有自己的类型。').toContain('class SkillAlreadyExistsError')
    expect(errors, '「它不在」没有说它是什么状态码。').toContain('extends NotFoundError')
    expect(errors, '「它已经在了」没有说它是什么状态码。').toContain('extends ConflictError')
  })

  it('两个拒绝分开说', () => {
    // "You did not say which scope" and "that scope does not exist" are two
    // different facts, and they used to be said with one sentence - so a
    // client could not tell a question without a subject from a wrong answer
    // to a question that was asked.
    const layer = fs.readFileSync(LAYER, 'utf8')

    expect(layer, '没说是哪一种的那句话不见了。').toContain('Name which scope: global or project')
    expect(layer, '说了但是错的那句话不见了。').toContain('The scope must be global or project')
  })

  it('这一族说「不在了」只说一句话', () => {
    // Every other family that came through here says "it is not there" in one
    // sentence of its own, and that sentence lives in exactly one place - so
    // a reader who meets two dialects on one page knows at once that
    // something is wrong. The skills family arrived with the manager's own
    // accent - a sentence about a skill and the scope it was looked for in -
    // so a person who read both on one page was reading two dialects of one
    // server.
    const errors = fs.readFileSync(ERRORS, 'utf8')
    const errorsCode = codeOf(errors)

    expect(errorsCode, '「技能不在了」没有用这一层的说法。').toContain(
      'No ${scope} skill is known under',
    )
    expect(errorsCode, '「技能已经在了」没有用这一层的说法。').toContain(
      'A ${scope} skill is already known under',
    )

    // And the word the old door used to look for is gone from the wording:
    // "not found" was the needle, so a door that read the wording again
    // would have found it waiting for it.
    expect(errorsCode, '措辞里还留着那句旧门要找的字。').not.toContain('not found in')
  })

  it('这一层不许认识任何一个具体的 agent', () => {
    // The layer is a layer for every backend: a client that has to change
    // when the backend changes has been bound to the backend. So the door
    // may not name one - where those skills actually live is the manager's
    // business, not the layer's.
    const layer = fs.readFileSync(LAYER, 'utf8')
    const AGENT_WORD = /(?<![\w-])opencode(?![\w-])/i

    expect(
      AGENT_WORD.test(layer),
      '这一层把某一个 agent 的名字写在了正文里——它得对所有后端说同一套话。',
    ).toBe(false)
  })
})
