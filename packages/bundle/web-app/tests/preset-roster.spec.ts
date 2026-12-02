/** Desktop ships only the standard Agent preset; Web keeps the full roster. */
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { expect, it, onTestFinished } from 'vitest'

const presetIds = ['standard', 'ptc', 'minimal', 'cordis'] as const
const rows = presetIds.flatMap(id => loadOverlayPatches(
  `preset-${id}`,
  fileURLToPath(new URL(`../presets/${id}.patch.yml`, import.meta.url)),
).flatMap(patch => patch.insert ?? []))

it.each(['web', 'desktop'] as const)('limits the shipped preset roster on %s', async (profile) => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('profileContext', {
    name: profile,
    dir: '/profile',
    patchPath: '/profile/cordis.patch.yml',
    installAnchor: '/profile/package.json',
    cwd: '/workspace',
    home: '/home',
    startedBundles: [],
    overlays: [],
    telemetryDisabledEnv: undefined,
  })
  ctx.baseUrl = 'file:///'
  await ctx.plugin(Loader).await()
  // Only the disabled expressions matter here; the declaration itself is inert.
  ctx.loader.builtins.preset = { apply() {} }
  await ctx.loader.root.update(rows.map(row => ({ ...row, name: 'cordis:preset' })))
  await ctx.loader.await()

  const enabled = presetIds.filter(id => !ctx.loader.resolve(`preset-${id}`).disabled)
  expect(enabled).toEqual(profile === 'desktop' ? ['standard'] : presetIds)
})
