/** Tenant workspace model route derived from the console catalog. */

import type { TenantLlmRoute } from './tenant-runtime.ts'
import type { ChannelRecord, EnterpriseCatalog, ModelRecord } from './types.ts'

function usable(model: ModelRecord, channel: ChannelRecord | undefined): channel is ChannelRecord {
  return model.status === 'active' && channel !== undefined && channel.status === 'active'
}

/**
 * Pick the provider route a tenant workspace boots with.
 *
 * The route carries each model's context window because a provider listing
 * need not declare one: without it the adapter assumes a far larger window
 * than the provider grants and budgets an output cap that overflows every
 * request. Channels are ordered by priority, so the highest-priority channel
 * that still serves an active model wins; models keep catalog order and the
 * first one becomes the tenant default.
 * @param catalog - current enterprise catalog snapshot.
 * @returns the route to write into each tenant's runtime patch, if the
 *   catalog holds at least one active model on an active channel.
 */
export function tenantLlmRoute(catalog: Readonly<EnterpriseCatalog>): TenantLlmRoute | undefined {
  const channels = new Map(catalog.channels.map(channel => [channel.id, channel]))
  const served = catalog.models.flatMap((model) => {
    const channel = channels.get(model.channelId)
    return usable(model, channel) ? [{ model, channel }] : []
  })
  const channel = served
    .map(entry => entry.channel)
    .sort((left, right) => left.priority - right.priority)[0]
  if (channel === undefined) return undefined
  const models = served
    .filter(entry => entry.channel.id === channel.id)
    .map(({ model }) => ({ id: model.name, name: model.displayName || model.name, contextWindow: model.contextWindow }))
  if (models.length === 0) return undefined
  return { baseURL: channel.baseUrl, models }
}
