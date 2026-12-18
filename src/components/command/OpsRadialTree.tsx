/**
 * 立體樹 2.0：放射拼布
 * 一層一圈扇形：扇形長度＝電表數、顏色＝連線率分級（標準色）。
 * 俯視與探索是同一張圖的兩端：上下拖曳（或滾輪）連續傾斜，越立起來，斷線越多的扇形長得越高；
 * 左右拖曳整圈轉，放開帶慣性。點扇形往下鑽，點中心藍點回上一層。
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, CircleDot, Crosshair, Minus, Orbit, Plus, X } from 'lucide-react'
import { dcuById } from '@/data/dcuFleet'
import { officeLabel, officesOfCity, type Selection } from '@/data/commandCenter'
import { CC, RADIAL_COLORS, STATUS_TEXT } from './ccTheme'
import { OpsWorkspace, type OpsWorkspaceTools } from './OpsWorkspace'
import { SlidingMenu } from './SlidingMenu'
import { childrenOf, CrossCard, dcuNode, DEFAULT_CONE, dialMid, MeterDial, pathOf, type ConeDial, type ConeOpt, type TN } from './OpsCone3D'
import { TIER_LABEL } from './OpsTree'

interface Props {
  sel: Selection
  onPick: (patch: Partial<Selection>) => void
  workspace: OpsWorkspaceTools
  /** 篩選條件：跟 1.0 共用同一份，切換視圖時保留 */
  opt: ConeOpt
  onChange: (opt: ConeOpt) => void
}

const EMPTY: Partial<Selection> = { city: null, office: null, district: null, dcuId: null, meterId: null }
const PAGE = 36
const FLAT = 0.46 // 探索時地面的扁平比例
const BLUE = '#2563eb'
const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000 }
const LEVEL: Record<TN['kind'], string> = { root: '全台', city: '縣市', office: '區處', dcu: 'DCU', meter: '電表' }

/** 回上一層 */
function upPick(sel: Selection, path: TN[]): Partial<Selection> {
  const F = path[path.length - 1]
  if (F.kind === 'meter') return { meterId: null }
  if (F.kind === 'dcu') return { district: null, dcuId: null, meterId: null }
  if (F.kind === 'office') {
    if (sel.district) return { district: null, dcuId: null, meterId: null }
    return sel.city && officesOfCity(sel.city).length > 1 ? { office: null, district: null, dcuId: null, meterId: null } : EMPTY
  }
  return EMPTY
}
const nameOf = (t: TN) => (t.kind === 'root' ? '全台' : t.kind === 'meter' ? t.key : t.label)

const REDUCED = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function OpsRadialTree({ sel, onPick, workspace, opt, onChange }: Props) {
  const path = useMemo(() => pathOf(sel), [sel])
  const F = path[path.length - 1]
  // 選到電表時，圖仍畫它所屬 DCU 的那一圈，電表以藍色標出
  const center = F.kind === 'meter' ? path[path.length - 2] : F
  const focusKey = F.kind === 'meter' ? F.key : null
  const isIssue = (c: TN) => (opt.issues.offline && (c.health === 'off' || c.health === 'alert' || (c.bad ?? 0) > 0)) || (opt.issues.inbound && c.cross?.dir === 'in')
  const all = useMemo(() => childrenOf(center, sel).filter((c) => c.key === focusKey || (opt.issueOnly ? isIssue(c) : opt.tiers[c.health])),
    [center, sel, opt, focusKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(all.length / PAGE))
  const [page, setPage] = useState(0)
  const filterKey = JSON.stringify([opt.tiers, opt.issueOnly, opt.issues])
  useEffect(() => {
    const i = focusKey ? all.findIndex((c) => c.key === focusKey) : -1
    setPage(i >= 0 ? Math.floor(i / PAGE) : 0)
  }, [center.key, filterKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = all.slice(page * PAGE, page * PAGE + PAGE)

  // ---- 視角：rot 旋轉角（度）、tilt 0＝俯視 1＝探索 ----
  const [view, setView] = useState({ rot: 0, tilt: 0 })
  const anim = useRef({ vel: 0, tiltTo: null as number | null })
  const drag = useRef<{ x: number; y: number; lx: number; ly: number; axis: 'x' | 'y' | null } | null>(null)
  const moved = useRef(false)
  useEffect(() => {
    let id = 0
    const loop = () => {
      const a = anim.current
      if (!drag.current && (Math.abs(a.vel) > 0.02 || a.tiltTo !== null)) {
        setView((v) => {
          let { rot, tilt } = v
          if (Math.abs(a.vel) > 0.02) { a.vel *= 0.94; rot += a.vel }
          if (a.tiltTo !== null) { const d = a.tiltTo - tilt; tilt = Math.abs(d) < 0.004 ? a.tiltTo : tilt + d * 0.14; if (tilt === a.tiltTo) a.tiltTo = null }
          return { rot, tilt }
        })
      }
      id = requestAnimationFrame(loop)
    }
    id = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(id)
  }, [])
  const onDown = (e: RPointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, axis: null }
    moved.current = false; anim.current.vel = 0; anim.current.tiltTo = null
  }
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current; if (!d) return
      const dx = e.clientX - d.lx, dy = e.clientY - d.ly; d.lx = e.clientX; d.ly = e.clientY
      if (!d.axis) {
        const ox = e.clientX - d.x, oy = e.clientY - d.y
        if (Math.hypot(ox, oy) < 6) return
        d.axis = Math.abs(ox) > Math.abs(oy) ? 'x' : 'y'; moved.current = true
      }
      setTip(null)
      if (d.axis === 'x') { anim.current.vel = dx * 0.35; setView((v) => ({ ...v, rot: v.rot + dx * 0.35 })) }
      else setView((v) => ({ ...v, tilt: clamp(v.tilt - dy / 260, 0, 1) })) // 往上拖＝立起來探索，往下拖＝攤平俯視
    }
    const up = () => { drag.current = null; setTimeout(() => { moved.current = false }, 0) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
  }, [])
  const svgRef = useRef<SVGSVGElement>(null)
  // ---- 縮放：zoom 倍率＋以游標為中心的偏移（pan，圖表座標）----
  const [zoom, setZoom] = useState({ k: 1, px: 0, py: 0 })
  const zoomAt = useRef((f: number, cx?: number, cy?: number) => {})
  useEffect(() => {
    const el = svgRef.current; if (!el) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      // 觸控板捏合（瀏覽器送 ctrlKey）或按住 Ctrl／⌘ 滾輪＝放大縮小，以游標位置為中心
      if (e.ctrlKey || e.metaKey) { zoomAt.current(Math.exp(-clamp(e.deltaY, -100, 100) * 0.003), e.clientX, e.clientY); return }
      anim.current.tiltTo = null
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { anim.current.vel = -e.deltaX * 0.12; setView((v) => ({ ...v, rot: v.rot - e.deltaX * 0.25 })) }
      else setView((v) => ({ ...v, tilt: clamp(v.tilt - e.deltaY / 600, 0, 1) }))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  // ---- 尺寸 ----
  const boxRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 1200, h: 800 })
  useEffect(() => {
    const el = boxRef.current; if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(el); return () => ro.disconnect()
  }, [])

  const [tip, setTip] = useState<{ x: number; y: number; c: TN } | null>(null)
  const up = path.length > 1 ? upPick(sel, path) : null
  const goUp = () => { if (up) onPick(up) }
  const goUpRef = useRef(goUp); goUpRef.current = goUp
  const meterLvRef = useRef(false); meterLvRef.current = center.kind === 'dcu'
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('[aria-expanded="true"]'))) return
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !meterLvRef.current) { anim.current.vel += e.key === 'ArrowLeft' ? -2.2 : 2.2; return }
      if (e.key === 'Escape') goUpRef.current()
      if (e.key === '+' || e.key === '=') zoomAt.current(1.25)
      if (e.key === '-' || e.key === '_') zoomAt.current(1 / 1.25)
      if (e.key === '0') zoomAt.current(0)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ---- 繪製 ----
  const { w: W, h: H } = size
  const side = !!sel.city
  const shift = side ? Math.min(220, W * 0.12) : 0
  useEffect(() => { setZoom({ k: 1, px: 0, py: 0 }) }, [center.key]) // 換層時還原大小
  // 放大縮小：f＝倍數（0＝還原）；有游標位置時，游標下的那一點保持不動
  zoomAt.current = (f, cx, cy) => setZoom((z) => {
    if (f === 0) return { k: 1, px: 0, py: 0 }
    const k = clamp(z.k * f, 0.6, 4)
    if (k === 1 || cx === undefined || cy === undefined || !svgRef.current) return k <= 1 ? { k, px: 0, py: 0 } : { ...z, k }
    const r = svgRef.current.getBoundingClientRect()
    const ox = (cx - r.left - W / 2) / z.k + shift + z.px, oy = (cy - r.top - H / 2) / z.k + z.py // 游標下的圖表座標
    const px = ox - shift - (cx - r.left - W / 2) / k, py = oy - (cy - r.top - H / 2) / k
    return k <= 1 ? { k, px: 0, py: 0 } : { k, px, py }
  })
  const hasDial = center.kind === 'dcu' // 電表層下方有轉盤：中心點位置跟其他層一樣，只把圖縮小讓出轉盤
  const R = Math.max(80, Math.min((W - shift * 2) * 0.3, H * (hasDial ? 0.25 : 0.38))), R0 = R * 0.07
  const t = view.tilt, sy = lerp(1, FLAT, t), gy = 40 * t, HMAX = R * 0.45 * t, spin = view.rot * Math.PI / 180
  const P = (a: number, r: number, z = 0): [number, number] => [Math.sin(a) * r, -Math.cos(a) * r * sy - z]
  const poly = (pts: [number, number][]) => 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L') + 'Z'
  const arcPts = (a0: number, a1: number, r: number, z: number, k = 12) => Array.from({ length: k + 1 }, (_, i) => P(a0 + (a1 - a0) * i / k, r, z))
  const n = rows.length, slot = Math.PI * 2 / Math.max(1, n), meterLv = center.kind === 'dcu'
  const max = Math.max(1, ...rows.map((d) => d.meters))
  const items = rows.map((c, i) => ({ c, i, aa: i * slot + spin }))
  if (t > 0.01) items.sort((p, q) => Math.cos(q.aa) - Math.cos(p.aa)) // 由遠到近
  if (t < 0.5) items.sort((p, q) => +(p.c.key === focusKey) - +(q.c.key === focusKey)) // 俯視時選中的電表畫在最上面；探索時照遠近，才不會蓋住前排
  const bad = (c: TN) => c.health === 'off' || c.health === 'alert'
  const fs = n > 28 ? 14.5 : n > 18 ? 15.5 : 17
  const valueOf = (c: TN) => (c.kind === 'meter' ? c.sub : c.health === 'off' ? '斷線' : `${c.rate.toFixed(1)}%`)
  const cy = lerp(0, 40 - R * (FLAT + 0.45) - 46, t), above = t > 0.5
  const animKey = `${center.key}|${page}|${filterKey}` // 換層／換頁／換篩選時扇形重新長出來
  // 長出來的動畫用時間算，不用 CSS：扇形為了前後順序會在 DOM 裡搬動，CSS 動畫一搬就會重播而閃爍
  const born = useRef({ key: '', t: 0 })
  const [, tick] = useState(0)
  if (born.current.key !== animKey) born.current = { key: animKey, t: performance.now() }
  const stagger = 450 / Math.max(1, n), GROW = 700
  useEffect(() => {
    let id = 0
    const end = born.current.t + 450 + GROW + 450
    const loop = () => { tick((x) => x + 1); if (performance.now() < end) id = requestAnimationFrame(loop) }
    id = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(id)
  }, [animKey])
  const age = REDUCED ? 1e9 : performance.now() - born.current.t
  const grow = (i: number) => { const k = clamp((age - i * stagger) / GROW, 0, 1); return 1 - Math.pow(1 - k, 3) }
  const fadeIn = (i: number) => clamp((age - 300 - i * stagger) / 400, 0, 1)

  const labelSpecs: { c: TN; i: number; x: number; y: number; anchor: 'start' | 'end' | 'middle'; size: number; focus: boolean }[] = []
  let focusTip: [number, number] | null = null, focusA = 0, focusR = 0
  const wedges = items.map(({ c, i, aa }) => {
    const focus = c.key === focusKey, col = focus ? BLUE : RADIAL_COLORS[c.health]
    // 選中的電表：藍色、寬度不變（不蓋到旁邊）、只往外拉長，一眼凸顯
    const wTop = meterLv ? slot * 0.82 : slot * (1.25 + hash(c.key) * 0.5)
    const w = lerp(wTop, slot * 0.86, t), a0 = aa - w / 2, a1 = aa + w / 2
    const rTop = focus ? R * 1.18 : meterLv ? R * (bad(c) ? 0.98 : 0.72) : R0 + (R - R0) * Math.sqrt(c.meters / max)
    const r1 = focus ? lerp(rTop, R * 1.1, t) : meterLv ? lerp(rTop, R * 0.86, t) : rTop
    const h = (meterLv ? (bad(c) ? HMAX : HMAX * 0.1) : c.health === 'off' ? HMAX : HMAX * clamp((100 - c.rate) / 14, 0.05, 1)) * (focus ? 1.2 : 1)
    const walls: JSX.Element[] = []
    if (h > 0.5) {
      const wall = (k: string, pts: [number, number][], shade: number) => walls.push(
        <g key={k}><path d={poly(pts)} fill={col} fillOpacity={0.42} /><path d={poly(pts)} fill="#1f2329" fillOpacity={shade * 0.45} /></g>)
      const outer = () => wall('o', [...arcPts(a0, a1, r1, 0), ...arcPts(a0, a1, r1, h).reverse()], 0.22)
      const inner = () => wall('i', [...arcPts(a0, a1, R0, 0, 3), ...arcPts(a0, a1, R0, h, 3).reverse()], 0.3)
      const far = Math.cos(aa) > 0
      if (far) outer(); else inner()
      wall('s0', [P(a0, R0), P(a0, r1), P(a0, r1, h), P(a0, R0, h)], 0.34)
      wall('s1', [P(a1, R0), P(a1, r1), P(a1, r1, h), P(a1, R0, h)], 0.34)
      if (far) inner(); else outer()
    }
    if (focus) { focusTip = P(aa, r1, h); focusA = aa; focusR = r1 }
    const op = focus ? 1 : lerp(meterLv ? 0.55 : 0.32, 0.6, t)
    // 每一塊都標：名稱＋數字（連線率／斷線），兩行、永遠水平。
    // 探索時：後半圈標在柱頂上方，前半圈改標在地面外圈下方，才不會被前排柱子擋住
    const sn = Math.sin(aa), cs = Math.cos(aa), ground = t > 0.3 && cs < -0.1
    const [lx, ly] = P(aa, Math.max(r1, R0 + 30) + (ground ? 16 : 10), ground ? 0 : h)
    const anchor: 'start' | 'end' | 'middle' = sn > 0.22 ? 'start' : sn < -0.22 ? 'end' : 'middle'
    const y0 = ground ? ly + fs * 1.1 : ly + lerp(cs > 0.5 ? -fs * 1.2 : cs < -0.5 ? fs * 0.9 : -fs * 0.15, -fs * 1.6, t)
    labelSpecs.push({ c, i, x: lx, y: y0, anchor, size: focus ? fs * 1.3 : fs, focus })
    return (
      <g key={c.key} className={focus ? 'rt-wedge rt-focus' : 'rt-wedge'} opacity={grow(i)} transform={grow(i) < 1 ? `scale(${0.2 + 0.8 * grow(i)})` : undefined}
        onPointerMove={(e) => !drag.current && setTip({ x: e.clientX, y: e.clientY, c })} onPointerLeave={() => setTip(null)}
        onClick={() => { if (moved.current) return; setTip(null); onPick(focus ? { meterId: null } : c.pick) }}>
        {walls}
        <path d={poly([...arcPts(a0, a1, R0, h, 4), ...arcPts(a0, a1, r1, h).reverse()])} fill={col} fillOpacity={op} />
      </g>
    )
  })

  // 每一塊的標籤都顯示（不做避讓）
  const labels = labelSpecs.map((L) => {
    const name = L.c.label, val = valueOf(L.c), vs = bad(L.c) ? L.size * 1.25 : L.size * 0.92
    return (
      <text key={L.c.key} x={L.x} y={L.y} fontSize={L.size} textAnchor={L.anchor} className="rt-label" opacity={fadeIn(L.i)}>
        <tspan x={L.x} fontWeight={600} fill={L.focus ? BLUE : CC.text}>{name}</tspan>
        <tspan x={L.x} dy={L.size * (bad(L.c) ? 1.3 : 1.15)} fontSize={vs} fontWeight={bad(L.c) ? 700 : 400} fill={L.focus ? BLUE : L.c.cross ? '#7c3aed' : STATUS_TEXT[L.c.health]}>{val}</tspan>
      </text>
    )
  })

  // ---- 旁欄（跟 1.0 相同）：位置大標、行政區、翻頁、行政區分布、跨台連線 ----
  const where = useMemo(() => {
    if (!sel.city) return null
    const d = sel.dcuId ? dcuById.get(sel.dcuId) : undefined
    const officeCode = sel.office ?? d?.officeCode
    const office = officeCode ? officeLabel(officeCode).replace(/\(.*\)/, '') : null
    const big = [office, sel.district].filter(Boolean) as string[]
    const dev = [sel.dcuId, sel.meterId].filter(Boolean).join('・')
    // 選到 DCU／電表時：位置不變，大小對調——區處・行政區改小字，下面 DCU・電表改大字
    if (dev) return { trail: [sel.city], pre: big.join('・'), title: dev }
    return { trail: big.length ? [sel.city] : [], pre: '', title: big.length ? big.join('・') : sel.city }
  }, [sel.city, sel.office, sel.district, sel.dcuId, sel.meterId])
  const areas = useMemo(() => {
    if (center.kind !== 'office' || sel.district) return []
    const by = new Map<string, { name: string; count: number; here: number }>()
    const onPage = new Set(rows.map((r) => r.key))
    for (const c of all) {
      const name = dcuById.get(c.key)?.district; if (!name) continue
      let a = by.get(name); if (!a) by.set(name, (a = { name, count: 0, here: 0 }))
      a.count++; if (onPage.has(c.key)) a.here++
    }
    return by.size > 1 ? [...by.values()].sort((x, y) => y.here - x.here || y.count - x.count) : []
  }, [center.kind, sel.district, all, rows])
  const pathDcu = path.find((x) => x.kind === 'dcu')?.key ?? null
  const dial: ConeDial | null = center.kind === 'dcu' && rows.length ? { items: rows, si: focusKey ? rows.findIndex((r) => r.key === focusKey) : -1, dcu: center } : null
  const dialSpin = (d: number) => {
    if (!dial) return
    const m = dial.items.length, j = dial.si >= 0 ? dial.si + d : d > 0 ? Math.ceil(dialMid(m)) : Math.floor(dialMid(m))
    onPick(dial.items[((j % m) + m) % m].pick)
  }
  const crumbs = path.map((p) => ({ key: p.key, label: nameOf(p), pick: p.kind === 'root' ? EMPTY : p.pick }))

  // ---- 跨台電表：在旁邊半透明顯示對方 DCU 的小圖，紫色虛線連過去，點一下前往 ----
  const peerD = F.kind === 'meter' && F.cross ? dcuById.get(F.cross.peer) : undefined
  let ghost: JSX.Element | null = null
  if (peerD && focusTip) {
    const pn = dcuNode(peerD), kids = childrenOf(pn, sel), m2 = kids.length, s2 = Math.PI * 2 / Math.max(1, m2)
    // 小圖放在選中扇形的正外側，順著扇形方向直直延伸；小圖裡同一具電表轉成朝向主圖
    const gR = R * 0.42, dist = focusR + 150 + gR
    const [gx, gcy] = P(focusA, dist)
    const j = Math.max(0, kids.findIndex((k) => k.key === focusKey))
    const base = focusA + Math.PI - j * s2
    const Q = (a: number, r: number): [number, number] => [gx + Math.sin(a) * r, gcy - Math.cos(a) * r * sy]
    const arc2 = (a0: number, a1: number, r: number) => Array.from({ length: 5 }, (_, q) => Q(a0 + (a1 - a0) * q / 4, r))
    const tip = Q(base + j * s2, gR * 1.12)
    const [fx, fy] = focusTip as [number, number]
    const below = Math.cos(focusA) > 0 // 名稱寫在小圖靠主圖的那一側：小圖超出畫面時名稱仍看得到
    ghost = (
      <g className="rt-ghost" transform={`translate(0 ${gy})`} onClick={() => { if (!moved.current) onPick(pn.pick) }}>
        <title>{`點一下前往 ${peerD.id}`}</title>
        <line x1={fx} y1={fy} x2={tip[0]} y2={tip[1]} stroke="#7c3aed" strokeWidth={2} strokeDasharray="6 5" className="rt-ghost-link" />
        <g opacity={0.42}>
          {kids.map((k, q) => {
            const hit = k.key === focusKey, a = base + q * s2, w = s2 * (hit ? 0.9 : 0.8)
            const r1 = gR * (hit ? 1.12 : k.health === 'off' || k.health === 'alert' ? 0.98 : 0.72)
            return <path key={k.key} d={poly([...arc2(a - w / 2, a + w / 2, R0 * 0.5), ...arc2(a - w / 2, a + w / 2, r1).reverse()])}
              fill={hit ? BLUE : RADIAL_COLORS[k.health]} fillOpacity={hit ? 1 : 0.75} />
          })}
          <circle cx={gx} cy={gcy} r={R0 * 0.4} fill={CC.sub} />
        </g>
        <text x={gx} y={below ? gcy + gR * sy + 30 : gcy - gR * sy - 34} textAnchor="middle" fontSize={17} fontWeight={700} fill="#7c3aed" className="rt-label">{peerD.id}</text>
        <text x={gx} y={below ? gcy + gR * sy + 48 : gcy - gR * sy - 16} textAnchor="middle" fontSize={13} fill={CC.sub} className="rt-label">
          {F.cross!.dir === 'in' ? '此電表白名單所屬' : '此電表實際連到'}・{peerD.district}・{pn.sub}
        </text>
      </g>
    )
  }

  return (
    <OpsWorkspace {...workspace} label="立體樹 2.0" onPick={onPick} crumbs={crumbs}
      back={up && <span className="dr-back-wrap"><button type="button" className="dr-back" onClick={goUp} title="回上一層（Esc）" aria-keyshortcuts="Escape">
        <ArrowLeft size={14} />回 {nameOf(path[path.length - 2])}</button></span>}
      help={<div className="space-y-2">
        <p>扇形長度＝電表數、顏色＝連線率分級（綠 ≥ 97%、黃 90–97%、紅 &lt; 90% 或斷線）。</p>
        <p>左右拖曳（或觸控板左右滑、方向鍵 ←→）：整圈旋轉，放開後慢慢停下。</p><p>上下拖曳或滾輪：在俯視與探索之間連續傾斜，越立起來，斷線越多的扇形越高。</p>
        <p>放大縮小：觸控板雙指捏合、按住 Ctrl／⌘ 滾輪（以游標為中心），或右下 −／＋、鍵盤 +／−；按百分比或 0 還原。</p>
        <p>點扇形往下一層；點中心藍點、左上「回」或 Esc 回上一層。</p></div>}
      camera={<SlidingMenu label="立體樹 2.0 視角" className="cone-view-switch">
        <button type="button" data-menu-item="" aria-pressed={above} onClick={() => { anim.current.tiltTo = 1 }}><Orbit size={14} />探索</button>
        <button type="button" data-menu-item="" aria-pressed={!above} onClick={() => { anim.current.tiltTo = 0 }}><CircleDot size={14} />俯視</button>
      </SlidingMenu>}
      resetCamera={<>
        <button type="button" className="cone-tool" title="縮小（-）" aria-label="縮小" disabled={zoom.k <= 0.6} onClick={() => zoomAt.current(1 / 1.25)}><Minus size={15} /></button>
        <button type="button" className="cone-tool cc-num" title="還原大小（0）" aria-label="還原大小" onClick={() => zoomAt.current(0)} style={{ minWidth: 44, fontSize: 12 }}>{Math.round(zoom.k * 100)}%</button>
        <button type="button" className="cone-tool" title="放大（+）" aria-label="放大" disabled={zoom.k >= 4} onClick={() => zoomAt.current(1.25)}><Plus size={15} /></button>
        <button type="button" className="cone-tool" title="轉回正面、還原大小" aria-label="轉回正面"
          onClick={() => { anim.current.vel = 0; setView((v) => ({ ...v, rot: 0 })); zoomAt.current(0) }}><Crosshair size={15} /></button>
      </>}>
      <style>{CSS}</style>
      <div ref={boxRef} className="absolute inset-0">
        <svg ref={svgRef} className="rt-svg" width={W} height={H} viewBox={`${shift + zoom.px - W / 2 / zoom.k} ${zoom.py - H / 2 / zoom.k} ${W / zoom.k} ${H / zoom.k}`}
          onPointerDown={onDown} role="img" aria-label={`${nameOf(center)} 的${LEVEL[rows[0]?.kind ?? 'city']}放射拼布圖`}>
          <g transform={`translate(0 ${gy})`}>
            {[0.4, 0.7, 1].map((k) => { const r = R0 + (R - R0) * k; return <ellipse key={k} rx={r} ry={r * sy} fill="none" stroke="#e3d8db" strokeDasharray="2 5" /> })}
            {Array.from({ length: 72 }, (_, i) => { const a = i / 72 * Math.PI * 2 + spin, [x1, y1] = P(a, R + 16), [x2, y2] = P(a, R + 16 + (i % 6 ? 4 : 9)); return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#cbbfc2" /> })}
          </g>
          {ghost}
          <g key={animKey} transform={`translate(0 ${gy})`}>{wedges}<g>{labels}</g></g>
          {t > 0.05 && <line x1={0} y1={gy} x2={0} y2={cy} stroke={BLUE} strokeOpacity={0.5 * t} strokeDasharray="3 3" />}
          <g className={up ? 'rt-center' : undefined} onClick={() => { if (!moved.current) goUp() }}>
            {up && <title>回上一層</title>}
            <circle cy={cy} r={R0 * 0.55} fill={BLUE} />
            <circle cy={cy} r={R0 * 0.55 + 5} fill="none" stroke={BLUE} strokeOpacity={0.35} strokeWidth={3} />
          </g>
          <text y={above ? cy - R0 * 0.55 - 26 : cy + R0 * 0.55 + 22} textAnchor="middle" fontSize={16} fontWeight={700} fill={BLUE} className="rt-label">{nameOf(center)}</text>
          <text y={above ? cy - R0 * 0.55 - 11 : cy + R0 * 0.55 + 37} textAnchor="middle" fontSize={13} fill={CC.sub} className="rt-label">{center.kind === 'root' ? '' : center.sub}</text>
        </svg>

      </div>
      {side && (
        <div className="cone-side-info" data-side="right">
          {workspace.pinMap && workspace.cornerMap && <div className="cone-side-map" aria-label="縣市 DCU 連線率">{workspace.cornerMap}</div>}
          {where && (
            <div className="cone-where" aria-live="polite">
              {where.trail.length > 0 && <div className="cone-where-trail">{where.trail.join(' · ')}</div>}
              {where.pre && <div className="cone-where-trail">{where.pre}</div>}
              <h2 className={`cone-where-title${sel.dcuId ? ' cc-num' : ''}`}>
                {where.title.split('・').map((t, i) => <span key={t} className="whitespace-nowrap">{i > 0 && '・'}{t}</span>)}
              </h2>
            </div>
          )}
          {sel.district && (
            <button onClick={() => onPick({ district: null, dcuId: null, meterId: null })} className="cone-plain h-9 px-2.5 flex items-center gap-1.5 text-[14px]" style={{ color: CC.text }}>
              行政區：{sel.district}<X size={13} />
            </button>
          )}
          {pages > 1 && (
            <div className="cone-pagers flex flex-col items-end gap-1.5">
              <div className="cone-plain flex items-center gap-2.5 h-12 px-3 text-[18px]">
                <span className="truncate max-w-[220px]" style={{ color: CC.sub }}>{nameOf(center)} 的{LEVEL[rows[0]?.kind ?? 'dcu']}</span>
                <button aria-label="上一頁" disabled={page <= 0} className="disabled:opacity-30" onClick={() => setPage(page - 1)}><ChevronLeft size={20} /></button>
                <span className="cc-num"><b>{page + 1}</b>/{pages}</span>
                <button aria-label="下一頁" disabled={page >= pages - 1} className="disabled:opacity-30" onClick={() => setPage(page + 1)}><ChevronRight size={20} /></button>
                <span className="cc-num" style={{ color: CC.sub }}>共 {all.length}</span>
              </div>
              {areas.length > 0 && (
                <div className="cone-plain cone-areas" aria-label="行政區分布">
                  <div className="cone-areas-head">{areas.length} 個行政區<span>本頁／全部・點選只看該區</span></div>
                  <ul>{areas.map((a) => (
                    <li key={a.name}><button type="button" data-here={a.here > 0 || undefined} onClick={() => onPick({ district: a.name, dcuId: null, meterId: null })} title={`只看 ${a.name}`}>
                      {a.name}<span className="cc-num">{a.here}／{a.count} 台</span></button></li>
                  ))}</ul>
                </div>
              )}
            </div>
          )}
          {pathDcu && <CrossCard dcuId={pathDcu} onPick={onPick} className="cone-plain w-[380px] max-w-full text-[14px]" />}
          {workspace.scopeSummary && <div className="cone-side-summary cone-plain">{workspace.scopeSummary}</div>}
        </div>
      )}
      <div className="rt-legend">
        <span><i style={{ background: RADIAL_COLORS.normal }} />≥ 97%</span>
        <span><i style={{ background: RADIAL_COLORS.warn }} />90–97%</span>
        <span><i style={{ background: RADIAL_COLORS.alert }} />&lt; 90%／斷線</span>
        <span className="rt-muted">扇形長度＝電表數・探索時越高＝斷線越多</span>
      </div>
      {dial && <MeterDial dial={dial} onSpin={dialSpin} onPick={onPick} />}
      <RadialFilters opt={opt} onChange={onChange} hasDial={!!dial} shown={all.length} />
      {tip && <div className="rt-tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>
        <b>{nameOf(tip.c)}</b>{tip.c.info.slice(0, 2).map((s, i) => <span key={i}>{s}</span>)}
      </div>}
    </OpsWorkspace>
  )
}

const CSS = `
.rt-svg { position: absolute; inset: 0; touch-action: none; user-select: none; cursor: grab; font-family: Rubik, "Noto Sans TC", sans-serif; }
.rt-svg:active { cursor: grabbing; }
.rt-label { paint-order: stroke; stroke: #f7f2f3; stroke-width: 4px; stroke-linejoin: round; pointer-events: none; }
.rt-wedge { cursor: pointer; }
.rt-focus { filter: drop-shadow(0 4px 10px rgb(37 99 235 / .35)); }
.rt-wedge:hover { filter: brightness(1.06) saturate(1.1); }
.rt-center { cursor: pointer; }
.rt-ghost { cursor: pointer; transition: opacity .2s; }
.rt-ghost:hover > g { opacity: .7; }
.rt-ghost-link { animation: rt-dash 1.2s linear infinite; }
@keyframes rt-dash { to { stroke-dashoffset: -22; } }
@media (prefers-reduced-motion: reduce) { .rt-ghost-link { animation: none; } }
.rt-filter-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; font-size: 13px; color: var(--cc-sub); }
.rt-filter-foot b { color: var(--cc-text); }
.rt-filter-foot button { color: var(--cc-accent); }
.rt-center:hover { filter: brightness(1.15); }
.rt-muted { color: var(--cc-sub); }
.rt-legend { position: absolute; left: 12px; bottom: 112px; z-index: 4; max-width: 520px; align-items: center; column-gap: 14px; row-gap: 4px; display: flex; flex-wrap: wrap; gap: 14px; font-size: 14px; color: var(--cc-sub); }
.rt-legend i { display: inline-block; width: 12px; height: 9px; margin-right: 5px; vertical-align: -1px; }
.rt-tip { position: fixed; z-index: 50; pointer-events: none; display: flex; flex-direction: column; gap: 2px; padding: 9px 12px; border-radius: 8px; background: #1f2329; color: #fff; font-size: 14px; max-width: 280px; }
.rt-tip b { font-size: 15px; }
`

/** 篩選：顯示全部（依連線分級）或只看問題（斷線、它台連入）。跟 1.0 共用條件 */
function RadialFilters({ opt, onChange, hasDial, shown }: { opt: ConeOpt; onChange: (o: ConeOpt) => void; hasDial: boolean; shown: number }) {
  const tiers: [TN['health'], string][] = [...TIER_LABEL, ['none', '停用']]
  const changed = opt.issueOnly || tiers.some(([k]) => !opt.tiers[k])
  return (
    <div className={`cone-filters${hasDial ? ' cone-filters-dial' : ''}`}>
      <SlidingMenu label="顯示範圍" className="cone-scope-menu">
        <button type="button" data-menu-item="" aria-pressed={!opt.issueOnly} onClick={() => onChange({ ...opt, issueOnly: false })}>全部</button>
        <button type="button" data-menu-item="" aria-pressed={opt.issueOnly} onClick={() => onChange({ ...opt, issueOnly: true })}>只看問題</button>
      </SlidingMenu>
      {opt.issueOnly ? (
        <SlidingMenu label="問題類型" className="cc-slider-multiple cone-issue-types" hoverOnly>
          {([['offline', '斷線', RADIAL_COLORS.off], ['inbound', '它台連入', '#7c3aed']] as const).map(([key, name, color]) => (
            <button key={key} type="button" data-menu-item="" aria-pressed={opt.issues[key]}
              onClick={() => onChange({ ...opt, issues: { ...opt.issues, [key]: !opt.issues[key] } })}>
              <i style={{ background: color }} />{name}
            </button>
          ))}
        </SlidingMenu>
      ) : (
        <SlidingMenu label="連線分級篩選" className="cc-slider-grid cc-slider-multiple cone-filter-tiers" hoverOnly>
          {tiers.map(([key, name]) => (
            <button key={key} type="button" data-menu-item="" aria-pressed={opt.tiers[key]} onClick={() => onChange({ ...opt, tiers: { ...opt.tiers, [key]: !opt.tiers[key] } })}>
              <i style={{ background: RADIAL_COLORS[key] }} />{name}
            </button>
          ))}
        </SlidingMenu>
      )}
      <div className="rt-filter-foot">
        <span>目前顯示 <b className="cc-num">{shown}</b> 個</span>
        {changed && <button type="button" onClick={() => onChange({ ...opt, tiers: DEFAULT_CONE.tiers, issueOnly: false, issues: DEFAULT_CONE.issues })}>重設</button>}
      </div>
    </div>
  )
}
