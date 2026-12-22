import { spawnSync } from 'child_process'
import { mkdirSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'

/**
 * The provider SDK the mock provider names.
 *
 * OpenCode installs it at runtime, into the configuration directory, and it
 * says nothing while it does. On a cold package cache that install takes
 * minutes - so the run looked like a hang: the child printed nothing, the
 * test killed it at ninety seconds, and the failure said nothing about what
 * those ninety seconds had been spent on.
 */
export const MOCK_PROVIDER_PACKAGE = '@ai-sdk/openai-compatible'

/**
 * Where the package cache lives.
 *
 * It has to be somewhere that outlives the run, or every run pays for the
 * install again. `HOME` is not it: the test points `HOME` at a fresh
 * temporary directory, so a cache under it would be cold every time - and a
 * cache that is cold every time is a test that is a coin toss.
 */
export function providerCacheDir(): string {
  return (
    process.env.OCM_OPENCODE_TEST_CACHE ?? path.join(os.homedir(), '.cache', 'ocm-opencode-test')
  )
}

/** How long the install may take: it is a download and a native build or two. */
export const PROVIDER_INSTALL_TIMEOUT_MS = 600_000

/**
 * Install the provider SDK, out loud, before anything depends on it.
 *
 * Two things come out of it. The work gets its own budget and its own error -
 * "the SDK could not be fetched" says what happened, where a child that is
 * killed at ninety seconds says nothing. And it fills a package cache the
 * binary then reads, so the binary's own install is a cache hit: the second
 * run of the day does not pay for the first one's downloads.
 */
export function installProviderSdk(): { ok: boolean; detail: string } {
  const cache = providerCacheDir()
  const seed = path.join(cache, 'seed')
  try {
    mkdirSync(seed, { recursive: true })
    writeFileSync(
      path.join(seed, 'package.json'),
      JSON.stringify({ name: 'ocm-opencode-provider-seed', private: true }),
      'utf8',
    )
  } catch (error) {
    return { ok: false, detail: `the package cache directory could not be prepared: ${String(error)}` }
  }

  const result = spawnSync('bun', ['add', MOCK_PROVIDER_PACKAGE], {
    cwd: seed,
    encoding: 'utf8',
    timeout: PROVIDER_INSTALL_TIMEOUT_MS,
    env: { ...process.env, BUN_INSTALL_CACHE_DIR: cache },
  })

  if (result.error) {
    return { ok: false, detail: `bun could not be run: ${result.error.message}` }
  }
  if (result.status !== 0) {
    return {
      ok: false,
      detail: [
        `bun add ${MOCK_PROVIDER_PACKAGE} exited with ${result.status}`,
        result.stderr ? `--- stderr ---\n${result.stderr}` : '',
        result.stdout ? `--- stdout ---\n${result.stdout}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    }
  }

  return { ok: true, detail: result.stdout ?? '' }
}

/**
 * Running this file installs the SDK and stops.
 *
 * The CI job does that before the suite starts, so the install is a step with
 * its own log and its own budget - rather than something a test discovers by
 * timing out, and rather than a download that runs beside the rest of the
 * suite and makes an unrelated slow test look slow.
 */
function isRunDirectly(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  return entry.replace(/\\/g, '/').endsWith('/helpers/provider-sdk.ts')
}

if (isRunDirectly()) {
  const installed = installProviderSdk()
  if (!installed.ok) {
    console.error(installed.detail)
    process.exit(1)
  }
  process.stdout.write(`installed ${MOCK_PROVIDER_PACKAGE} into ${providerCacheDir()}\n`)
}
