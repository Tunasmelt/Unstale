import { describe, expect, it } from 'vitest'

import { ClaimType } from './index.js'

describe('engine scaffold', () => {
  it('knows the 16 claim types (REQ-004, FEAT-002 adds dependency and envVar, FEAT-006 six unmeasured ones)', () => {
    expect(ClaimType.options).toHaveLength(16)
  })
})
