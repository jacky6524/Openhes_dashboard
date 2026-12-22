import { useLayoutEffect, useRef, useState } from 'react'
import type { Health } from '@/data/commandCenter'
import { RADIAL_COLORS } from './ccTheme'

type Tiers = Record<Health, boolean>
const EASE = 'cubic-bezier(.2, 0, 0, 1)'

/**
 * 連線分級篩選：一開始就展開五個選項（可複選），點「連線分級」可把圓點疊成一顆按鈕收合。
 * 圓點的移動用 FLIP（只動 transform），展開途中再點也能從當下位置接續。
 */
export function TierFilter({ tiers, options, onChange }: { tiers: Tiers; options: [Health, string][]; onChange: (tiers: Tiers) => void }) {
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const from = useRef<Map<string, DOMRect> | null>(null)
  const [open, setOpen] = useState(true)
  const dots = () => [...(root.current?.querySelectorAll<HTMLElement>('[data-tier]') ?? [])]

  const toggle = (next: boolean) => {
    from.current = new Map(dots().map((el) => [el.dataset.tier!, el.getBoundingClientRect()]))
    setOpen(next)
  }

  useLayoutEffect(() => {
    const before = from.current
    from.current = null
    if (!before || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    for (const el of dots()) {
      const a = before.get(el.dataset.tier!), b = el.getBoundingClientRect()
      if (a) el.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: open ? 240 : 180, easing: EASE })
    }
  }, [open])

  const dot = (h: Health) => <i data-tier={h} data-off={!tiers[h] || undefined} style={{ color: RADIAL_COLORS[h] }} />
  const hidden = options.filter(([h]) => !tiers[h]).length

  return (
    <div ref={root} className="tier-filter" data-open={open} role="group" aria-label="連線分級篩選"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.preventDefault(); e.stopPropagation()
        toggle(false); trigger.current?.focus()
      }}>
      <button ref={trigger} type="button" className="tier-trigger" aria-expanded={open} onClick={() => toggle(!open)}
        aria-label={`連線分級${hidden ? `，已隱藏 ${hidden} 項` : ''}`}>
        <span className="ops-sec-title">連線分級</span>
        {!open && <span className="tier-stack" aria-hidden="true">{options.map(([h]) => <span key={h}>{dot(h)}</span>)}</span>}
      </button>
      {open && options.map(([h, name]) => (
        <button key={h} type="button" className="tier-option" aria-pressed={tiers[h]} onClick={() => onChange({ ...tiers, [h]: !tiers[h] })}>
          {dot(h)}<span>{name}</span>
        </button>
      ))}
    </div>
  )
}
