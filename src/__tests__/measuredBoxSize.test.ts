import { describe, it, expect } from 'vitest'
import { measuredBoxSize } from '../utils/measuredBoxSize'

function entry(partial: {
  blockSize?: number
  inlineSize?: number
  width?: number
  height?: number
}): ResizeObserverEntry {
  const borderBoxSize =
    partial.blockSize != null || partial.inlineSize != null
      ? [{ blockSize: partial.blockSize ?? 0, inlineSize: partial.inlineSize ?? 0 }]
      : undefined
  return {
    borderBoxSize,
    contentRect: { width: partial.width ?? 0, height: partial.height ?? 0 },
  } as unknown as ResizeObserverEntry
}

describe('measuredBoxSize', () => {
  it('prefers borderBoxSize.blockSize over contentRect.height', () => {
    expect(measuredBoxSize(entry({ blockSize: 57, height: 56 }))).toBe(57)
  })

  it('reads inlineSize when axis is inline', () => {
    expect(measuredBoxSize(entry({ inlineSize: 320, width: 300 }), 'inline')).toBe(320)
  })

  it('falls back to contentRect when borderBoxSize is missing', () => {
    expect(measuredBoxSize(entry({ height: 48 }))).toBe(48)
    expect(measuredBoxSize(entry({ width: 200 }), 'inline')).toBe(200)
  })

  it('falls back to contentRect when borderBoxSize is zero', () => {
    expect(measuredBoxSize(entry({ blockSize: 0, height: 40 }))).toBe(40)
  })
})
