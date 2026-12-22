/**
 * AI Agent 的單軸氣泡圖：一排是一種連線狀態，由重要到不重要往下排；一個圓點是一個點。
 * 紅點大、綠點小；同一排裡斷線越多越大。點圓點突顯那一個，點排名突顯整排。
 */
import { useState } from 'react'
import type { Health } from '@/data/commandCenter'
import { CC, RADIAL_COLORS } from './ccTheme'

export interface Bubble { key: string; name: string; label: string; detail: string; health: Health; /** 0–1，斷線數量占比 */ weight: number; current?: boolean }
interface Focus { id: string; rows: { key: string; name: string }[] }
interface Props { bubbles: Bubble[]; labels: Record<Health, string>; focus: Focus | null; onFocus: (f: Focus | null) => void }

const W = 318, LEFT = 62, GAP = 7
/** 每種狀態的圓點半徑（最小、可再加大多少）、間距與最多行數 */
const ROW: Record<Health, { r: number; grow: number; pitch: number; line: number; max: number }> = {
  off: { r: 5.5, grow: 3, pitch: 18, line: 19, max: 3 },
  alert: { r: 5, grow: 3.5, pitch: 18, line: 19, max: 3 },
  warn: { r: 3, grow: 2, pitch: 12, line: 13, max: 2 },
  normal: { r: 1.5, grow: 0.8, pitch: 8.5, line: 10, max: 2 },
  none: { r: 1.3, grow: 0, pitch: 8.5, line: 10, max: 1 },
}
const ORDER: Health[] = ['off', 'alert', 'warn', 'normal', 'none']

export function OpsBubbleRows({ bubbles, labels, focus, onFocus }: Props) {
  const [hover, setHover] = useState<string | null>(null)
  const keys = focus && new Set(focus.rows.map((r) => r.key))
  let top = 14
  const rows = ORDER.flatMap((h) => {
    const list = bubbles.filter((b) => b.health === h)
    if (!list.length) return []
    const s = ROW[h], per = Math.floor((W - LEFT) / s.pitch), room = per * s.max
    // 放不下時留最後兩格寫「+N」，點排名仍會突顯整排
    const shown = list.length > room ? list.slice(0, room - Math.ceil(26 / s.pitch)) : list
    const lines = Math.ceil((list.length > room ? room : list.length) / per), y = top + Math.max(s.line, 16) / 2
    top += Math.max(16, s.line * lines) + GAP
    const dots = shown.map((b, i) => ({ b, x: LEFT + s.pitch * (i % per) + s.pitch / 2, y: y + Math.floor(i / per) * s.line, r: s.r + s.grow * Math.sqrt(b.weight) }))
    const at = shown.length
    return [{ h, list, dots, y, pitch: s.pitch, more: list.length - at, moreX: LEFT + s.pitch * (at % per) + 2, moreY: y + Math.floor(at / per) * s.line }]
  })
  const H = top - GAP + 4
  const pick = (id: string, list: Bubble[]) => onFocus(focus?.id === id ? null : { id, rows: list.map(({ key, name }) => ({ key, name })) })
  const tip = rows.flatMap((r) => r.dots).find((d) => d.b.key === (hover ?? (focus?.rows.length === 1 ? focus.rows[0].key : null)))

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="ops-ai-bubbles" role="group" aria-label="依連線狀態分排的氣泡圖">
      {rows.map(({ h, list, dots, y, pitch, more, moreX, moreY }, ri) => {
        const id = 'row:' + h, off = !!keys && !list.some((b) => keys.has(b.key))
        return (
          <g key={h}>
            <g className="ops-ai-row" role="button" tabIndex={0} aria-pressed={focus?.id === id} aria-label={`${labels[h]} ${list.length}`} opacity={off ? 0.3 : 1}
              onClick={() => pick(id, list)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id, list) } }}>
              <rect x={0} y={y - 10} width={LEFT - 4} height={20} fill="transparent" />
              <text x={0} y={y + 3.8} fontWeight={600}>{labels[h]}<tspan dx={4} className="cc-num" fontWeight={400}>{list.length}</tspan></text>
            </g>
            {dots.map(({ b, x, y: cy, r }) => (
              <g key={b.key} className="ops-ai-dot" opacity={keys && !keys.has(b.key) ? 0.16 : 1} onClick={() => pick(b.key, [b])}
                onMouseEnter={() => setHover(b.key)} onMouseLeave={() => setHover(null)}>
                <title>{`${b.name}・${b.detail}`}</title>
                <rect x={x - pitch / 2} y={cy - 8} width={pitch} height={16} fill="transparent" />
                {b.current && <circle cx={x} cy={cy} r={r + 2.5} fill="none" stroke={CC.hi} strokeWidth={1.6} />}
                <circle cx={x} cy={cy} r={r} fill={RADIAL_COLORS[h]} style={{ animationDelay: `${ri * 70}ms` }} />
              </g>
            ))}
            {more > 0 && <text x={moreX} y={moreY + 3.8} className="cc-num" opacity={off ? 0.3 : 1}>+{more}</text>}
          </g>
        )
      })}
      {tip && <text x={Math.max(LEFT + 20, Math.min(W - 26, tip.x))} y={tip.y - tip.r - 4} textAnchor="middle" fontWeight={700} pointerEvents="none">{tip.b.label}</text>}
    </svg>
  )
}
