<script setup lang="ts" generic="T">
import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'
import { useVirtualScroll } from '../core/useVirtualScroll'
import { normalizeScrollLeft } from '../utils/normalizeScrollLeft'
import { measuredBoxSize } from '../utils/measuredBoxSize'

// aria-rowcount/aria-rowindex are only valid on grid/table-family roles per
// WAI-ARIA — not on the default containerRole:'list'/itemRole:'listitem'.
// Emitting them there is an invalid role/attribute pairing, not just a
// "role !== 'none'" question.
const ROW_COUNT_ROLES = new Set(['grid', 'table', 'treegrid'])
const ROW_INDEX_ROLES = new Set(['row', 'gridcell', 'cell', 'columnheader', 'rowheader'])

const props = withDefaults(
  defineProps<{
    items: T[]
    keyField?: string
    /** Estimated item size along the scroll axis (height, or width when `horizontal` is set). */
    estimatedItemSize?: number | ((item: T, index: number) => number)
    overscan?: number
    minHeight?: number
    /** Minimum content width along the scroll axis when `horizontal` is set. */
    minWidth?: number
    /** External scroll container. Mutually exclusive with pageMode. */
    scrollElement?: HTMLElement | null
    /** Use window as scroll container (page-mode). Not supported together with `horizontal`. */
    pageMode?: boolean
    isLoading?: boolean
    /** Save/restore scroll position across mounts via sessionStorage. */
    restoreKey?: string
    ssrPreloadCount?: number
    /**
     * Reuse DOM nodes instead of unmounting them when items scroll out of view.
     * Improves scroll performance for heavy row content at the cost of disabling
     * item-keyed transitions/animations.
     */
    recyclePool?: boolean
    /** Apply a CSS blur while scrolling fast, clearing once scrolling settles. Off by default. */
    motionBlur?: boolean
    /**
     * Virtualize horizontally (scrollLeft/clientWidth) instead of vertically. RTL-safe.
     * Fixed at mount, like `pageMode` — bind a `:key` to this value if you need to switch
     * axes at runtime, so the component remounts instead of leaving the old axis wired up.
     */
    horizontal?: boolean
    /**
     * ARIA role for the scroll container. Set to `'none'` when a wrapping component
     * (e.g. a combobox listbox) already owns the semantic role, so this element is
     * removed from the accessibility tree instead of nesting one role inside another.
     */
    containerRole?: string
    /**
     * ARIA role for each row wrapper. Set to `'none'` when the slot content itself
     * renders the row's real role (e.g. `treeitem`, `option`), so the wrapper doesn't
     * produce an invalid nested-role accessibility tree.
     */
    itemRole?: string
  }>(),
  {
    keyField: 'id',
    estimatedItemSize: 50,
    overscan: 3,
    minHeight: 0,
    minWidth: 0,
    scrollElement: null,
    pageMode: false,
    isLoading: false,
    ssrPreloadCount: 20,
    recyclePool: false,
    motionBlur: false,
    horizontal: false,
    containerRole: 'list',
    itemRole: 'listitem',
  },
)

const emit = defineEmits<{
  scroll: [event: Event]
  'visible-range-change': [range: { start: number; end: number }]
}>()

const containerRef = ref<HTMLElement | null>(null)
const isSSR = typeof window === 'undefined'

// Wrap item-based estimatedItemSize function to index-based for useVirtualScroll
const estimatedSizeArg = computed(() => {
  const es = props.estimatedItemSize
  if (typeof es === 'function') {
    return (index: number) => {
      const item = props.items[index]
      return item != null ? (es as (item: T, index: number) => number)(item, index) : 50
    }
  }
  return es ?? 50
})

const itemCountRef = computed(() => props.items.length) as Ref<number>

function getScrollEl(): HTMLElement | null {
  if (props.pageMode) return containerRef.value
  if (props.scrollElement) return props.scrollElement
  return containerRef.value
}

const {
  visibleRange,
  totalHeight,
  offsetTop,
  scrollTo,
  scrollToOffset,
  measureItem,
  handleScroll,
  blurAmount,
} = useVirtualScroll({
  itemCount: itemCountRef,
  estimatedItemSize: estimatedSizeArg,
  overscan: props.overscan,
  getScrollElement: getScrollEl,
  pageMode: props.pageMode,
  horizontal: props.horizontal,
  motionBlur: computed(() => props.motionBlur),
})

// When an external scrollElement is provided it may be null on first render
// (Vue template refs are set after the DOM commit). Watch with flush:'post' so
// we re-attach the scroll listener once the element becomes available.
watch(
  () => props.scrollElement,
  (newEl, oldEl) => {
    if (!newEl) return
    // Remove listener that useVirtualScroll attached on mount to the previous
    // target (containerRef when oldEl was null, or oldEl itself otherwise).
    const prevEl = oldEl ?? containerRef.value
    prevEl?.removeEventListener('scroll', handleScroll)
    newEl.addEventListener('scroll', handleScroll, { passive: true })
    handleScroll()
    // Track viewport size changes on the external element so visible range
    // recalculates when the container grows/shrinks (useVirtualScroll's own
    // ResizeObserver only covers the element known at mount time).
    viewportRO?.disconnect()
    if (typeof ResizeObserver !== 'undefined') {
      viewportRO = new ResizeObserver(() => handleScroll())
      viewportRO.observe(newEl)
    }
  },
  { flush: 'post' },
)

defineExpose({ scrollTo, scrollToOffset, measureItem, getScrollElement: getScrollEl })

watch(visibleRange, (range) => emit('visible-range-change', range))

// SSR: first N rows with estimated heights
const ssrCount = computed(() =>
  isSSR ? Math.min(props.items.length, props.ssrPreloadCount) : props.items.length,
)

function rowStyle(offset: number): Record<string, string> {
  return props.horizontal
    ? { position: 'absolute', insetInlineStart: `${offset}px`, height: '100%' }
    : { position: 'absolute', top: `${offset}px`, width: '100%' }
}

const visibleItems = computed(() => {
  if (isSSR) {
    return props.items.slice(0, ssrCount.value).map((item, index) => {
      const es = props.estimatedItemSize
      const h = typeof es === 'function' ? es(item, index) : (es ?? 50)
      return { item, index, style: rowStyle(index * h) }
    })
  }

  const { start, end } = visibleRange.value
  const result = []
  for (let i = start; i <= end && i < props.items.length; i++) {
    result.push({ item: props.items[i], index: i, style: rowStyle(offsetTop(i)) })
  }
  return result
})

const containerStyle = computed(() =>
  props.horizontal
    ? {
        position: 'relative' as const,
        width: `${Math.max(totalHeight.value, props.minWidth)}px`,
        height: '100%',
        filter: blurAmount.value > 0 ? `blur(${blurAmount.value}px)` : undefined,
        transition: props.motionBlur ? 'filter 150ms ease-out' : undefined,
      }
    : {
        position: 'relative' as const,
        height: `${Math.max(totalHeight.value, props.minHeight)}px`,
        width: '100%',
        filter: blurAmount.value > 0 ? `blur(${blurAmount.value}px)` : undefined,
        transition: props.motionBlur ? 'filter 150ms ease-out' : undefined,
      },
)

// ResizeObserver — single instance for all visible rows
let resizeObserver: ResizeObserver | null = null
// Separate observer that watches the scroll container size (triggers visible range recalc)
let viewportRO: ResizeObserver | null = null
const rowElements = new Map<number, Element>()
// Reverse map: element → the item index it currently represents.
// Used to correctly clean up rowElements when recyclePool reuses a DOM node
// for a different item index.
const rowElementIndex = new WeakMap<Element, number>()

function setupResizeObserver(): void {
  if (isSSR || typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const el = entry.target as HTMLElement
      const indexStr = el.dataset['virtualIndex']
      if (indexStr == null) continue
      const size = measuredBoxSize(entry, props.horizontal ? 'inline' : 'block')
      if (size > 0) measureItem(parseInt(indexStr, 10), size)
    }
  })
}

function observeRow(el: Element, index: number): void {
  if (!resizeObserver) return
  // When recyclePool is on, the same DOM node may be reassigned to a different
  // item. Clean up the stale forward entry so the old index isn't orphaned.
  const prevIndex = rowElementIndex.get(el)
  if (prevIndex !== undefined && prevIndex !== index) {
    if (rowElements.get(prevIndex) === el) rowElements.delete(prevIndex)
  }
  const existing = rowElements.get(index)
  if (existing && existing !== el) resizeObserver.unobserve(existing)
  rowElementIndex.set(el, index)
  rowElements.set(index, el)
  resizeObserver.observe(el)
}

function unobserveRow(index: number): void {
  const el = rowElements.get(index)
  if (el) {
    if (resizeObserver) resizeObserver.unobserve(el)
    rowElementIndex.delete(el)
  }
  rowElements.delete(index)
}

// Scroll restoration
const RESTORE_PREFIX = 'vvsk:restore:'

function saveScroll(): void {
  if (!props.restoreKey || isSSR) return
  const el = props.pageMode ? null : getScrollEl()
  const pos = el
    ? props.horizontal
      ? normalizeScrollLeft(el)
      : el.scrollTop
    : props.pageMode
      ? window.scrollY
      : 0
  try {
    sessionStorage.setItem(RESTORE_PREFIX + props.restoreKey, String(pos))
  } catch {
    // sessionStorage may be blocked (private mode, etc.)
  }
}

function restoreScroll(): void {
  if (!props.restoreKey || isSSR) return
  try {
    const saved = sessionStorage.getItem(RESTORE_PREFIX + props.restoreKey)
    if (saved != null) scrollToOffset(parseFloat(saved))
  } catch {
    // ignore
  }
}

const emitScroll = (e: Event) => emit('scroll', e)

onMounted(() => {
  setupResizeObserver()
  if (!props.pageMode) {
    // getScrollEl() resolves to props.scrollElement when set — same target
    // useVirtualScroll's own listener uses — not always containerRef itself.
    const el = getScrollEl()
    el?.addEventListener('scroll', emitScroll, { passive: true })
    el?.addEventListener('scroll', saveScroll, { passive: true })
  } else {
    window.addEventListener('scroll', saveScroll, { passive: true })
  }
  // Restore after first paint so offsetTop values are ready
  requestAnimationFrame(restoreScroll)
})

// scrollElement can change after mount (see the watcher above) — keep the
// emit/restoreKey listeners in sync with whichever element is actually
// scrolling, same as useVirtualScroll's own handleScroll listener does.
watch(
  () => props.scrollElement,
  (newEl, oldEl) => {
    if (props.pageMode) return
    const prevEl = oldEl ?? containerRef.value
    prevEl?.removeEventListener('scroll', emitScroll)
    prevEl?.removeEventListener('scroll', saveScroll)
    const nextEl = newEl ?? containerRef.value
    nextEl?.addEventListener('scroll', emitScroll, { passive: true })
    nextEl?.addEventListener('scroll', saveScroll, { passive: true })
  },
)

onUnmounted(() => {
  resizeObserver?.disconnect()
  viewportRO?.disconnect()
  rowElements.clear()
  if (props.pageMode) {
    window.removeEventListener('scroll', saveScroll)
  } else {
    const el = getScrollEl()
    el?.removeEventListener('scroll', emitScroll)
    el?.removeEventListener('scroll', saveScroll)
  }
})

// Regression: VirtualTree passes keyField="node.id" (its rows are wrapper
// objects nesting the real domain node under `.node`) — a bare property
// lookup for a key literally named "node.id" always misses, silently
// falling back to `index` for every row. Resolve dot-separated paths so
// keyField works for nested item shapes, not just top-level fields.
function getItemKey(item: T, index: number): string | number {
  const field = props.keyField as string
  const val = field.includes('.')
    ? field
        .split('.')
        .reduce<unknown>(
          (acc, key) => (acc != null ? (acc as Record<string, unknown>)[key] : undefined),
          item,
        )
    : (item as Record<string, unknown>)[field]
  return val != null ? (val as string | number) : index
}
</script>

<template>
  <div
    ref="containerRef"
    class="vvsk-list"
    :style="
      pageMode || scrollElement
        ? { position: 'relative' }
        : horizontal
          ? { overflowX: 'auto', position: 'relative' }
          : { overflowY: 'auto', position: 'relative' }
    "
    :role="containerRole"
    :aria-rowcount="ROW_COUNT_ROLES.has(containerRole) ? items.length : undefined"
    :aria-busy="isLoading || undefined"
  >
    <!-- Skeleton: shown while list is empty AND loading -->
    <slot v-if="items.length === 0 && isLoading" name="skeleton">
      <div class="vvsk-list__skeleton" aria-hidden="true">
        <div v-for="i in ssrPreloadCount" :key="i" class="vvsk-list__skeleton-row" />
      </div>
    </slot>

    <template v-else>
      <div :style="containerStyle">
        <div
          v-for="({ item, index, style }, slotIdx) in visibleItems"
          :ref="(el) => el && observeRow(el as Element, index)"
          :key="recyclePool ? slotIdx : getItemKey(item, index)"
          :data-virtual-index="index"
          :style="style"
          :role="itemRole"
          :aria-rowindex="ROW_INDEX_ROLES.has(itemRole) ? index + 1 : undefined"
          @vue:unmounted="unobserveRow(index)"
        >
          <slot :item="item" :index="index" :style="style" />
        </div>
      </div>

      <slot v-if="items.length === 0" name="empty" />
      <slot v-if="isLoading" name="loading" />
    </template>
  </div>
</template>

<style scoped>
.vvsk-list__skeleton {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
}

.vvsk-list__skeleton-row {
  height: 48px;
  border-radius: 6px;
  background: linear-gradient(
    90deg,
    var(--vvsk-skeleton-base, #2a2d3e) 25%,
    var(--vvsk-skeleton-shine, #3a3d52) 50%,
    var(--vvsk-skeleton-base, #2a2d3e) 75%
  );
  background-size: 200% 100%;
  animation: vvsk-shimmer 1.4s infinite;
}

@keyframes vvsk-shimmer {
  0% {
    background-position: 200% 0;
  }

  100% {
    background-position: -200% 0;
  }
}
</style>
