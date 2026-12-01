/** Catalog metadata supports embedding callers without deployment normalization. */
import { expect, it } from 'vitest'
import { catalogModelInfo, modelInfo } from '../src/model-info.ts'
import { resolveAdapterOptions } from '../src/config.ts'

it('advertises a minimal model declaration as text input with its ID as the label', () => {
  expect(catalogModelInfo('deepseek-official', { id: 'embedded-model' })).toEqual({
    provider: 'deepseek-official', id: 'embedded-model', name: 'embedded-model', inputModalities: ['text'],
  })
})

it('advertises a listed badge beside the catalog entry', () => {
  const badge = { text: '1017', tone: 'info' } as const
  expect(catalogModelInfo('deepseek-official', { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' }, badge)).toEqual({
    provider: 'deepseek-official', id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', inputModalities: ['text'], badge,
  })
})

it('never advertises a default output cap larger than the model context window', () => {
  const narrow = resolveAdapterOptions({ models: [{ id: 'narrow', contextWindow: 32_000 }] })
  expect(modelInfo(narrow, 'deepseek-official', 'narrow')).toMatchObject({ context: { contextWindow: 32_000 }, defaultMaxTokens: 32_000 })
  // A window that still leaves room keeps the configured cap untouched.
  const roomy = resolveAdapterOptions({ models: [{ id: 'roomy', contextWindow: 262_144 }] })
  expect(modelInfo(roomy, 'deepseek-official', 'roomy').defaultMaxTokens).toBe(256_000)
})
