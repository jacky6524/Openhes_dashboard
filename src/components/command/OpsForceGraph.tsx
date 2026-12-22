/**
 * AI Agent 的力導向小圖：中間是目前這一點，周圍是它底下的點，圓點大小＝數量。
 * 拖動圓點時整張網會跟著拉扯、放開彈回；點一下突顯對應的點。
 */
import { useEffect, useRef, type PointerEvent as RPointerEvent } from 'react'
import type { Health } from '@/data/commandCenter'
import { CC, RADIAL_COLORS } from './ccTheme'

export interface GraphNode {
  id: string; label: string; detail: string; health: Health
  /** 0–1，圓點大小 */
  size: number
  /** 接在哪個節點上；沒有就接中心 */
  parent?: string
  /** 目前選到的點：加藍圈 */
  current?: boolean
  rows: { key: string; name: string }[]
}
interface Props { center: string; nodes: GraphNode[]; focus: { id: string; rows: { key: string }[] } | null; onFocus: (n: GraphNode | null) => void }

const W = 318, H = 144, CX = W / 2, CY = H / 2, CENTER_R = 14
type Side = 'left' | 'right' | 'below'
interface Body { x: number; y: number; vx: number; vy: number; ax: number; ay: number; r: number; side: Side; parent: number; held: boolean }

const radius = (n: GraphNode) => 4.5 + 8 * Math.sqrt(Math.max(0, Math.min(1, n.size)))

/** 每個點的定位：沒有分組時繞中心一圈（內外交錯）；有分組時各組往兩側展開 */
function arrange(nodes: GraphNode[]): Body[] {
  const body = (ax: number, ay: number, r: number, side: Side, parent: number): Body => ({ x: CX + (ax - CX) * 0.4, y: CY + (ay - CY) * 0.4, vx: 0, vy: 0, ax, ay, r, side, parent, held: false })
  const out = [body(CX, CY, CENTER_R, 'below', -1)]
  const grouped = nodes.some((n) => n.parent)
  const tops = nodes.filter((n) => !n.parent)
  nodes.forEach((n) => {
    if (n.parent) {
      const p = nodes.findIndex((x) => x.id === n.parent), g = out[p + 1], kids = nodes.filter((x) => x.parent === n.parent)
      const i = kids.indexOf(n), left = g.ax < CX
      const a = kids.length < 2 ? 0.5 : (i / (kids.length - 1) - 0.5) * Math.min(2.5, 0.55 * (kids.length - 1))
      out.push(body(g.ax + Math.cos(a) * 52 * (left ? -1 : 1), g.ay + Math.sin(a) * 54, radius(n), left ? 'left' : 'right', p + 1))
    } else if (grouped || tops.length <= 3 && nodes.every((x) => ['on', 'off', 'none'].includes(x.id))) {
      const [ax, ay] = n.id === 'off' ? [CX - 60, CY] : n.id === 'on' ? [CX + 62, CY - 18] : [CX + 38, CY + 46]
      out.push(body(ax, ay, radius(n), n.id === 'none' ? 'right' : 'below', 0))
    } else {
      const i = tops.indexOf(n), a = -Math.PI / 2 + ((i + 0.5) / tops.length) * Math.PI * 2, k = tops.length > 5 && i % 2 ? 0.74 : 1
      const c = Math.cos(a)
      out.push(body(CX + c * 92 * k, CY + Math.sin(a) * 61 * k, radius(n), c < 0 ? 'left' : 'right', 0))
    }
  })
  return out
}

export function OpsForceGraph({ center, nodes, focus, onFocus }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const bodies = useRef<Body[]>([])
  const wake = useRef(() => {})
  const drag = useRef<{ i: number; x: number; y: number; moved: boolean } | null>(null)

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const bs = arrange(nodes); bodies.current = bs
    const kidsOf = bs.map((_, i) => bs.filter((b) => b.parent === i).length)
    const gs = [...svg.current!.querySelectorAll<SVGGElement>('[data-node]')], ls = [...svg.current!.querySelectorAll<SVGLineElement>('[data-link]')]
    const draw = () => {
      bs.forEach((b, i) => gs[i]?.setAttribute('transform', `translate(${b.x.toFixed(1)},${b.y.toFixed(1)})`))
      ls.forEach((l, i) => {
        const b = bs[i + 1], p = bs[b.parent]
        l.setAttribute('x1', p.x.toFixed(1)); l.setAttribute('y1', p.y.toFixed(1)); l.setAttribute('x2', b.x.toFixed(1)); l.setAttribute('y2', b.y.toFixed(1))
      })
    }
    // 回傳這一步的動能；夠小就停止計算
    const tick = () => {
      const f = bs.map((b) => ({ x: (b.ax - b.x) * 0.045, y: (b.ay - b.y) * 0.045 }))
      bs.forEach((b, i) => {
        if (b.parent < 0) return
        // 連線：一端被拉走，另一端跟著被帶動
        const p = bs[b.parent], dx = (b.x - b.ax) - (p.x - p.ax), dy = (b.y - b.ay) - (p.y - p.ay)
        f[i].x -= dx * 0.05; f[i].y -= dy * 0.05
        const k = 0.06 / kidsOf[b.parent]
        f[b.parent].x += dx * k; f[b.parent].y += dy * k
      })
      for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
        const a = bs[i], b = bs[j], dx = b.x - a.x || 0.1 * (j - i), dy = b.y - a.y || 0.1, d = Math.hypot(dx, dy), min = a.r + b.r + 6
        if (d >= min) continue
        const k = ((min - d) / d) * 0.12
        f[i].x -= dx * k; f[i].y -= dy * k; f[j].x += dx * k; f[j].y += dy * k
      }
      let e = 0
      bs.forEach((b, i) => {
        if (b.held) { b.vx = b.vy = 0; return }
        b.vx = (b.vx + f[i].x) * 0.86; b.vy = (b.vy + f[i].y) * 0.86
        b.x += b.vx; b.y += b.vy; e += b.vx * b.vx + b.vy * b.vy
      })
      return e
    }
    let raf = 0, last = 0
    const loop = (now: number) => {
      // 固定步長，螢幕更新率不同時速度一致
      const steps = last ? Math.min(4, Math.max(1, Math.round((now - last) / 16.7))) : 1
      last = now
      let e = 0
      for (let i = 0; i < steps; i++) e = tick()
      draw()
      raf = e > 0.002 || bs.some((b) => b.held) ? requestAnimationFrame(loop) : 0
    }
    wake.current = () => {
      if (still) { bs.forEach((b) => { if (!b.held) { b.x = b.ax; b.y = b.ay } }); draw() }
      else if (!raf) { last = 0; raf = requestAnimationFrame(loop) }
    }
    draw(); wake.current()
    return () => { cancelAnimationFrame(raf); wake.current = () => {} }
  }, [nodes])

  const at = (e: RPointerEvent) => {
    const m = svg.current!.getScreenCTM()!.inverse()
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(m)
  }
  const onDown = (e: RPointerEvent, i: number) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { i, x: e.clientX, y: e.clientY, moved: false }
  }
  const onMove = (e: RPointerEvent) => {
    const d = drag.current, b = d && bodies.current[d.i]
    if (!d || !b) return
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
    d.moved = true; b.held = true
    const p = at(e)
    b.x = Math.max(b.r, Math.min(W - b.r, p.x)); b.y = Math.max(b.r, Math.min(H - b.r, p.y))
    wake.current()
  }
  const onEnd = (e: RPointerEvent, pick?: () => void) => {
    const d = drag.current; if (!d) return
    drag.current = null
    const b = bodies.current[d.i]; if (b) b.held = false
    wake.current()
    if (!d.moved && e.type === 'pointerup') pick?.()
  }

  const keys = focus && new Set(focus.rows.map((r) => r.key))
  const isOn = (n: GraphNode) => !!keys && n.rows.length > 0 && n.rows.every((r) => keys.has(r.key))
  const layout = arrange(nodes)
  const text = (b: Body) => b.side === 'below' ? { x: 0, y: b.r + 12, textAnchor: 'middle' as const }
    : { x: (b.r + 4) * (b.side === 'left' ? -1 : 1), y: 3.5, textAnchor: b.side === 'left' ? 'end' as const : 'start' as const }

  return (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="ops-ai-graph" role="group" aria-label={`${center} 的關聯圖`}>
      {nodes.map((n) => <line key={n.id} data-link stroke={CC.lineMid} strokeWidth={0.8 + n.size * 2} opacity={keys && !isOn(n) ? 0.2 : 1} />)}
      <g data-node className="ops-ai-node" onPointerDown={(e) => onDown(e, 0)} onPointerMove={onMove} onPointerUp={(e) => onEnd(e, () => onFocus(null))} onPointerCancel={(e) => onEnd(e)}>
        <circle r={CENTER_R} fill={CC.accent} />
        <text {...text(layout[0])} fontWeight={700}>{center}</text>
      </g>
      {nodes.map((n, i) => {
        const b = layout[i + 1], on = isOn(n), pick = () => { if (n.rows.length) onFocus(focus?.id === n.id ? null : n) }
        return (
          <g key={n.id} data-node className="ops-ai-node" opacity={keys && !on ? 0.22 : 1} role="button" tabIndex={0} aria-pressed={focus?.id === n.id} aria-label={`${n.label}，${n.detail}`}
            onPointerDown={(e) => onDown(e, i + 1)} onPointerMove={onMove} onPointerUp={(e) => onEnd(e, pick)} onPointerCancel={(e) => onEnd(e)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick() } }}>
            <title>{`${n.label}・${n.detail}`}</title>
            {/* 小圓點也容易點到 */}
            <circle r={Math.max(12, b.r)} fill="transparent" />
            {n.current && <circle r={b.r + 3} fill="none" stroke={CC.hi} strokeWidth={1.8} />}
            <circle className="ops-ai-dot" r={b.r} fill={RADIAL_COLORS[n.health]} />
            <text {...text(b)} fontWeight={on ? 700 : 500}>{n.label}</text>
          </g>
        )
      })}
    </svg>
  )
}
