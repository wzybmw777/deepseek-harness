/** Shared enterprise plugin installation used by every tenant profile. */

import { spawn } from 'node:child_process'
import type { Dirent } from 'node:fs'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, realpath, symlink, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const OUTPUT_LIMIT_BYTES = 65_536
const INSTALL_TIMEOUT_MS = 10 * 60_000
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u
const VERSION = /^[A-Za-z0-9._^~*<>=|+-]+$/u
const FRAMEWORK_SCOPE = '@deepseek-ai'
const VENDOR_PACKAGES = ['cordis', 'cosmokit', 'schemastery'] as const
const WORKSPACE_SCAN_DEPTH = 4

/** Registry package requested by an enterprise administrator. */
export interface EnterprisePluginSpec {
  readonly name: string
  readonly spec: string
}

/** Installed enterprise bundle metadata returned to the administration UI. */
export interface InstalledEnterprisePlugin {
  readonly packageName: string
  readonly spec: string
  readonly version?: string
  readonly description: string
}

/** Package operations the enterprise plugin API needs. */
export interface EnterprisePluginInstaller {
  install(spec: string): Promise<InstalledEnterprisePlugin>
  remove(packageName: string): Promise<void>
}

interface InstalledManifest {
  name?: unknown
  version?: unknown
  description?: unknown
  dsh?: { bundle?: unknown }
}

/**
 * Parse a registry package name with an optional exact version or tag.
 * @param value - administrator-entered package specification.
 * @returns the package name and the normalized pnpm argument.
 */
export function parseEnterprisePluginSpec(value: string): EnterprisePluginSpec {
  const spec = value.trim()
  if (spec === '' || spec.length > 300 || spec.startsWith('-') || /\s/u.test(spec)) {
    throw new Error('请输入 npm 包名或包名@版本')
  }
  const separator = spec.startsWith('@') ? spec.indexOf('@', 1) : spec.indexOf('@')
  const name = separator === -1 ? spec : spec.slice(0, separator)
  const version = separator === -1 ? '' : spec.slice(separator + 1)
  if (!PACKAGE_NAME.test(name) || (separator !== -1 && !VERSION.test(version))) {
    throw new Error('请输入 npm 包名或包名@版本')
  }
  return { name, spec }
}

function pnpmInvocation(sourceRoot: string, args: readonly string[]): { command: string; args: string[] } {
  const entry = process.env.npm_execpath
  if (entry !== undefined && /\.(?:c?js|mjs)$/u.test(entry) && existsSync(entry)) {
    return { command: process.execPath, args: [entry, ...args] }
  }
  const bundled = join(sourceRoot, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
  if (existsSync(bundled)) return { command: process.execPath, args: [bundled, ...args] }
  return { command: 'pnpm', args: [...args] }
}

function run(command: string, args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    let settled = false
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (error === undefined) resolve(output)
      else reject(error)
    }
    const append = (chunk: string): void => { output = (output + chunk).slice(-OUTPUT_LIMIT_BYTES) }
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)
    const timeout = setTimeout(() => {
      child.kill('SIGKILL')
      finish(new Error('插件安装超时，请稍后重试'))
    }, INSTALL_TIMEOUT_MS)
    child.once('error', (error) => { finish(new Error(`无法运行 pnpm：${error.message}`)) })
    child.once('close', (code, signal) => {
      if (code === 0) {
        finish()
        return
      }
      const detail = output.trim()
      finish(new Error(`插件安装失败（${signal ?? String(code)}）${detail === '' ? '' : `：${detail}`}`))
    })
  })
}

async function listDirectory(path: string): Promise<Dirent[]> {
  try {
    return await readdir(path, { withFileTypes: true })
  } catch {
    return []
  }
}

async function readPackageName(root: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { name?: unknown }
    return typeof manifest.name === 'string' ? manifest.name : undefined
  } catch {
    return undefined
  }
}

/**
 * Collect every `@deepseek-ai/*` package this checkout builds.
 *
 * The published plugin dependencies expect the harness framework packages as
 * peers, and some of them (`dsh-session`, `dsh-scope`, …) only exist as
 * workspace packages, never inside `node_modules/@deepseek-ai`.
 */
async function workspaceFrameworkPackages(sourceRoot: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const visit = async (directory: string, depth: number): Promise<void> => {
    for (const entry of await listDirectory(directory)) {
      const skip = !entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules'
        || entry.name === 'lib' || entry.name === 'dist'
      if (skip) continue
      const packageRoot = join(directory, entry.name)
      const name = await readPackageName(packageRoot)
      if (name !== undefined && name.startsWith(`${FRAMEWORK_SCOPE}/`)) found.set(name, packageRoot)
      if (depth < WORKSPACE_SCAN_DEPTH) await visit(packageRoot, depth + 1)
    }
  }
  await visit(join(sourceRoot, 'packages'), 0)
  return found
}

async function installLink(directory: string, packageName: string, source: string): Promise<boolean> {
  const destination = join(directory, packageName.slice(FRAMEWORK_SCOPE.length + 1))
  let existing: Awaited<ReturnType<typeof lstat>> | undefined
  try {
    existing = await lstat(destination)
  } catch {
    existing = undefined
  }
  // A real directory here belongs to pnpm's own dependency tree; leave it alone.
  if (existing !== undefined && !existing.isSymbolicLink()) return false
  const resolvedSource = await realpath(source)
  if (existing !== undefined) {
    const resolvedDestination = await realpath(destination).catch(() => undefined)
    if (resolvedDestination === resolvedSource) return false
    await unlink(destination)
  }
  await symlink(resolvedSource, destination, 'dir')
  return true
}

/**
 * Link the checkout's framework packages into a shared plugin store.
 *
 * pnpm prunes packages that its own lockfile does not list, so this must run
 * after every install and removal, not once at bootstrap. The links make the
 * store self-sufficient for plugins that import `@deepseek-ai/*` peers at
 * runtime; without them Cordis skips the plugin entry with
 * "1 entry did not activate".
 *
 * @param root - private directory containing the shared package project.
 * @param sourceRoot - checkout holding the framework packages.
 * @returns how many links were created or repaired.
 */
export async function linkFrameworkPackages(root: string, sourceRoot: string): Promise<number> {
  const wanted = await workspaceFrameworkPackages(sourceRoot)
  const installedScope = join(sourceRoot, 'node_modules', FRAMEWORK_SCOPE)
  for (const entry of await listDirectory(installedScope)) {
    if (entry.name.startsWith('.')) continue
    wanted.set(`${FRAMEWORK_SCOPE}/${entry.name}`, join(installedScope, entry.name))
  }
  for (const name of VENDOR_PACKAGES) {
    const directory = join(sourceRoot, 'vendor', name)
    if (existsSync(join(directory, 'package.json'))) wanted.set(`${FRAMEWORK_SCOPE}/${name}`, directory)
  }
  const scopeDirectory = join(root, 'node_modules', FRAMEWORK_SCOPE)
  await mkdir(scopeDirectory, { recursive: true })
  let linked = 0
  for (const [name, source] of wanted) {
    if (await installLink(scopeDirectory, name, source)) linked += 1
  }
  return linked
}

/** Install one shared package tree that tenant profiles link into read-only mounts. */
export class SharedEnterprisePluginInstaller implements EnterprisePluginInstaller {
  private queue: Promise<void> = Promise.resolve()

  /**
   * @param root - private directory containing the shared package project.
   * @param sourceRoot - checkout holding the bundled pnpm executable.
   */
  constructor(
    private readonly root: string,
    private readonly sourceRoot: string,
  ) {}

  install(value: string): Promise<InstalledEnterprisePlugin> {
    return this.serialized(async () => {
      const parsed = parseEnterprisePluginSpec(value)
      await this.ensureRoot()
      const invocation = pnpmInvocation(this.sourceRoot, ['add', parsed.spec, '--save-exact'])
      await run(invocation.command, invocation.args, this.root)
      await this.relink(`已安装 ${parsed.name}，但无法链接框架依赖`)
      let manifest: InstalledManifest
      try {
        manifest = JSON.parse(await readFile(join(this.root, 'node_modules', parsed.name, 'package.json'), 'utf8')) as InstalledManifest
      } catch (error) {
        throw new Error(`已安装 ${parsed.name}，但无法读取其 package.json：${error instanceof Error ? error.message : String(error)}`)
      }
      if (manifest.dsh?.bundle === undefined) {
        await this.removeNow(parsed.name)
        throw new Error('该 npm 包不是 DSH 插件包（缺少 dsh.bundle）')
      }
      return {
        packageName: parsed.name,
        spec: parsed.spec,
        ...(typeof manifest.version === 'string' ? { version: manifest.version } : {}),
        description: typeof manifest.description === 'string' ? manifest.description : '',
      }
    })
  }

  remove(packageName: string): Promise<void> {
    return this.serialized(async () => { await this.removeNow(packageName) })
  }

  /** Repair the store's framework links for plugins installed before this fix. */
  ensureFrameworkLinks(): Promise<void> {
    return this.serialized(async () => { await this.relink('无法链接框架依赖') })
  }

  private async ensureRoot(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 })
    const manifest = join(this.root, 'package.json')
    if (!existsSync(manifest)) {
      await writeFile(manifest, `${JSON.stringify({ name: 'dsh-enterprise-plugins', private: true }, null, 2)}\n`, { mode: 0o600 })
    }
  }

  private async relink(message: string): Promise<void> {
    // `package.json` marks a store that at least one install has initialised.
    if (!existsSync(join(this.root, 'package.json'))) return
    try {
      await linkFrameworkPackages(this.root, this.sourceRoot)
    } catch (error) {
      throw new Error(`${message}：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async removeNow(packageName: string): Promise<void> {
    if (!PACKAGE_NAME.test(packageName)) throw new Error('插件包名无效')
    if (!existsSync(join(this.root, 'node_modules', packageName))) return
    const invocation = pnpmInvocation(this.sourceRoot, ['remove', packageName])
    await run(invocation.command, invocation.args, this.root)
    await this.relink(`已卸载 ${packageName}，但无法重建框架依赖链接`)
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation)
    this.queue = next.then(() => undefined, () => undefined)
    return next
  }
}
