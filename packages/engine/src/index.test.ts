import { describe, expect, it } from 'vitest'

import { ClaimType } from './index.js'

describe('engine scaffold', () => {
  it('knows the 10 claim types (REQ-004, FEAT-002 adds dependency and envVar)', () => {
    expect(ClaimType.options).toHaveLength(10)
  })
})
