/**
 * 操作版・立體樹（淺色 3D）—— 參考「Service Governance Center」拓撲圖（戰情室參考 01ubukf…gif、01dzeq…gif）：
 *
 *   - 淺灰底、節點是平面圓（灰階深淺＝節點類型），遠處以霧淡出，前清後淡、看得出景深
 *   - 每個節點的子層排成一圈、掛在它正下方（倒掛圓錐）；選中的子節點轉到正前方，再往下長一圈
 *   - 連線說話：顏色＝連線率分級、線寬＝涵蓋電表數、線段中央紅點＝異常／斷線、藍色虛線流動＝目前展開路徑
 *   - 節點內紅點＝斷線／異常；藍色迴轉箭頭＝歸屬異動（電表掛到非白名單 DCU）
 *   - 上游層數／下游層數／分級顯示由左側篩選面板控制（ConeOpt）
 *
 * 操作：拖曳旋轉、右鍵或按住空白鍵拖曳平移、滾輪縮放；點節點展開，再點一次收合；雙擊把鏡頭對準節點。
 * 電表層（焦點是電表）：鎖住拖曳，鏡頭固定對準焦點電表，用底部轉盤／←→ 轉動那一圈換電表。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { ChevronLeft, ChevronRight, Crosshair, HelpCircle, X } from 'lucide-react'
import { DCUS, cityStats, dcuById, metersExpectedAll, metersExpectedOf, metersOfDcu, type Dcu, type Meter } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import { dcuHealth, meterHealth, officeLabel, officesOfCity, type Health, type Selection } from '@/data/commandCenter'
import { CC } from './ccTheme'
import { SearchBox } from './Galaxy3D'
import { TIER, TIER_LABEL } from './OpsTree'
import type { HoverInfo } from './types'

/* ---------- 篩選選項（左側面板控制） ---------- */
export interface ConeOpt {
  /** 焦點以上顯示幾層祖先 */
  up: number
  /** 焦點以下展開幾層（2＝子節點底下再淡淡掛一圈） */
  down: number
  /** 依連線分級顯示／隱藏（目前路徑上的節點一律顯示） */
  tiers: Record<Health, boolean>
}
export const DEFAULT_CONE: ConeOpt = { up: 2, down: 2, tiers: { normal: true, warn: true, alert: true, off: true, none: true } }

interface Props {
  sel: Selection
  opt: ConeOpt
  onPick: (patch: Partial<Selection>) => void
  onHover: (h: HoverInfo | null) => void
  /** 右側台灣小地圖滑過的縣市：對應節點亮起 */
  hoverCity?: string | null
  /** explore＝斜上方看倒掛圓錐；top＝正上方俯視，層層圓圈變成同心星爆 */
  view?: ConeView
}
export type ConeView = 'explore' | 'top'

const BG = '#eef1f6'
const PATH_BLUE = '#2563eb'
const ALARM_RED = '#ef4444'
/** 跨台連線（歸屬錯誤）的紫色 */
const CROSS = '#7c3aed'

/* =====================================================================
 * 資料：樹節點
 * ===================================================================== */
export type Kind = 'root' | 'city' | 'office' | 'dcu' | 'meter'
export interface TN {
  key: string; kind: Kind; label: string; sub: string; health: Health; rate: number; meters: number
  pick: Partial<Selection>; info: string[]
  /** 底下斷線的數量（縣市／區處＝斷線 DCU、DCU＝斷線電表），畫成紅色數字徽章 */
  bad?: number
  /** 跨台連線：out＝連入它台（白名單屬本台、實際連到 peer）；in＝它台連入（白名單屬 peer、實際連到本台） */
  cross?: { dir: 'out' | 'in'; peer: string }
}
export const KIND_LABEL: Record<Kind, string> = { root: '全台', city: '縣市', office: '區處', dcu: 'DCU', meter: '電表' }

const rateHealth = (r: number): Health => (r >= 0.97 ? 'normal' : r >= 0.9 ? 'warn' : 'alert')
const HR: Record<Health, number> = { off: 0, alert: 1, warn: 2, normal: 3, none: 4 }
const worst = (a: TN, b: TN) => HR[a.health] - HR[b.health] || a.rate - b.rate
const metersOf = (ids: string[]) => { let t = 0; for (const id of ids) t += dcuStat(id).total; return t }
const pct = (r: number) => `${(r * 100).toFixed(1)}%`

export function rootNode(): TN {
  const all = DCUS.length, on = DCUS.filter((d) => d.online).length, r = all ? on / all : 1
  return { key: 'root', kind: 'root', label: '全台', sub: pct(r), health: rateHealth(r), rate: r * 100, meters: 0,
    pick: { city: null, office: null, district: null, dcuId: null, meterId: null }, info: [`DCU ${all} 台・連線率 ${pct(r)}`] }
}

export function childrenOf(n: TN, sel: Selection): TN[] {
  if (n.kind === 'root') {
    return cityStats().filter((c) => c.dcuTotal > 0).map((c): TN => ({
      key: c.name, kind: 'city', label: c.name, sub: pct(c.onlineRate), health: c.severity, rate: c.onlineRate * 100,
      meters: metersOf(DCUS.filter((d) => d.city === c.name).map((d) => d.id)), bad: c.dcuTotal - c.dcuOnline,
      pick: { city: c.name, office: null, district: null, dcuId: null, meterId: null },
      info: [`DCU ${c.dcuTotal} 台・斷線 ${c.dcuTotal - c.dcuOnline}`, `DCU 連線率 ${pct(c.onlineRate)}`],
    })).sort(worst)
  }
  if (n.kind === 'city') {
    return officesOfCity(n.key).map((o): TN => {
      const r = o.dcus.filter((d) => d.online).length / o.dcus.length
      return { key: `${n.key}|${o.code}`, kind: 'office', label: officeLabel(o.code).replace(/\(.*\)/, ''), sub: pct(r), health: rateHealth(r), rate: r * 100,
        meters: metersOf(o.dcus.map((d) => d.id)), bad: o.dcus.filter((d) => !d.online).length, pick: { city: n.key, office: o.code, dcuId: null, meterId: null },
        info: [officeLabel(o.code), `${n.key}・DCU ${o.dcus.length} 台`, `DCU 連線率 ${pct(r)}`] }
    }).sort(worst)
  }
  if (n.kind === 'office') {
    const [city, code] = n.key.split('|')
    const g = officesOfCity(city).find((o) => o.code === code)
    const ds = (g?.dcus ?? []).filter((d) => !sel.district || sel.city !== city || d.district === sel.district)
    return ds.map(dcuNode).sort(worst)
  }
  if (n.kind === 'dcu') {
    // 白名單電表＋它台連入（白名單屬別台、實際連到本台）
    const wl = metersExpectedAll(n.key).map((m) => meterNode(m, n, false))
    const inb = metersOfDcu(n.key).filter((m) => m.expectedDcuId !== n.key && !m.disabled).map((m) => meterNode(m, n, true))
    return [...wl, ...inb].sort(worst)
  }
  return []
}

export function dcuNode(d: Dcu): TN {
  const s = dcuStat(d.id), h = dcuHealth(d)
  return { key: d.id, kind: 'dcu', label: d.id, sub: d.online ? `${s.connectRate.toFixed(1)}%` : '斷線', health: h, rate: d.online ? s.connectRate : 0, meters: s.total, bad: s.total - s.online,
    pick: { city: d.city, office: d.officeCode, district: d.district, dcuId: d.id, meterId: null },
    info: [`${d.city}${d.district}`, d.online ? `電表連線率 ${s.connectRate.toFixed(1)}%（${s.online}/${s.total}）` : `斷線，最後連線 ${d.lastSeen.replace(/-/g, '/')}`] }
}

function meterNode(m: Meter, dcu: TN, inbound: boolean): TN {
  const h = meterHealth(m)
  const cross: TN['cross'] = inbound ? { dir: 'in', peer: m.expectedDcuId } : m.dcuId !== m.expectedDcuId && !m.disabled ? { dir: 'out', peer: m.dcuId } : undefined
  const sub = cross ? (cross.dir === 'in' ? '它台連入' : '連入它台') : h === 'normal' ? '連線' : h === 'off' ? '斷線' : h === 'none' ? '停用' : '歸屬錯誤'
  const rel = cross?.dir === 'in' ? `它台連入：白名單屬 ${m.expectedDcuId}，實際連到本台 ${dcu.key}`
    : cross?.dir === 'out' ? `連入它台：白名單屬本台 ${dcu.key}，實際連到 ${m.dcuId}` : `收容 DCU ${m.dcuId}`
  return { key: m.id, kind: 'meter', label: m.id.slice(-6), sub, health: h, rate: m.online ? 100 : 0, meters: 1, cross,
    pick: { ...dcu.pick, dcuId: dcu.key, meterId: m.id },
    info: [m.id, m.disabled ? '停用' : m.online ? '連線' : `斷線，最後連線 ${m.last.replace(/-/g, '/')}`, rel] }
}

/** 某台 DCU 的跨台連線彙整（依對方 DCU 分組） */
export interface CrossPeer { peer: string; out: number; in: number }
export function crossOf(dcuId: string): CrossPeer[] {
  const m = new Map<string, CrossPeer>()
  const get = (id: string) => { let x = m.get(id); if (!x) m.set(id, (x = { peer: id, out: 0, in: 0 })); return x }
  for (const x of metersExpectedOf(dcuId)) if (!x.disabled) get(x.dcuId).out++
  for (const x of metersOfDcu(dcuId)) if (x.expectedDcuId !== dcuId && !x.disabled) get(x.expectedDcuId).in++
  return [...m.values()].sort((a, b) => b.out + b.in - (a.out + a.in))
}

/** 目前選取沿線的節點：全台 → 縣市 → 區處（縣市只有一個區處時自動帶入）→ DCU → 電表 */
export function pathOf(sel: Selection): TN[] {
  const path = [rootNode()]
  const step = (find: (k: TN[]) => TN | undefined) => {
    const kids = childrenOf(path[path.length - 1], sel)
    const c = find(kids); if (c) path.push(c); return !!c
  }
  if (!sel.city || !step((k) => k.find((c) => c.key === sel.city))) return path
  if (!step((k) => k.find((o) => o.key.endsWith('|' + sel.office)) ?? (k.length === 1 ? k[0] : undefined))) return path
  if (!sel.dcuId || !step((k) => k.find((d) => d.key === sel.dcuId))) return path
  if (sel.meterId) step((k) => k.find((m) => m.key === sel.meterId))
  return path
}

/* =====================================================================
 * 版面：倒掛圓錐
 * ===================================================================== */
const LEVEL_H = 30
const NR: Record<Kind, number> = { root: 2.4, city: 1.7, office: 1.6, dcu: 1.2, meter: 0.95 }
/** 同一圈相鄰節點的弧長（決定圈的半徑） */
const GAP: Record<Kind, number> = { root: 0, city: 13, office: 16, dcu: 8.5, meter: 7 }
const PAGE = 36
const GHOST_MAX = 10
const ringR = (n: number, kind: Kind) => (n <= 1 ? 0 : Math.max(10, (n * GAP[kind]) / (2 * Math.PI)))
const W_BUCKETS = [1.2, 2, 3, 4.5]

interface PN {
  n: TN; p: THREE.Vector3; r: number; ghost: boolean; path: boolean; focus: boolean; label: boolean; peer?: boolean
  /** 長出來的來源節點（收放動畫用）；end＝版面上的最終位置（p 在動畫中會被改動） */
  par?: string; end?: THREE.Vector3
  /** 掛在哪一圈上（圓心＝父節點最終位置）：同圈換選取時沿圓弧轉過去，像轉盤 */
  ring?: { c: THREE.Vector3; R: number }
}
/** 跨台連線：actual＝電表實際連到的 DCU（紫實線）；owner＝白名單應屬的 DCU（紫虛線） */
interface PX { a: THREE.Vector3; b: THREE.Vector3; kind: 'actual' | 'owner' }
interface PL { a: THREE.Vector3; b: THREE.Vector3; color: string; w: number; ghost: boolean; path: boolean; alarm: boolean }
export interface ConePager { level: number; title: string; page: number; pages: number; total: number; parent: string }
/** 電表轉盤：焦點是電表時，同一圈（同一頁）的電表依圈上順序排列，si＝目前焦點 */
export interface ConeDial { items: TN[]; si: number; dcu: TN }
interface Layout { nodes: PN[]; links: PL[]; cross: PX[]; mainR: number; target: THREE.Vector3; dist: number; pagers: ConePager[]; path: TN[]; dial: ConeDial | null }

type Pages = Record<number, { parent: string; page: number }>

function layoutCone(sel: Selection, opt: ConeOpt, pages: Pages): Layout {
  const path = pathOf(sel)
  const k = path.length - 1
  // 焦點是電表時至少留一層上游，轉盤那一圈才看得到
  const top = Math.max(0, k - (path[k].kind === 'meter' ? Math.max(1, opt.up) : opt.up))
  const shown = (t: TN, onPath: boolean) => onPath || opt.tiers[t.health]
  const nodes: PN[] = [], links: PL[] = [], pagers: ConePager[] = [], cross: PX[] = []
  const dcuPos = new Map<string, THREE.Vector3>()
  const pos: THREE.Vector3[] = [new THREE.Vector3(0, 0, 0)]
  const posRing: (PN['ring'] | undefined)[] = [undefined]
  let dial: ConeDial | null = null
  const lineW = (m: number, max: number, kind: Kind) => {
    if (kind === 'meter') return W_BUCKETS[0]
    const w = 1 + 3.6 * Math.sqrt(m / Math.max(max, 1))
    return W_BUCKETS.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a))
  }
  let mainR = 0

  for (let i = 0; i <= k; i++) {
    const parent = path[i], pp = pos[i]
    if (i >= top) nodes.push({ n: parent, p: pp, r: NR[parent.kind], ghost: false, path: true, focus: i === k, label: true, par: path[i - 1]?.key, ring: posRing[i] })
    if (i >= top && parent.kind === 'dcu') dcuPos.set(parent.key, pp)
    const next = path[i + 1]
    const all = childrenOf(parent, sel).filter((c) => shown(c, c.key === next?.key))
    if (!all.length) break
    // 分頁：手動翻過就用手動頁，否則翻到選中的那頁
    const pagesN = Math.ceil(all.length / PAGE)
    let page = 0
    const man = pages[i]
    if (man && man.parent === parent.key) page = Math.min(man.page, pagesN - 1)
    else if (next) page = Math.floor(all.findIndex((c) => c.key === next.key) / PAGE)
    let kids = all.slice(page * PAGE, page * PAGE + PAGE)
    if (next && !kids.some((c) => c.key === next.key)) kids = [next, ...kids.slice(0, PAGE - 1)]
    if (pagesN > 1) pagers.push({ level: i, title: `${parent.label} 的${KIND_LABEL[kids[0].kind]}`, page, pages: pagesN, total: all.length, parent: parent.key })

    const kind = kids[0].kind
    const R = ringR(kids.length, kind)
    // 有選中的子節點→轉到正前方；沒有→整圈對稱展開（2 個時左右排開，不會前後重疊）
    const si = next ? Math.max(0, kids.findIndex((c) => c.key === next.key)) : (kids.length - 1) / 2
    const maxM = Math.max(...kids.map((c) => c.meters))
    const isMain = i === k
    if (isMain) mainR = R
    const ringPos = kids.map((_, j) => {
      const a = ((j - si) / kids.length) * Math.PI * 2
      return new THREE.Vector3(pp.x + Math.sin(a) * R, pp.y - LEVEL_H, pp.z + Math.cos(a) * R)
    })
    const ring = R > 1 ? { c: pp.clone(), R } : undefined
    if (next) { pos.push(ringPos[si]); posRing.push(ring) }
    if (next?.kind === 'meter') dial = { items: kids, si, dcu: parent }
    if (i < top) continue

    kids.forEach((c, j) => {
      const onPath = c.key === next?.key
      if (!onPath) nodes.push({ n: c, p: ringPos[j], r: NR[c.kind], ghost: false, path: false, focus: false, label: true, par: parent.key, ring })
      links.push({ a: pp, b: ringPos[j], color: TIER[c.health], w: lineW(c.meters, maxM, c.kind), ghost: false, path: onPath, alarm: c.health === 'off' || c.health === 'alert' })
      if (c.kind === 'dcu') dcuPos.set(c.key, ringPos[j])
    })

    // 電表圈：把跨台連線拉到對方 DCU（對方不在畫面上就在本台兩側補一個節點）
    if (kind === 'meter') {
      let side = 0
      kids.forEach((c, j) => {
        if (!c.cross) return
        let b = dcuPos.get(c.cross.peer)
        if (!b) {
          const d = dcuById.get(c.cross.peer); if (!d) return
          const q = side++, sgn = q % 2 ? -1 : 1, a = sgn * (Math.PI / 2 + Math.floor(q / 2) * 0.32), rr = R + 16
          b = new THREE.Vector3(pp.x + Math.sin(a) * rr, pp.y - LEVEL_H * 0.35, pp.z + Math.cos(a) * rr)
          dcuPos.set(d.id, b)
          nodes.push({ n: dcuNode(d), p: b, r: NR.dcu, ghost: false, path: false, focus: false, label: true, peer: true, par: parent.key })
        }
        cross.push({ a: ringPos[j], b, kind: c.cross.dir === 'out' ? 'actual' : 'owner' })
      })
    }

    // 下游第二層：在每個子節點底下淡淡掛一圈（最多 GHOST_MAX 個）
    if (isMain && opt.down >= 2 && kind !== 'meter') {
      const spacing = kids.length > 1 ? (2 * Math.PI * R) / kids.length : 30
      kids.forEach((c, j) => {
        const g = childrenOf(c, sel).filter((x) => shown(x, false)).slice(0, c.kind === 'dcu' ? 6 : GHOST_MAX)
        if (!g.length) return
        const gr = Math.min(ringR(g.length, g[0].kind) * 0.6, spacing * 0.42)
        const gm = Math.max(...g.map((x) => x.meters))
        const cp = ringPos[j]
        const a0 = Math.atan2(cp.x - pp.x, cp.z - pp.z)
        g.forEach((x, q) => {
          const a = a0 + (q / g.length) * Math.PI * 2
          const p = new THREE.Vector3(cp.x + Math.sin(a) * gr, cp.y - LEVEL_H * 0.8, cp.z + Math.cos(a) * gr)
          nodes.push({ n: x, p, r: NR[x.kind] * 0.85, ghost: true, path: false, focus: false, label: false, par: c.key })
          links.push({ a: cp, b: p, color: TIER[x.health], w: lineW(x.meters, gm, x.kind), ghost: true, path: false, alarm: false })
        })
      })
    }
  }

  const fp = pos[Math.min(k, pos.length - 1)]
  const hasKids = links.some((l) => l.a === fp && !l.ghost)
  const target = hasKids ? fp.clone().add(new THREE.Vector3(0, -LEVEL_H * (opt.down >= 2 ? 0.85 : 0.55), 0)) : fp.clone()
  // 電表焦點：鏡頭拉近，兩側鄰居電表也在畫面裡
  const dist = hasKids ? Math.min(380, Math.max(120, mainR * 2.7 + 80)) : dial ? 86 : 100
  for (const n of nodes) n.end = n.p.clone()
  return { nodes, links, cross, mainR, target, dist, pagers, path, dial }
}

/* =====================================================================
 * 繪製
 * ===================================================================== */
const texCache = new Map<string, THREE.Texture>()
export function discTex(fill: string, stroke: string, mark: '' | 'alarm' | 'out' | 'in' | 'none') {
  const key = fill + stroke + mark
  let t = texCache.get(key)
  if (t) return t
  const s = 128, c = document.createElement('canvas'); c.width = c.height = s
  const g = c.getContext('2d')!
  g.beginPath(); g.arc(s / 2, s / 2, s * 0.42, 0, Math.PI * 2)
  g.fillStyle = fill; g.fill()
  g.lineWidth = s * 0.06; g.strokeStyle = stroke
  if (mark === 'none') g.setLineDash([s * 0.1, s * 0.07])
  g.stroke(); g.setLineDash([])
  if (mark === 'alarm') {
    g.beginPath(); g.arc(s / 2, s / 2, s * 0.17, 0, Math.PI * 2); g.fillStyle = ALARM_RED; g.fill()
    g.lineWidth = s * 0.035; g.strokeStyle = '#ffffff'; g.stroke()
  } else if (mark === 'out' || mark === 'in') {
    // 紫色箭頭：↗ 連入它台（往外）、↙ 它台連入（往內）
    g.lineWidth = s * 0.08; g.strokeStyle = CROSS; g.lineCap = 'round'; g.lineJoin = 'round'
    const a = s * 0.3, b = s * 0.7
    const [x0, y0, x1, y1] = mark === 'out' ? [a, b, b, a] : [b, a, a, b]
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke()
    const dx = Math.sign(x1 - x0) * s * 0.17, dy = Math.sign(y1 - y0) * s * 0.17
    g.beginPath(); g.moveTo(x1 - dx, y1); g.lineTo(x1, y1); g.lineTo(x1, y1 - dy); g.stroke()
  }
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  texCache.set(key, t)
  return t
}
/** 節點灰階＝類型（參考稿以灰階分服務類型） */
const KIND_FILL: Record<Kind, string> = { root: '#374151', city: '#4b5563', office: '#6b7280', dcu: '#a3acb9', meter: '#e2e7ee' }
const STROKE = '#1f2937'
const mixBg = (c: string, k: number) => '#' + new THREE.Color(c).lerp(new THREE.Color(BG), k).getHexString()

interface Built {
  group: THREE.Group; anim: ((t: number) => void)[]; pickables: PN[]; mats: LineMaterial[]; labels: CSS2DObject[]
  /** 收放動畫：回傳 false 表示播完 */
  step: (now: number) => boolean
}

const ENTER_MS = 650, EXIT_MS = 420
const easeOut = (k: number) => 1 - Math.pow(1 - k, 3)

function nodeTexOf(p: PN) {
  const n = p.n
  const mark = n.health === 'none' ? 'none' : n.cross ? n.cross.dir : n.health === 'off' || n.health === 'alert' ? 'alarm' : ''
  let fill = KIND_FILL[n.kind], stroke = STROKE
  if (n.health === 'none') { fill = '#f8fafc'; stroke = '#94a3b8' }
  if (p.focus) { fill = PATH_BLUE; stroke = '#1e3a8a' }
  if (p.ghost) { fill = mixBg(fill, 0.5); stroke = mixBg(stroke, 0.55) }
  return discTex(fill, stroke, mark as Parameters<typeof discTex>[2])
}

/** 一組可逐格更新的粗線（動畫中直接改 instance buffer，不重建幾何） */
function liveLines(segs: () => number[], m: LineMaterial, dashed: boolean) {
  const geo = new LineSegmentsGeometry().setPositions(segs())
  const ls = new LineSegments2(geo, m); ls.frustumCulled = false
  if (dashed) ls.computeLineDistances()
  const update = (final: boolean) => {
    const arr = segs()
    const buf = (geo.attributes.instanceStart as THREE.InterleavedBufferAttribute).data
    ;(buf.array as Float32Array).set(arr); buf.needsUpdate = true
    if (final) { geo.computeBoundingSphere(); if (dashed) ls.computeLineDistances() }
  }
  return { ls, update }
}

/**
 * prev＝上一個場景各節點目前的位置：留下的節點從原位滑到新位置，
 * 新長出的節點從來源節點（par）的位置一路展開、由小變大。
 */
function buildContent(L: Layout, res: THREE.Vector2, prev: Map<string, THREE.Vector3> | null): Built {
  const group = new THREE.Group()
  const anim: Built['anim'] = []
  const mats: LineMaterial[] = []
  const labels: CSS2DObject[] = []
  const lineMat = (p: ConstructorParameters<typeof LineMaterial>[0]) => {
    const m = new LineMaterial(p); m.fog = true; m.resolution.copy(res); mats.push(m); return m
  }
  const byKey = new Map(L.nodes.map((p) => [p.n.key, p]))
  const startMemo = new Map<string, THREE.Vector3>()
  const startOf = (p: PN, depth = 0): THREE.Vector3 => {
    let v = startMemo.get(p.n.key)
    if (v) return v
    const par = p.par ? byKey.get(p.par) : undefined
    v = prev?.get(p.n.key)?.clone() ?? (prev && par && depth < 8 ? startOf(par, depth + 1).clone() : p.end!.clone())
    startMemo.set(p.n.key, v); return v
  }
  const anims = L.nodes.map((p) => {
    const from = startOf(p), born = !!prev && !prev.has(p.n.key)
    // 原本就在同一圈上：沿圓弧轉到新位置（轉盤），不走弦線
    let arc: { a0: number; da: number } | undefined
    const g = p.ring
    if (g && !born && Math.abs(from.y - p.end!.y) < 0.5 && Math.abs(Math.hypot(from.x - g.c.x, from.z - g.c.z) - g.R) < 0.5) {
      const a0 = Math.atan2(from.x - g.c.x, from.z - g.c.z), a1 = Math.atan2(p.end!.x - g.c.x, p.end!.z - g.c.z)
      let da = a1 - a0
      while (da > Math.PI) da -= Math.PI * 2
      while (da < -Math.PI) da += Math.PI * 2
      if (Math.abs(da) > 1e-3) arc = { a0, da }
    }
    return { p, from, born, arc }
  })

  // 連線：依（線寬, 是否淡層）分組
  const groups = new Map<string, { links: PL[]; w: number; ghost: boolean; col: number[] }>()
  const pathLinks: PL[] = []
  const tmp = new THREE.Color(), bgC = new THREE.Color(BG)
  const dots: { s: THREE.Sprite; l: PL }[] = []
  for (const l of L.links) {
    const key = l.w + '|' + l.ghost
    let g = groups.get(key); if (!g) groups.set(key, (g = { links: [], w: l.w, ghost: l.ghost, col: [] }))
    g.links.push(l)
    tmp.set(l.color); if (l.ghost) tmp.lerp(bgC, 0.45)
    g.col.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b)
    if (l.path) pathLinks.push(l)
    if (l.alarm) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: discTex(ALARM_RED, '#ffffff', ''), alphaTest: 0.5, fog: true }))
      s.scale.setScalar(1.25); s.renderOrder = 2; group.add(s); dots.push({ s, l })
    }
  }
  const segsOf = (ls: { a: THREE.Vector3; b: THREE.Vector3 }[]) => () => { const o: number[] = []; for (const l of ls) o.push(l.a.x, l.a.y, l.a.z, l.b.x, l.b.y, l.b.z); return o }
  const updaters: ((final: boolean) => void)[] = []
  for (const g of groups.values()) {
    const m = lineMat({ vertexColors: true, linewidth: g.w, transparent: g.ghost, opacity: g.ghost ? 0.55 : 0.9, depthWrite: !g.ghost })
    const { ls, update } = liveLines(segsOf(g.links), m, false)
    ls.geometry.setColors(g.col)
    group.add(ls); updaters.push(update)
  }
  if (pathLinks.length) {
    const m = lineMat({ color: PATH_BLUE, linewidth: 2.4, dashed: true, dashSize: 1.6, gapSize: 1.3 })
    const { ls, update } = liveLines(segsOf(pathLinks), m, true)
    ls.renderOrder = 1; group.add(ls); updaters.push(update)
    anim.push((t) => { m.dashOffset = -t * 5 })
  }
  // 跨台連線：實際連入＝紫實線，白名單應屬＝紫虛線
  for (const kind of ['actual', 'owner'] as const) {
    const xs = L.cross.filter((x) => x.kind === kind)
    if (!xs.length) continue
    const m = lineMat(kind === 'actual' ? { color: CROSS, linewidth: 2 } : { color: CROSS, linewidth: 1.6, dashed: true, dashSize: 1.1, gapSize: 0.9 })
    const { ls, update } = liveLines(segsOf(xs), m, kind === 'owner')
    ls.renderOrder = 1; group.add(ls); updaters.push(update)
  }

  // 節點
  const follow: { p: PN; s: THREE.Sprite; extras: THREE.Object3D[]; label?: CSS2DObject; born: boolean; from: THREE.Vector3; arc?: { a0: number; da: number } }[] = []
  for (const { p, from, born, arc } of anims) {
    const n = p.n
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: nodeTexOf(p), alphaTest: 0.5, fog: true }))
    s.scale.setScalar((p.r * 2) / 0.84)
    group.add(s)
    const extras: THREE.Object3D[] = []
    // 跨台的對方 DCU：紫色水平環；路徑上的節點：藍色水平環（參考稿的綠色橢圓環）
    if (p.peer) extras.push(horizRing(p.r * 1.75, lineMat({ color: CROSS, linewidth: 1.8 })))
    if (p.path) {
      extras.push(horizRing(p.r * 1.75, lineMat({ color: p.focus ? PATH_BLUE : '#60a5fa', linewidth: p.focus ? 2.4 : 1.6 })))
      if (p.focus) {
        const pm = new THREE.LineBasicMaterial({ color: PATH_BLUE, transparent: true, depthWrite: false, fog: true })
        const pulse = new THREE.LineLoop(circleGeo(1), pm); extras.push(pulse)
        anim.push((t) => { const q = (t * 0.7) % 1; pulse.scale.setScalar(p.r * (1.8 + q * 2.4)); pm.opacity = 0.8 * (1 - q) })
      }
    }
    extras.forEach((x) => group.add(x))
    let label: CSS2DObject | undefined
    if (p.label) {
      const el = document.createElement('div')
      el.className = 'oc-label' + (p.focus ? ' oc-focus' : p.path ? ' oc-path' : '') + (n.kind === 'meter' ? ' oc-sm' : '')
      const sub = n.kind === 'root' ? '' : `<i style="color:${n.health === 'normal' ? '#64748b' : TIER[n.health] === TIER.none ? '#94a3b8' : TIER[n.health]}">${n.sub}</i>`
      el.innerHTML = `<b>${n.label}</b>${sub}`
      label = new CSS2DObject(el); label.center.set(0.5, 1)
      group.add(label); labels.push(label)
    }
    follow.push({ p, s, extras, label, born, from, arc })
  }

  // 依動畫進度把所有東西擺到位
  const place = (k: number, final: boolean) => {
    const e = easeOut(k)
    for (const f of follow) {
      if (f.arc && f.p.ring && !final) {
        const a = f.arc.a0 + f.arc.da * e, g = f.p.ring
        f.p.p.set(g.c.x + Math.sin(a) * g.R, f.p.end!.y, g.c.z + Math.cos(a) * g.R)
      } else f.p.p.lerpVectors(f.from, f.p.end!, e)
      const sc = f.born ? 0.15 + 0.85 * e : 1
      f.s.position.copy(f.p.p); f.s.scale.setScalar(((f.p.r * 2) / 0.84) * sc)
      f.extras.forEach((x) => x.position.copy(f.p.p))
      if (f.label) {
        f.label.position.set(f.p.p.x, f.p.p.y + f.p.r * 1.05 + 0.4, f.p.p.z)
        f.label.element.style.visibility = f.born && k < 0.6 ? 'hidden' : 'visible'
      }
    }
    for (const d of dots) d.s.position.lerpVectors(d.l.a, d.l.b, 0.5)
    updaters.forEach((u) => u(final))
  }
  let t0 = -1
  const animated = !!prev
  place(animated ? 0 : 1, !animated)
  const step = (now: number) => {
    if (!animated) return false
    if (t0 < 0) t0 = now
    const k = Math.min(1, (now - t0) / ENTER_MS)
    place(k, k >= 1)
    return k < 1
  }
  return { group, anim, pickables: L.nodes, mats, labels, step }
}

/**
 * 收合動畫：上一個場景裡、新場景沒有的節點，縮回仍存在的最近祖先，再淡出移除。
 */
function buildExit(old: Built, next: Built, res: THREE.Vector2): { group: THREE.Group; step: (now: number) => boolean; mats: LineMaterial[] } | null {
  const nextPos = new Map(next.pickables.map((p) => [p.n.key, p.end!]))
  const oldBy = new Map(old.pickables.map((p) => [p.n.key, p]))
  const gone = old.pickables.filter((p) => !nextPos.has(p.n.key))
  if (!gone.length) return null
  const targetOf = (p: PN): THREE.Vector3 => {
    let q: PN | undefined = p
    for (let i = 0; i < 8 && q; i++) { const v = nextPos.get(q.n.key); if (v) return v; q = q.par ? oldBy.get(q.par) : undefined }
    return p.p
  }
  const group = new THREE.Group()
  const mats: LineMaterial[] = []
  // 每個消失節點：從目前位置縮回目標，並畫一條連回來源的線
  const items = gone.map((p) => {
    const from = p.p.clone(), to = targetOf(p).clone()
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: nodeTexOf(p), transparent: true, depthWrite: false, fog: true }))
    group.add(s)
    const par = p.par ? oldBy.get(p.par) : undefined
    const pFrom = par ? par.p.clone() : from, pTo = par ? targetOf(par).clone() : to
    return { p, from, to, s, pFrom, pTo, cur: new THREE.Vector3(), pc: new THREE.Vector3() }
  })
  const m = new LineMaterial({ color: '#94a3b8', linewidth: 1.2, transparent: true, opacity: 0.6, depthWrite: false }); m.fog = true; m.resolution.copy(res); mats.push(m)
  const segs = () => { const o: number[] = []; for (const it of items) o.push(it.pc.x, it.pc.y, it.pc.z, it.cur.x, it.cur.y, it.cur.z); return o }
  const place = (k: number) => {
    const e = k * k
    for (const it of items) {
      it.cur.lerpVectors(it.from, it.to, e); it.pc.lerpVectors(it.pFrom, it.pTo, e)
      it.s.position.copy(it.cur); it.s.scale.setScalar(((it.p.r * 2) / 0.84) * (1 - 0.8 * e))
      ;(it.s.material as THREE.SpriteMaterial).opacity = 1 - e
    }
    m.opacity = 0.6 * (1 - e)
  }
  place(0)
  const { ls, update } = liveLines(segs, m, false)
  group.add(ls)
  let t0 = -1
  const step = (now: number) => {
    if (t0 < 0) t0 = now
    const k = Math.min(1, (now - t0) / EXIT_MS)
    place(k); update(false)
    return k < 1
  }
  return { group, step, mats }
}

let unitCircle: THREE.BufferGeometry | null = null
function circleGeo(r: number) {
  if (!unitCircle) {
    const pts: THREE.Vector3[] = []
    for (let i = 0; i < 64; i++) { const a = (i / 64) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))) }
    unitCircle = new THREE.BufferGeometry().setFromPoints(pts)
  }
  void r
  return unitCircle
}
function horizRing(r: number, m: LineMaterial) {
  const pos: number[] = []
  for (let i = 0; i < 48; i++) {
    const a0 = (i / 48) * Math.PI * 2, a1 = ((i + 1) / 48) * Math.PI * 2
    pos.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r)
  }
  return new LineSegments2(new LineSegmentsGeometry().setPositions(pos), m)
}
function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    if (o instanceof CSS2DObject) o.element.remove()
    const anyO = o as THREE.Mesh
    if (anyO.geometry && anyO.geometry !== unitCircle) anyO.geometry.dispose()
    const m = anyO.material as THREE.Material | undefined
    if (m) m.dispose() // 貼圖有快取，不釋放
  })
}

/* =====================================================================
 * 元件
 * ===================================================================== */
const VIEW_DIR: Record<ConeView, THREE.Vector3> = {
  explore: new THREE.Vector3(0, 0.4, 1).normalize(),
  top: new THREE.Vector3(0, 1, 0.02).normalize(), // 不能剛好垂直，OrbitControls 會失去方位
}
/** 俯視只看焦點以下：依主圈半徑（加上底下淡淡那圈）決定高度，小圈也能放大看清楚 */
const viewDist = (L: Layout, v: ConeView) => (v === 'top' ? Math.max(80, (L.mainR + 18) * 3.4) : L.dist)

export function OpsCone3D({ sel, opt, onPick, onHover, hoverCity, view = 'explore' }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const eng = useRef<Engine | null>(null)
  const [pages, setPages] = useState<Pages>({})
  const [help, setHelp] = useState(false)

  // 俯視時上層的圈離鏡頭近、會蓋住焦點的星爆：只畫焦點以下（回上層用左側路徑或再點一次焦點）
  const L = useMemo(() => layoutCone(sel, view === 'top' ? { ...opt, up: 0 } : opt, pages), [sel, opt, pages, view])

  const lastPathKey = useRef('')
  useEffect(() => {
    const e = createEngine(wrapRef.current!)
    eng.current = e
    lastPathKey.current = '' // StrictMode 會重建引擎：重建後要重新對準
    return () => { e.destroy(); eng.current = null }
  }, [])

  // 互動回呼：點選展開、再點一次已選節點收合
  const cb = useRef({ onPick, onHover, path: L.path }); cb.current = { onPick, onHover, path: L.path }
  useEffect(() => {
    if (!eng.current) return
    eng.current.handlers = {
      pick: (p) => {
        const { path, onPick } = cb.current
        const idx = path.findIndex((x) => x.key === p.n.key)
        if (idx === path.length - 1 && idx > 0) onPick(collapse(path[idx].kind))
        else onPick(p.n.pick)
      },
      hover: (h) => cb.current.onHover(h),
    }
  }, [])

  // 選取或視角改變 → 鏡頭轉到該視角對準焦點；只翻頁或改篩選時不動鏡頭
  const lastView = useRef<ConeView | null>(null)
  useEffect(() => { eng.current?.setContent(L) }, [L])
  useEffect(() => {
    const e = eng.current; if (!e) return
    const pk = L.path.map((x) => x.key).join('/')
    const moved = pk !== lastPathKey.current || view !== lastView.current
    lastPathKey.current = pk; lastView.current = view
    if (moved) e.flyTo(L.target, viewDist(L, view), VIEW_DIR[view])
  }, [L, view])

  const pathDcu = L.path.find((x) => x.kind === 'dcu')?.key ?? null

  // 電表焦點＝轉盤模式：不能拖曳，用轉盤／←→／滾輪切換同一圈的電表
  const dial = L.dial
  useEffect(() => { eng.current?.setLocked(!!dial) }, [dial])
  const spin = (d: number) => {
    if (!dial) return
    const n = dial.items.length
    onPick(dial.items[(((dial.si + d) % n) + n) % n].pick)
  }
  const spinRef = useRef(spin); spinRef.current = spin
  useEffect(() => {
    if (!dial) return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'ArrowRight') { e.preventDefault(); spinRef.current(1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); spinRef.current(-1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [!!dial])

  useEffect(() => {
    const p = hoverCity ? L.nodes.find((x) => x.n.kind === 'city' && x.n.key === hoverCity && !x.ghost) : undefined
    eng.current?.setHighlight(p ? p.p : null, p ? p.r : 0)
  }, [hoverCity, L])

  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: BG }}>
      <style>{LABEL_CSS}</style>
      <div ref={wrapRef} className="absolute inset-0" />

      <SearchBox onPick={onPick} />
      <div className="absolute left-[282px] top-3">
        <button onClick={() => setHelp((v) => !v)} className="h-9 px-3 rounded-md border flex items-center gap-1.5 text-[12.5px] shrink-0"
          style={{ background: help ? '#e0ecff' : '#fff', borderColor: CC.line, color: CC.text }}>
          <HelpCircle size={14} />說明
        </button>
      </div>
      {help && <HelpCard onClose={() => setHelp(false)} />}

      {/* 分頁（同一圈超過 36 個時） */}
      <div className="absolute right-3 top-3 flex flex-col items-end gap-1.5">
        <button onClick={() => eng.current?.flyTo(L.target, viewDist(L, view), VIEW_DIR[view])} title="回到預設視角" className="h-8 w-8 grid place-items-center rounded-md border bg-white" style={{ borderColor: CC.line, color: CC.sub }}>
          <Crosshair size={15} />
        </button>
        {L.pagers.map((pg) => (
          <div key={pg.level} className="flex items-center gap-1.5 h-8 px-2.5 rounded-md border bg-white text-[12px]" style={{ borderColor: CC.line }}>
            <span className="truncate max-w-[150px]" style={{ color: CC.sub }}>{pg.title}</span>
            <button disabled={pg.page <= 0} className="disabled:opacity-30" onClick={() => setPages((s) => ({ ...s, [pg.level]: { parent: pg.parent, page: pg.page - 1 } }))}><ChevronLeft size={14} /></button>
            <span className="cc-num"><b>{pg.page + 1}</b>/{pg.pages}</span>
            <button disabled={pg.page >= pg.pages - 1} className="disabled:opacity-30" onClick={() => setPages((s) => ({ ...s, [pg.level]: { parent: pg.parent, page: pg.page + 1 } }))}><ChevronRight size={14} /></button>
            <span className="cc-num" style={{ color: CC.sub }}>共 {pg.total}</span>
          </div>
        ))}
      </div>

      {sel.district && (
        <button onClick={() => onPick({ district: null, dcuId: null, meterId: null })} className="absolute left-3 top-[52px] h-8 px-3 rounded-md flex items-center gap-1.5 text-[12px] border bg-white"
          style={{ borderColor: CC.line, color: CC.text }}>
          行政區：{sel.district}<X size={13} />
        </button>
      )}

      {pathDcu && <CrossCard dcuId={pathDcu} onPick={onPick} />}
      {dial && <MeterDial dial={dial} onSpin={spin} onPick={onPick} />}
    </div>
  )
}

/** 再點一次已選節點：收合回上一層 */
function collapse(kind: Kind): Partial<Selection> {
  if (kind === 'city') return { city: null, office: null, district: null, dcuId: null, meterId: null }
  if (kind === 'office') return { office: null, district: null, dcuId: null, meterId: null }
  if (kind === 'dcu') return { dcuId: null, meterId: null }
  return { meterId: null }
}

/** 選到 DCU 時：列出與它有跨台連線（歸屬錯誤）的 DCU，點了跳過去 */
export function CrossCard({ dcuId, onPick }: { dcuId: string; onPick: (p: Partial<Selection>) => void }) {
  const peers = useMemo(() => crossOf(dcuId), [dcuId])
  const out = peers.reduce((a, p) => a + p.out, 0), inn = peers.reduce((a, p) => a + p.in, 0)
  return (
    <div className="absolute left-3 bottom-3 w-[360px] rounded-md border bg-white/95 text-[12px]" style={{ borderColor: CC.line, color: CC.text }}>
      <div className="flex items-center gap-2 px-3 h-9 border-b font-bold whitespace-nowrap" style={{ borderColor: CC.line }}>
        <i className="w-1 h-3.5 rounded-sm" style={{ background: CROSS }} />跨台連線・{dcuId}
        <span className="ml-auto font-normal text-[11px] whitespace-nowrap" style={{ color: CC.sub }}>
          <b style={{ color: CROSS }}>↗</b> 連入它台 <b className="cc-num">{out}</b>　<b style={{ color: CROSS }}>↙</b> 它台連入 <b className="cc-num">{inn}</b>
        </span>
      </div>
      {peers.length === 0 ? <div className="px-3 py-3 text-center" style={{ color: CC.sub }}>無歸屬錯誤電表</div> : (
        <div className="cc-scroll max-h-[168px] overflow-y-auto py-1">
          <div className="grid grid-cols-[1fr_64px_64px] px-3 h-6 items-center text-[11px]" style={{ color: CC.sub }}>
            <span>對方 DCU</span><span className="text-right">連入它台</span><span className="text-right">它台連入</span>
          </div>
          {peers.map((p) => {
            const d = dcuById.get(p.peer)
            return (
              <button key={p.peer} disabled={!d} onClick={() => d && onPick(dcuNode(d).pick)} title={d ? `前往 ${p.peer}（${d.city}${d.district}）` : '不在目前篩選範圍'}
                className="w-full grid grid-cols-[1fr_64px_64px] items-center px-3 h-7 text-left hover:bg-violet-50 disabled:opacity-50">
                <span className="truncate whitespace-nowrap">{p.peer}<span className="ml-1.5 text-[11px]" style={{ color: CC.sub }}>{d ? d.district : '範圍外'}</span></span>
                <span className="cc-num text-right">{p.out || '–'}</span>
                <span className="cc-num text-right">{p.in || '–'}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * 電表轉盤（主畫面底部中央）：露出上半圈的旋鈕，頂端指針＝鏡頭正前方的焦點電表，
 * 右邊刻度＝3D 圈上焦點右側的電表。轉盤跟 3D 那一圈同步沿圓弧轉動；
 * ←→、滾輪、兩側按鈕或點刻度切換（電表層不提供拖曳）。
 */
const DIAL = 420, DIAL_R = 176
export function MeterDial({ dial, onSpin, onPick }: { dial: ConeDial; onSpin: (d: number) => void; onPick: (p: Partial<Selection>) => void }) {
  const { items, si, dcu } = dial
  const n = items.length, cur = items[si]
  const c = DIAL / 2
  // 轉盤角度累加，換選取時走最短方向（跟 3D 圈的轉向一致）
  const rot = useRef<{ dcu: string; deg: number } | null>(null)
  const target = (si / n) * 360
  let deg = target
  if (rot.current && rot.current.dcu === dcu.key) deg = rot.current.deg + ((((target - rot.current.deg) % 360) + 540) % 360) - 180
  rot.current = { dcu: dcu.key, deg }
  const lastWheel = useRef(0)
  const onWheel = (e: React.WheelEvent) => {
    const now = performance.now()
    if (now - lastWheel.current < 160 || Math.abs(e.deltaY) < 2) return
    lastWheel.current = now; onSpin(e.deltaY > 0 ? 1 : -1)
  }
  const col = TIER[cur.health]
  const btn = 'absolute bottom-3 h-10 w-10 grid place-items-center rounded-full border bg-white hover:bg-slate-50 shadow-sm'
  return (
    <div className="absolute -translate-x-1/2 bottom-0 z-10 select-none" style={{ left: `max(50%, ${384 + DIAL / 2}px)` }} onWheel={onWheel} data-dial>
      <div className="relative" style={{ width: DIAL, height: c + 4, overflow: 'hidden' }}>
        <svg width={DIAL} height={DIAL} style={{ position: 'absolute', left: 0, top: 0 }}>
          <circle cx={c} cy={c} r={DIAL_R + 18} fill="rgba(255,255,255,.94)" stroke={CC.lineMid} />
          <circle cx={c} cy={c} r={DIAL_R - 20} fill="#f8fafc" stroke={CC.line} />
          <g style={{ transform: `rotate(${-deg}deg)`, transformOrigin: `${c}px ${c}px`, transition: 'transform .65s cubic-bezier(.33,1,.68,1)' }}>
            {items.map((m, j) => {
              const a = (j / n) * Math.PI * 2, sx = Math.sin(a), sy = -Math.cos(a)
              const on = j === si
              return (
                <g key={m.key} onClick={() => !on && onPick(m.pick)} style={{ cursor: on ? 'default' : 'pointer' }}>
                  <title>{`${m.key}・${m.sub}`}</title>
                  <line x1={c + sx * (DIAL_R - 18)} y1={c + sy * (DIAL_R - 18)} x2={c + sx * (DIAL_R - 10)} y2={c + sy * (DIAL_R - 10)} stroke="#94a3b8" />
                  <circle cx={c + sx * DIAL_R} cy={c + sy * DIAL_R} r={13} fill="transparent" />
                  <circle cx={c + sx * DIAL_R} cy={c + sy * DIAL_R} r={on ? 8.5 : 5.6} fill={on ? PATH_BLUE : TIER[m.health]}
                    stroke={m.cross ? CROSS : on ? '#1e3a8a' : '#fff'} strokeWidth={m.cross ? 2.4 : 1.4} />
                </g>
              )
            })}
          </g>
          {/* 指針：固定在頂端＝鏡頭正前方 */}
          <path d={`M${c - 8} ${c - DIAL_R - 17} L${c + 8} ${c - DIAL_R - 17} L${c} ${c - DIAL_R - 7} Z`} fill={PATH_BLUE} />
        </svg>
        {/* 讀數 */}
        <div className="absolute left-0 right-0 text-center leading-tight pointer-events-none" style={{ bottom: 16 }}>
          <div className="text-[12.5px]" style={{ color: CC.sub }}>{dcu.key}・第 <span className="cc-num">{si + 1}/{n}</span> 具</div>
          <div className="cc-num text-[21px] font-bold mt-1" style={{ color: '#1d4ed8' }}>{cur.key}</div>
          <div className="text-[13.5px] mt-1 whitespace-nowrap" style={{ color: col === TIER.none ? CC.sub : col }}>
            {cur.sub}{cur.cross && <b className="ml-1" style={{ color: CROSS }}>{cur.cross.dir === 'out' ? '↗連入它台' : '↙它台連入'}</b>}
          </div>
          <div className="text-[11px] mt-1.5" style={{ color: CC.sub }}>← → 或滾輪轉動</div>
        </div>
        <button className={btn} style={{ left: c - DIAL_R + 6, borderColor: CC.line, color: CC.text }} onClick={() => onSpin(-1)} title="上一顆（←）"><ChevronLeft size={20} /></button>
        <button className={btn} style={{ right: c - DIAL_R + 6, borderColor: CC.line, color: CC.text }} onClick={() => onSpin(1)} title="下一顆（→）"><ChevronRight size={20} /></button>
      </div>
    </div>
  )
}

/** 立體樹圖例（放在左欄 Panel 裡，2026-12-07 從主畫面右下移出） */
export function ConeLegend() {
  const row = 'flex items-center gap-1.5 whitespace-nowrap'
  const head = 'text-[11px] font-semibold mb-0.5'
  return (
    <div className="flex flex-col gap-1.5 text-[11.5px]" style={{ color: CC.text }}>
      <div>
        <div className={head} style={{ color: CC.sub }}>連線顏色＝連線率</div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
          {TIER_LABEL.map(([k, t]) => <span key={k} className={row}><i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: TIER[k] }} />{t}</span>)}
        </div>
      </div>
      <div>
        <div className={head} style={{ color: CC.sub }}>線寬＝涵蓋電表數</div>
        <div className="flex items-center gap-3">
          {[[1.2, '少'], [2.2, '中'], [3.4, '多'], [5, '最多']].map(([w, t]) => (
            <span key={t} className={row}><i className="inline-block w-5 rounded" style={{ height: w as number, background: '#475569' }} />{t}</span>
          ))}
        </div>
      </div>
      <div>
        <div className={head} style={{ color: CC.sub }}>標記</div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
          <span className={row}><i className="inline-block w-5 border-t-2 border-dashed" style={{ borderColor: PATH_BLUE }} />展開路徑</span>
          <span className={row}><i className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: ALARM_RED, boxShadow: '0 0 0 1.5px #fff, 0 0 0 2.5px #1f2937' }} />異常／斷線</span>
          <span className={row}><i className="inline-block w-5 h-[2px]" style={{ background: CROSS }} />實際連入</span>
          <span className={row}><i className="inline-block w-5 border-t-2 border-dashed" style={{ borderColor: CROSS }} />白名單應屬</span>
          <span className={row}><b style={{ color: CROSS }}>↗</b>連入它台</span>
          <span className={row}><b style={{ color: CROSS }}>↙</b>它台連入</span>
        </div>
      </div>
      <div>
        <div className={head} style={{ color: CC.sub }}>節點灰階＝層級</div>
        <span className={row}>
          {(['city', 'office', 'dcu', 'meter'] as Kind[]).map((k) => <i key={k} className="inline-block w-3 h-3 rounded-full border" style={{ background: KIND_FILL[k], borderColor: STROKE }} />)}
          縣市 → 電表
          <i className="inline-block w-3 h-3 rounded-full ml-2" style={{ background: PATH_BLUE }} />焦點
        </span>
      </div>
    </div>
  )
}

function HelpCard({ onClose }: { onClose: () => void }) {
  const items: [string, string][] = [
    ['拖曳', '旋轉視角（也可按住 Alt）'],
    ['右鍵拖曳／空白鍵＋拖曳', '平移'],
    ['滾輪', '縮放'],
    ['點節點', '展開下一層；再點一次已選節點收合'],
    ['雙擊節點', '鏡頭對準該節點'],
    ['電表層：轉盤／← →', '轉動整圈切換電表（此層不能拖曳）'],
  ]
  return (
    <div className="absolute left-3 top-[52px] w-[380px] rounded-lg border bg-white shadow-lg p-4 text-[12px] z-20" style={{ borderColor: CC.line, color: CC.text }}>
      <div className="flex items-center mb-2 font-bold text-[13px]">操作說明<button className="ml-auto" onClick={onClose}><X size={14} /></button></div>
      <div className="flex flex-col gap-1 mb-3" style={{ color: CC.sub }}>
        <span>連線顏色：<b style={{ color: CC.text }}>下一層的連線率分級</b></span>
        <span>連線粗細：<b style={{ color: CC.text }}>涵蓋的電表數</b></span>
        <span>節點灰階：<b style={{ color: CC.text }}>層級類型</b>（越深越上層），藍色實心＝目前焦點</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {items.map(([k, v]) => (
          <div key={k} className="flex gap-3"><span className="shrink-0 w-[168px] whitespace-nowrap px-1.5 py-0.5 rounded border text-center text-[11px] font-medium" style={{ borderColor: CC.lineMid, background: '#f8fafc' }}>{k}</span><span>{v}</span></div>
        ))}
      </div>
    </div>
  )
}

const LABEL_CSS = `
.oc-label { pointer-events: none; white-space: nowrap; text-align: center; line-height: 1.15; font-family: 'Noto Sans TC', sans-serif; color: #1e293b; font-size: 11px;
  text-shadow: 0 0 3px #eef1f6, 0 0 3px #eef1f6, 0 0 2px #eef1f6; }
.oc-label b { display: block; font-weight: 500; }
.oc-label i { display: block; font-style: normal; font-size: 10px; font-family: Rubik, sans-serif; }
.oc-sm { font-size: 10px; }
.oc-path b { font-weight: 700; color: #1d4ed8; }
.oc-focus b { font-weight: 700; color: #1d4ed8; font-size: 13px; }
`

/* =====================================================================
 * three.js 引擎（淺色、無光暈）
 * ===================================================================== */
interface Engine {
  handlers: { pick: (p: PN) => void; hover: (h: HoverInfo | null) => void }
  resolution: THREE.Vector2
  setContent: (L: Layout) => void
  setHighlight: (p: THREE.Vector3 | null, r: number) => void
  flyTo: (target: THREE.Vector3, dist: number, dir: THREE.Vector3 | null) => void
  /** 電表轉盤模式：鎖住拖曳（旋轉／平移），只留滾輪縮放與點選 */
  setLocked: (locked: boolean) => void
  destroy: () => void
}

function createEngine(host: HTMLDivElement): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearColor(BG)
  host.appendChild(renderer.domElement)
  const labels = new CSS2DRenderer()
  // zIndex 0：自成堆疊層，標籤的 z-index 不會蓋過說明卡等浮層
  Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '0' })
  host.appendChild(labels.domElement)

  const scene = new THREE.Scene()
  const fog = new THREE.Fog(BG, 100, 400); scene.fog = fog
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 4000)
  camera.position.set(0, 60, 160)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.1
  controls.minDistance = 15; controls.maxDistance = 900; controls.screenSpacePanning = true

  const resolution = new THREE.Vector2(1, 1)
  // 外部指定的高亮（台灣小地圖滑過）：實心琥珀光圈＋往外擴散的水平環
  const hl = new THREE.Group(); hl.visible = false; scene.add(hl)
  const hlDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: discTex('#fde68a', '#f59e0b', ''), transparent: true, opacity: 0.55, depthWrite: false, fog: false }))
  hlDisc.renderOrder = -1; hl.add(hlDisc)
  const hlMat = new THREE.LineBasicMaterial({ color: '#f59e0b', transparent: true, depthWrite: false, fog: false })
  const hlRing = new THREE.LineLoop(circleGeo(1), hlMat); hl.add(hlRing)
  let hlR = 1
  let content: Built | null = null
  let exit: ReturnType<typeof buildExit> = null
  let entering = false
  let tween: { t0: number; fromT: THREE.Vector3; toT: THREE.Vector3; fromP: THREE.Vector3; toP: THREE.Vector3 } | null = null

  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1
    renderer.setSize(w, h); labels.setSize(w, h)
    camera.aspect = w / h; camera.updateProjectionMatrix()
    resolution.set(w, h)
    content?.mats.forEach((m) => m.resolution.copy(resolution))
    exit?.mats.forEach((m) => m.resolution.copy(resolution))
  }
  const ro = new ResizeObserver(resize); ro.observe(host); resize()

  // 螢幕空間挑選（最近的節點）
  const v = new THREE.Vector3()
  const pickAt = (cx: number, cy: number): PN | null => {
    if (!content) return null
    const rect = renderer.domElement.getBoundingClientRect()
    const x = cx - rect.left, y = cy - rect.top
    const f = rect.height / 2 / Math.tan((camera.fov * Math.PI) / 360)
    let best: PN | null = null, bestScore = Infinity
    for (const p of content.pickables) {
      v.copy(p.p)
      const d = v.distanceTo(camera.position)
      v.project(camera)
      if (v.z > 1) continue
      const sx = ((v.x + 1) / 2) * rect.width, sy = ((1 - v.y) / 2) * rect.height
      const rad = Math.max(6, (p.r * f) / d + 2)
      const dd = Math.hypot(sx - x, sy - y)
      // 同距離時偏好非淡層、較靠近鏡頭
      const score = dd / rad + (p.ghost ? 0.3 : 0) + d * 1e-4
      if (dd <= rad && score < bestScore) { bestScore = score; best = p }
    }
    return best
  }
  let down: { x: number; y: number } | null = null
  const onMove = (e: PointerEvent) => {
    const p = pickAt(e.clientX, e.clientY)
    renderer.domElement.style.cursor = p ? 'pointer' : locked ? 'default' : panKey ? 'move' : 'grab'
    eng.handlers.hover(p ? { x: e.clientX, y: e.clientY, title: `${KIND_LABEL[p.n.kind]}・${p.n.kind === 'meter' ? p.n.key : p.n.label}`, lines: p.n.info, color: TIER[p.n.health] === TIER.none ? '#64748b' : TIER[p.n.health] } : null)
  }
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY } }
  const onUp = (e: PointerEvent) => {
    if (down && e.button === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) { const p = pickAt(e.clientX, e.clientY); if (p) eng.handlers.pick(p) }
    down = null
  }
  const onDbl = (e: MouseEvent) => { if (locked) return; const p = pickAt(e.clientX, e.clientY); if (p) eng.flyTo(p.p.clone(), camera.position.distanceTo(controls.target) * 0.7, null) }
  const onLeave = () => eng.handlers.hover(null)
  // 空白鍵按住＝左鍵平移（參考稿的 Space 拖曳）
  let panKey = false, locked = false
  const typing = (e: KeyboardEvent) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.code !== 'Space' || typing(e) || locked) return
    e.preventDefault()
    if (!panKey) { panKey = true; controls.mouseButtons.LEFT = THREE.MOUSE.PAN }
  }
  const onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { panKey = false; controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE } }
  const el = renderer.domElement
  el.addEventListener('pointermove', onMove); el.addEventListener('pointerdown', onDown); el.addEventListener('pointerup', onUp)
  el.addEventListener('dblclick', onDbl); el.addEventListener('pointerleave', onLeave)
  window.addEventListener('keydown', onKeyDown); window.addEventListener('keyup', onKeyUp)

  const clock = new THREE.Clock()
  let raf = 0
  const loop = () => {
    raf = requestAnimationFrame(loop)
    const t = clock.getElapsedTime()
    if (tween) {
      const k = Math.min(1, (performance.now() - tween.t0) / 1000), e = 1 - Math.pow(1 - k, 3)
      controls.target.lerpVectors(tween.fromT, tween.toT, e)
      camera.position.lerpVectors(tween.fromP, tween.toP, e)
      if (k >= 1) tween = null
    }
    // 霧跟著鏡頭距離走：焦點附近清楚、背後的圈淡出
    const d = camera.position.distanceTo(controls.target)
    fog.near = d * 0.85; fog.far = d * 1.9
    // 標籤跟著霧一起淡出（CSS 標籤不吃 WebGL 霧）
    content?.labels.forEach((o) => {
      const f = Math.min(1, Math.max(0, (camera.position.distanceTo(o.position) - fog.near) / (fog.far - fog.near)))
      o.element.style.opacity = String(1 - f * 0.9)
    })
    const now = performance.now()
    if (content && entering) entering = content.step(now)
    if (exit && !exit.step(now)) { scene.remove(exit.group); disposeGroup(exit.group); exit = null }
    content?.anim.forEach((f) => f(t))
    if (hl.visible) { const q = (t * 1.3) % 1; hlRing.scale.setScalar(hlR * (1.6 + q * 3)); hlMat.opacity = 1 - q; hlDisc.scale.setScalar(hlR * 4.2) }
    controls.update()
    renderer.render(scene, camera)
    labels.render(scene, camera)
  }
  loop()

  const eng: Engine = {
    handlers: { pick: () => {}, hover: () => {} },
    resolution,
    setContent(L) {
      // 留下的節點從目前位置（可能還在動畫中）接著滑；消失的節點交給 exit 縮回
      const prev = content ? new Map(content.pickables.map((p) => [p.n.key, p.p.clone()])) : null
      const b = buildContent(L, resolution, prev)
      if (exit) { scene.remove(exit.group); disposeGroup(exit.group); exit = null }
      if (content) {
        exit = buildExit(content, b, resolution)
        if (exit) scene.add(exit.group)
        scene.remove(content.group); disposeGroup(content.group)
      }
      content = b; scene.add(b.group); entering = true
    },
    setHighlight(p, r) {
      hl.visible = !!p
      if (p) { hl.position.copy(p); hlR = Math.max(r, 1) }
    },
    flyTo(target, dist, dir) {
      const d = dir ? dir.clone().normalize() : camera.position.clone().sub(controls.target).normalize()
      tween = { t0: performance.now(), fromT: controls.target.clone(), toT: target.clone(), fromP: camera.position.clone(), toP: target.clone().add(d.multiplyScalar(dist)) }
    },
    setLocked(on) {
      locked = on
      controls.enableRotate = !on; controls.enablePan = !on
      if (on) { panKey = false; controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE }
    },
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose()
      window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp)
      if (content) disposeGroup(content.group)
      if (exit) disposeGroup(exit.group)
      renderer.dispose()
      host.innerHTML = ''
    },
  }
  return eng
}
