import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react'
import './commandMenus.css'

const ITEM = '[data-menu-item]:not(:disabled)'

export function SlidingMenu({ children, label, className = '', hoverOnly = false, id }: {
  children: ReactNode
  label?: string
  className?: string
  hoverOnly?: boolean
  id?: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const hovered = useRef<HTMLElement | null>(null)
  const keyboard = useRef<HTMLElement | null>(null)
  const previous = useRef<HTMLElement | null>(null)

  const sync = useCallback(() => {
    const parent = root.current, track = pill.current
    if (!parent || !track) return
    const inGroup = (item: HTMLElement | null) => item && parent.contains(item) ? item : null
    const selected = parent.querySelector<HTMLElement>('[data-menu-item][data-menu-current="true"]')
      ?? (hoverOnly ? null : parent.querySelector<HTMLElement>('[data-menu-item][aria-pressed="true"]'))
    const target = inGroup(hovered.current) ?? inGroup(keyboard.current) ?? selected
    if (previous.current !== target) {
      previous.current?.removeAttribute('data-menu-highlight')
      target?.setAttribute('data-menu-highlight', '')
      previous.current = target
    }
    track.dataset.visible = String(!!target)
    if (!target) return
    const bounds = parent.getBoundingClientRect()
    const item = target.getBoundingClientRect()
    track.style.transform = `translate3d(${item.left - bounds.left - parent.clientLeft + parent.scrollLeft}px, ${item.top - bounds.top - parent.clientTop + parent.scrollTop}px, 0)`
    track.style.width = `${item.width}px`
    track.style.height = `${item.height}px`
  }, [hoverOnly])

  useLayoutEffect(sync)
  useLayoutEffect(() => {
    if (!root.current) return
    const observer = new ResizeObserver(sync)
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [sync])

  return (
    <div ref={root} id={id} role={label ? 'group' : undefined} aria-label={label} className={`cc-slider ${className}`}
      onPointerOver={(e) => {
        if (e.pointerType === 'touch' || !(e.target instanceof Element)) return
        const item = e.target.closest<HTMLElement>(ITEM)
        if (hovered.current !== item) { hovered.current = item; sync() }
      }}
      onPointerLeave={() => { hovered.current = null; sync() }}
      onFocusCapture={(e) => {
        const item = e.target.closest<HTMLElement>(ITEM)
        keyboard.current = e.target.matches(':focus-visible') ? item : null
        if (keyboard.current) hovered.current = null
        sync()
      }}
      onBlurCapture={() => { keyboard.current = null; sync() }}>
      <span className="cc-slider-pill" ref={pill} aria-hidden="true" />
      {children}
    </div>
  )
}
