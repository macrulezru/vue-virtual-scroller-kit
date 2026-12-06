/**
 * Layout size of a ResizeObserver entry along the given axis, including padding
 * and border. `contentRect` is the content box only, so a 1px row border would
 * otherwise make every offset drift and neighbouring rows overlap.
 */
export function measuredBoxSize(
  entry: ResizeObserverEntry,
  axis: 'block' | 'inline' = 'block',
): number {
  const box = entry.borderBoxSize?.[0]
  if (box) {
    const value = axis === 'inline' ? box.inlineSize : box.blockSize
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  }
  const rect = entry.contentRect
  return axis === 'inline' ? rect.width : rect.height
}
