/** Provider error classification used by bounded recovery. */
import { describe, expect, it } from 'vitest'
import { statedContextWindow } from '../src/transport.ts'

describe('stated context window', () => {
  it('reads the window a Messages refusal names', () => {
    expect(statedContextWindow(
      "This model's maximum context length is 262144 tokens. However, you requested 256000 output tokens"
      + ' and your prompt contains at least 6145 input tokens, for a total of at least 262145 tokens.',
    )).toBe(262_144)
  })

  it('reads thousands separators and Chinese wording', () => {
    expect(statedContextWindow('maximum context window: 128,000 tokens')).toBe(128_000)
    expect(statedContextWindow('上下文长度上限为 262144 tokens')).toBe(262_144)
  })

  it('ignores refusals that name no window', () => {
    expect(statedContextWindow('prompt is too long for this model')).toBeUndefined()
    expect(statedContextWindow('This model\'s maximum context length is exceeded')).toBeUndefined()
  })
})
