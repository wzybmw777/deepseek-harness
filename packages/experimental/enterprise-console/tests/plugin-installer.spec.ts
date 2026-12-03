import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SharedEnterprisePluginInstaller, linkFrameworkPackages } from '../src/plugin-installer.ts'

const roots: string[] = []

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-plugin-links-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function writePackage(directory: string, name: string): Promise<void> {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'package.json'), `${JSON.stringify({ name })}\n`)
}

/** A checkout shaped like the harness source tree. */
async function fakeCheckout(): Promise<string> {
  const source = await temporaryRoot()
  await writePackage(join(source, 'node_modules', '@deepseek-ai', 'dsh-tools'), '@deepseek-ai/dsh-tools')
  await writePackage(join(source, 'packages', 'core', 'session'), '@deepseek-ai/dsh-session')
  await writePackage(join(source, 'packages', 'util', 'values'), '@deepseek-ai/dsh-util-values')
  await writePackage(join(source, 'vendor', 'cordis'), '@deepseek-ai/cordis')
  await writePackage(join(source, 'vendor', 'schemastery'), '@deepseek-ai/schemastery')
  await writePackage(join(source, 'vendor', 'cosmokit'), '@deepseek-ai/cosmokit')
  return source
}

function scopeDirectory(store: string): string {
  return join(store, 'node_modules', '@deepseek-ai')
}

function linkAt(store: string, name: string): string {
  return join(scopeDirectory(store), name)
}

async function expectLink(store: string, name: string, target: string): Promise<void> {
  const resolved = await realpath(linkAt(store, name))
  expect(resolved).toBe(await realpath(target))
}

describe('enterprise plugin framework links', () => {
  it('links installed and workspace framework packages into an empty store', async () => {
    const store = await temporaryRoot()
    const source = await fakeCheckout()

    const linked = await linkFrameworkPackages(store, source)

    expect(linked).toBe(6)
    await expectLink(store, 'dsh-tools', join(source, 'node_modules', '@deepseek-ai', 'dsh-tools'))
    await expectLink(store, 'dsh-session', join(source, 'packages', 'core', 'session'))
    await expectLink(store, 'dsh-util-values', join(source, 'packages', 'util', 'values'))
    await expectLink(store, 'cordis', join(source, 'vendor', 'cordis'))
    await expectLink(store, 'schemastery', join(source, 'vendor', 'schemastery'))
    expect(await readlink(linkAt(store, 'cosmokit'))).toContain(join('vendor', 'cosmokit'))
  })

  it('rebuilds links that pnpm pruned during a later install', async () => {
    const store = await temporaryRoot()
    const source = await fakeCheckout()
    await linkFrameworkPackages(store, source)

    await rm(scopeDirectory(store), { recursive: true, force: true })

    expect(await linkFrameworkPackages(store, source)).toBe(6)
    await expectLink(store, 'dsh-session', join(source, 'packages', 'core', 'session'))
  })

  it('replaces a link that points at a stale checkout', async () => {
    const store = await temporaryRoot()
    const source = await fakeCheckout()
    const stale = await temporaryRoot()
    await mkdir(scopeDirectory(store), { recursive: true })
    await symlink(stale, linkAt(store, 'dsh-tools'), 'dir')

    await linkFrameworkPackages(store, source)

    await expectLink(store, 'dsh-tools', join(source, 'node_modules', '@deepseek-ai', 'dsh-tools'))
  })

  it('keeps a real dependency directory that pnpm installed', async () => {
    const store = await temporaryRoot()
    const source = await fakeCheckout()
    await writePackage(linkAt(store, 'dsh-tools'), 'something-else')

    await linkFrameworkPackages(store, source)

    const stats = await lstat(linkAt(store, 'dsh-tools'))
    expect(stats.isDirectory()).toBe(true)
    expect(stats.isSymbolicLink()).toBe(false)
    expect(await readlink(linkAt(store, 'dsh-session'))).toContain('packages')
  })

  it('prefers the vendored framework packages over workspace copies', async () => {
    const store = await temporaryRoot()
    const source = await fakeCheckout()
    await writePackage(join(source, 'packages', 'vendor', 'schemastery'), '@deepseek-ai/schemastery')

    await linkFrameworkPackages(store, source)

    await expectLink(store, 'schemastery', join(source, 'vendor', 'schemastery'))
  })

  it('repairs an existing store at console startup', async () => {
    const store = await temporaryRoot()
    const source = await fakeCheckout()
    await mkdir(join(store, 'node_modules'), { recursive: true })
    await writeFile(join(store, 'package.json'), '{"name":"dsh-enterprise-plugins","private":true}\n')

    await new SharedEnterprisePluginInstaller(store, source).ensureFrameworkLinks()

    await expectLink(store, 'cordis', join(source, 'vendor', 'cordis'))
    await expectLink(store, 'dsh-session', join(source, 'packages', 'core', 'session'))
  })

  it('does not create a store that was never initialised', async () => {
    const store = await temporaryRoot()
    const source = await fakeCheckout()

    await new SharedEnterprisePluginInstaller(store, source).ensureFrameworkLinks()

    expect(existsSync(join(store, 'node_modules'))).toBe(false)
  })
})
