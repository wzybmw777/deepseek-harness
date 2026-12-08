/** Tenant model route selection from the enterprise catalog. */
import { describe, expect, it } from 'vitest'
import { tenantLlmRoute } from '../src/tenant-llm.ts'
import type { ChannelRecord, EnterpriseCatalog, ModelRecord } from '../src/types.ts'

function channel(overrides: Partial<ChannelRecord> = {}): ChannelRecord {
  return {
    id: 'channel-a', name: 'Channel A', provider: 'deepseek', baseUrl: 'https://api.example.test',
    encryptedApiKey: 'sealed', wireProtocol: 'openai-chat', priority: 10, status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ...overrides,
  } as ChannelRecord
}

function model(overrides: Partial<ModelRecord> = {}): ModelRecord {
  return {
    id: 'model-a', name: 'deepseek-v4.1-flash-1017', displayName: 'Flash', channelId: 'channel-a',
    inputPricePerMillionCents: 100, outputPricePerMillionCents: 200, contextWindow: 262_144,
    capabilities: ['文本'], status: 'active', createdAt: '2026-01-01T00:00:00.000Z', ...overrides,
  } as ModelRecord
}

function catalog(channels: ChannelRecord[], models: ModelRecord[]): EnterpriseCatalog {
  return { version: 1, users: [], teams: [], roles: [], plans: [], orders: [], channels, models, plugins: [], settings: {} as never }
}

describe('tenant model route', () => {
  it('carries the catalog context window so the adapter can budget the output cap', () => {
    const route = tenantLlmRoute(catalog([channel()], [model(), model({ id: 'model-b', name: 'deepseek-reasoner', displayName: 'Reasoner', contextWindow: 128_000 })]))
    expect(route).toEqual({
      baseURL: 'https://api.example.test',
      models: [
        { id: 'deepseek-v4.1-flash-1017', name: 'Flash', contextWindow: 262_144 },
        { id: 'deepseek-reasoner', name: 'Reasoner', contextWindow: 128_000 },
      ],
    })
  })

  it('skips models whose channel is inactive and reports nothing when none is left', () => {
    expect(tenantLlmRoute(catalog([channel({ status: 'disabled' })], [model()]))).toBeUndefined()
    expect(tenantLlmRoute(catalog([channel()], [model({ status: 'disabled' })]))).toBeUndefined()
    expect(tenantLlmRoute(catalog([], []))).toBeUndefined()
  })

  it('serves the highest-priority channel that still has an active model', () => {
    const route = tenantLlmRoute(catalog(
      [channel({ id: 'channel-a', baseUrl: 'https://backup.example.test', priority: 20 }), channel({ id: 'channel-b', baseUrl: 'https://primary.example.test', priority: 5 })],
      [model(), model({ id: 'model-c', name: 'primary-model', displayName: 'Primary', channelId: 'channel-b' })],
    ))
    expect(route?.baseURL).toBe('https://primary.example.test')
    expect(route?.models.map(entry => entry.id)).toEqual(['primary-model'])
  })

  it('falls back to the wire id for the label when a display name is empty', () => {
    expect(tenantLlmRoute(catalog([channel()], [model({ displayName: '' })]))?.models[0])
      .toEqual({ id: 'deepseek-v4.1-flash-1017', name: 'deepseek-v4.1-flash-1017', contextWindow: 262_144 })
  })
})
