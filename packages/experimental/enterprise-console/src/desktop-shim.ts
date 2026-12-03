/** Seed each tenant's `cua-driver` shim so its agent can reach the member's desktop. */

import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Settings a tenant driver shim needs before it can call the desktop bridge. */
export interface DesktopShimConfig {
  /** Absolute URL of the bridge's exec endpoint. */
  readonly url: string
  /** Team key the bridge authenticates. */
  readonly team: string
  /** Per-team bearer token the bridge accepts. */
  readonly token: string
  /** Timeout applied to one relayed call, in milliseconds. */
  readonly timeoutMs?: number
}

/** Shell wrapper the Computer Use plugin resolves as `cua-driver`. */
const DRIVER_SHIM = `#!/bin/sh
exec /opt/node24/bin/node "$HOME/.local/lib/cua-bridge.mjs" "$@"
`

/** Relay that turns one driver call into an HTTP request to the console. */
const BRIDGE_SCRIPT = `#!/usr/bin/env node
// 客户端本地驱动桥：把一次 cua-driver 调用转给控制台，由用户桌面的 Electron 壳执行。
// 配置：$HOME/.local/lib/cua-bridge.json { url, team, token, timeoutMs? }
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const home = process.env.HOME || homedir()
const configPath = join(home, '.local', 'lib', 'cua-bridge.json')
let config
try {
  config = JSON.parse(readFileSync(configPath, 'utf8'))
} catch (error) {
  console.error(\`cua-bridge: 无法读取 \${configPath}（\${error.message}）\`)
  process.exit(2)
}

const argv = process.argv.slice(2)
const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 65_000
const controller = new AbortController()
const timer = setTimeout(() => controller.abort(), timeoutMs)

try {
  const response = await fetch(config.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-bridge-team': String(config.team ?? ''),
      'x-bridge-token': String(config.token ?? ''),
    },
    body: JSON.stringify({ argv }),
    signal: controller.signal,
  })
  const text = await response.text()
  if (!response.ok) {
    console.error(\`cua-bridge: HTTP \${response.status} \${text.slice(0, 300)}\`)
    process.exit(1)
  }
  const result = JSON.parse(text)
  if (typeof result.stdout === 'string' && result.stdout !== '') process.stdout.write(result.stdout)
  if (typeof result.stderr === 'string' && result.stderr !== '') process.stderr.write(result.stderr)
  process.exit(Number.isInteger(result.code) ? result.code : 1)
} catch (error) {
  console.error(\`cua-bridge: \${error.name === 'AbortError' ? \`超时 \${timeoutMs}ms\` : error.message}\`)
  process.exit(1)
} finally {
  clearTimeout(timer)
}
`

/** Write a file only when its content would change, then set its mode. */
async function writeIfChanged(path: string, content: string, mode: number): Promise<void> {
  let current: string | undefined
  try {
    current = await readFile(path, 'utf8')
  } catch {
    current = undefined
  }
  if (current !== content) await writeFile(path, content, { mode })
  await chmod(path, mode)
}

/**
 * Write the driver shim, bridge relay and its per-team credentials into a home.
 *
 * The Computer Use plugin looks for `cua-driver` under `~/.local/bin` when PATH
 * does not carry it, so a tenant needs these files before its container starts.
 * Content is compared first, so an unchanged home is left untouched.
 *
 * @param home - tenant home directory that becomes the container's HOME.
 * @param config - bridge endpoint and credentials for this team.
 */
export async function seedDesktopShim(home: string, config: DesktopShimConfig): Promise<void> {
  const bin = join(home, '.local', 'bin')
  const lib = join(home, '.local', 'lib')
  await mkdir(bin, { recursive: true, mode: 0o700 })
  await mkdir(lib, { recursive: true, mode: 0o700 })
  await writeIfChanged(join(bin, 'cua-driver'), DRIVER_SHIM, 0o755)
  await writeIfChanged(join(lib, 'cua-bridge.mjs'), BRIDGE_SCRIPT, 0o755)
  await writeIfChanged(join(lib, 'cua-bridge.json'), `${JSON.stringify({
    url: config.url,
    team: config.team,
    token: config.token,
    timeoutMs: config.timeoutMs ?? 65_000,
  }, null, 2)}\n`, 0o600)
}
