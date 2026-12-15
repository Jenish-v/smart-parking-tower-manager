import { createCommandId } from './commandId'

describe('command identifiers', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses the browser UUID generator when available', () => {
    const randomUUID = vi.fn(() => '184c7140-4902-48ef-ab17-3d5aef333d03')
    vi.stubGlobal('crypto', { randomUUID })
    expect(createCommandId()).toBe('184c7140-4902-48ef-ab17-3d5aef333d03')
    expect(randomUUID).toHaveBeenCalledOnce()
  })

  it('generates a version 4 UUID with secure randomness when randomUUID is unavailable', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(0xff))
    vi.stubGlobal('crypto', { getRandomValues })
    expect(createCommandId()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
    expect(getRandomValues).toHaveBeenCalledOnce()
  })
})
