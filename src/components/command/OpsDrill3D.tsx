/**
 * 操作版・逐層鑽取（2026-12-07，參考 戰情室參考/參考.gif、參考02.gif）
 *
 *   - 一次只看一層：全台＝縣市球體排在透視地格上的同心橢圓（球大小＝電表數、標籤寫斷線 DCU 數）；
 *     其他層＝焦點節點在中央，子節點（圓柱）散在四周，各自再帶一小撮孫節點
 *   - 點節點：鏡頭飛進去、其他節點淡出 → 該節點變成新場景的中心，下一層由中心炸開
 *   - 往上（麵包屑、再點一次中心）：舊場景縮回中心，上一層在原位淡入、鏡頭拉遠
 *   - 3D／2D：3D＝立體雲狀，2D＝同一批節點壓平成放射狀，由正上方看
 *   - 電表層：DCU 在中央、電表排成一圈；選到電表時鎖住拖曳，用底部轉盤轉動那一圈
 *   - 紅色數字徽章＝底下斷線數；滑過顯示資訊卡；右下圖例可點分級篩選
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { ChevronRight, Crosshair } from 'lucide-react'
import { dcuById, type Dcu } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import { officesOfCity, type Health, type Selection } from '@/data/commandCenter'
import { CC } from './ccTheme'
import { SearchBox } from './Galaxy3D'
import { TIER } from './OpsTree'
import { childrenOf, CrossCard, dcuNode, discTex, MeterDial, pathOf, type ConeDial, type TN } from './OpsCone3D'
import type { HoverInfo } from './types'

export type DrillDim = '3d' | '2d'
interface Props {
  sel: Selection
  onPick: (patch: Partial<Selection>) => void
  onHover: (h: HoverInfo | null) => void
  /** 右側台灣小地圖滑過的縣市：對應球體放大 */
  hoverCity?: string | null
  dim: DrillDim
  onDim: (d: DrillDim) => void
}

const BG = '#eef2f5'
const CROSS = '#7c3aed'
const FOCUS = '#2563eb'
const ALL_TIERS: Record<Health, boolean> = { normal: true, warn: true, alert: true, off: true, none: true }
const EMPTY: Partial<Selection> = { city: null, office: null, district: null, dcuId: null, meterId: null }

/** 依 key 產生固定的 0–1 亂數（3D 雲狀排列每次都一樣） */
const hash = (s: string, k = 0) => {
  let h = 2166136261 ^ (k * 374761393)
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  h ^= h >>> 13; h = Math.imul(h, 1274126177); h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/* =====================================================================
 * 版面
 * ===================================================================== */
type Role = 'center' | 'child' | 'grand' | 'peer'
interface DN { n: TN; p: THREE.Vector3; r: number; role: Role; par?: string; label: boolean; focus?: boolean; ringR?: number }
interface DLink { a: string; b: string; kind: 'tree' | 'grand' | 'actual' | 'owner'; alarm: boolean }
interface DScene {
  key: string; center: TN; nodes: DN[]; links: DLink[]
  /** 全台層地面上的同心圓半徑 */
  floor: number[] | null
  target: THREE.Vector3; dist: number; dir: THREE.Vector3
  dial: ConeDial | null
  /** 電表焦點：鎖住拖曳 */
  locked: boolean; flat: boolean
}

const TOP_DIR = new THREE.Vector3(0, 1, 0.001).normalize()
const isAlarm = (t: TN) => t.health === 'off' || t.health === 'alert'
const pct = (r: number) => `${(r * 100).toFixed(1)}%`
/** 區處底下 DCU 太多時，先分成行政區一層（參考稿的「行政區層級」） */
const DISTRICT_SPLIT = 40

function districtNode(officeKey: string, district: string, ds: Dcu[]): TN {
  const [city, code] = officeKey.split('|')
  const on = ds.filter((d) => d.online).length, r = ds.length ? on / ds.length : 1
  let meters = 0; for (const d of ds) meters += dcuStat(d.id).total
  return { key: `${officeKey}|${district}`, kind: 'office', label: district, sub: pct(r), health: r >= 0.97 ? 'normal' : r >= 0.9 ? 'warn' : 'alert', rate: r * 100,
    meters, bad: ds.length - on, pick: { city, office: code, district, dcuId: null, meterId: null },
    info: [`${city}${district}`, `DCU ${ds.length} 台・斷線 ${ds.length - on}`, `DCU 連線率 ${pct(r)}`] }
}
const isDistrict = (t: TN) => t.kind === 'office' && t.key.split('|').length === 3
const officeDcus = (officeKey: string) => { const [city, code] = officeKey.split('|'); return officesOfCity(city).find((o) => o.code === code)?.dcus ?? [] }
/** 子節點：行政區（虛擬）節點底下是它的 DCU */
function kidsOf(t: TN, sel: Selection): TN[] {
  if (isDistrict(t)) {
    const [city, code, district] = t.key.split('|')
    return officeDcus(`${city}|${code}`).filter((d) => d.district === district).map(dcuNode).sort((a, b) => b.bad! - a.bad! || a.rate - b.rate)
  }
  if (t.kind === 'office' && !sel.district) {
    const all = officeDcus(t.key)
    if (all.length > DISTRICT_SPLIT) {
      const by = new Map<string, Dcu[]>()
      for (const d of all) { let a = by.get(d.district); if (!a) by.set(d.district, (a = [])); a.push(d) }
      return [...by.entries()].map(([dist, ds]) => districtNode(t.key, dist, ds)).sort((a, b) => a.rate - b.rate)
    }
  }
  return childrenOf(t, sel)
}

function layoutDrill(sel: Selection, dim: DrillDim, tiers: Record<Health, boolean>): DScene {
  const flat = dim === '2d'
  const path = pathOf(sel)
  const F = path[path.length - 1]
  const C = F.kind === 'meter' ? path[path.length - 2] : F
  const shown = (t: TN, keep = false) => keep || tiers[t.health]
  const nodes: DN[] = [], links: DLink[] = []

  // ---- 全台：縣市球體＋同心橢圓 ----
  if (C.kind === 'root') {
    const kids = childrenOf(C, sel).filter((c) => shown(c)).sort((a, b) => b.meters - a.meters)
    const maxM = Math.max(1, ...kids.map((c) => c.meters))
    const RADII = [40, 76, 112]
    const sumR = RADII.reduce((a, b) => a + b)
    const floor: number[] = []
    let i = 0
    RADII.forEach((R, k) => {
      const cnt = k === RADII.length - 1 ? kids.length - i : Math.round((kids.length * R) / sumR)
      const part = kids.slice(i, i + cnt); i += cnt
      if (!part.length) return
      floor.push(R)
      part.forEach((c, j) => {
        const a = (j / part.length) * Math.PI * 2 + k * 0.9 + 0.35
        const r = 3.2 + 6.5 * Math.sqrt(c.meters / maxM)
        nodes.push({ n: c, p: new THREE.Vector3(Math.sin(a) * R, flat ? 0 : r, Math.cos(a) * R), r, role: 'child', label: true })
      })
    })
    const maxR = floor[floor.length - 1] ?? 60
    return { key: 'root', center: C, nodes, links, floor, target: new THREE.Vector3(0, 0, 0), dist: maxR * (flat ? 4.2 : 3.1),
      dir: flat ? TOP_DIR : new THREE.Vector3(0, 0.6, 1).normalize(), dial: null, locked: false, flat }
  }

  // 區處：DCU 多時先分行政區；選了行政區時，中心換成該行政區
  let center = C
  let kidsAll: TN[]
  if (C.kind === 'office') {
    const all = officeDcus(C.key)
    if (sel.district) {
      center = districtNode(C.key, sel.district, all.filter((d) => d.district === sel.district))
      kidsAll = kidsOf(center, sel)
    } else kidsAll = kidsOf(C, sel)
  } else kidsAll = childrenOf(C, sel)
  nodes.push({ n: center, p: new THREE.Vector3(0, 0, 0), r: C.kind === 'dcu' ? 2.6 : 3, role: 'center', label: true, focus: F === C })
  const kids = kidsAll.filter((c) => shown(c, c.key === F.key))
  const n = kids.length

  // ---- DCU：電表排成一圈（轉盤） ----
  if (C.kind === 'dcu') {
    const si = F.kind === 'meter' ? kids.findIndex((k) => k.key === F.key) : -1
    const R = Math.max(26, (n * 7.2) / (2 * Math.PI))
    const off = si >= 0 ? si : (n - 1) / 2
    const y = flat ? 0 : -12
    const pos = new Map<string, THREE.Vector3>()
    kids.forEach((c, j) => {
      const a = ((j - off) / n) * Math.PI * 2
      const p = new THREE.Vector3(Math.sin(a) * R, y, Math.cos(a) * R)
      pos.set(c.key, p)
      const gap = si >= 0 ? Math.min(Math.abs(j - si), n - Math.abs(j - si)) : 0
      nodes.push({ n: c, p, r: 1.5, role: 'child', par: C.key, label: si >= 0 ? gap <= 6 : n <= 48, focus: j === si, ringR: R })
      links.push({ a: C.key, b: c.key, kind: 'tree', alarm: c.health === 'off' })
    })
    // 跨台：電表拉到對方 DCU（放在圈外兩側）
    let side = 0
    const peers = new Set<string>()
    kids.forEach((c) => {
      if (!c.cross) return
      if (!peers.has(c.cross.peer)) {
        const d = dcuById.get(c.cross.peer); if (!d) return
        const q = side++, sgn = q % 2 ? -1 : 1, a = sgn * (Math.PI / 2 + Math.floor(q / 2) * 0.35), rr = R + 24
        peers.add(d.id)
        nodes.push({ n: dcuNode(d), p: new THREE.Vector3(Math.sin(a) * rr, flat ? 0 : -4, Math.cos(a) * rr), r: 2.2, role: 'peer', label: true })
      }
      links.push({ a: c.key, b: c.cross.peer, kind: c.cross.dir === 'out' ? 'actual' : 'owner', alarm: false })
    })
    const fp = si >= 0 ? pos.get(kids[si].key)! : null
    return {
      key: C.key, center: C, nodes, links, floor: null,
      target: fp ? fp.clone() : new THREE.Vector3(0, y / 2, 0),
      dist: fp ? 80 : Math.max(120, R * 3.4),
      dir: flat ? TOP_DIR : fp ? new THREE.Vector3(0, 0.42, 1).normalize() : new THREE.Vector3(0, 0.8, 1).normalize(),
      dial: si >= 0 ? { items: kids, si, dcu: C } : null, locked: si >= 0, flat,
    }
  }

  // ---- 縣市／區處：子節點散在中心四周，各帶一撮孫節點 ----
  const big = C.kind === 'city' || isDistrict(kids[0] ?? C)
  const R1 = Math.max(big ? 30 : 36, (n * (big ? 30 : 8.5)) / (2 * Math.PI))
  const cap = n > 150 ? 3 : n > 80 ? 4 : n > 40 ? 6 : n > 12 ? 9 : 14
  kids.forEach((c, j) => {
    const a = ((j + (flat ? 0 : (hash(c.key, 1) - 0.5) * 0.6)) / n) * Math.PI * 2
    const rr = flat ? R1 : R1 * (0.72 + 0.5 * hash(c.key, 2))
    const p = new THREE.Vector3(Math.sin(a) * rr, flat ? 0 : (hash(c.key, 3) - 0.5) * R1 * 0.55, Math.cos(a) * rr)
    nodes.push({ n: c, p, r: big ? 3 : 2.1, role: 'child', par: center.key, label: n <= 40 || (isAlarm(c) && n <= 140) })
    links.push({ a: center.key, b: c.key, kind: 'tree', alarm: c.health === 'off' })
    // childrenOf 已依「差→好」排序，所以截斷時保留有問題的
    const g = kidsOf(c, sel).filter((x) => shown(x)).slice(0, cap)
    const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a))
    const span = g.length > 1 ? Math.min(0.11, (((2 * Math.PI) / n) * 0.85) / (g.length - 1)) : 0
    g.forEach((x, q) => {
      let gp: THREE.Vector3
      if (flat) {
        const ga = a + (q - (g.length - 1) / 2) * span, gr = R1 + 16 + (q % 2) * 6
        gp = new THREE.Vector3(Math.sin(ga) * gr, 0, Math.cos(ga) * gr)
      } else {
        const u = hash(x.key, 4) * Math.PI * 2, v = hash(x.key, 5) * 2 - 1, s = Math.sqrt(1 - v * v), d = 9 + hash(x.key, 6) * 8
        gp = p.clone().addScaledVector(out, 8).add(new THREE.Vector3(Math.cos(u) * s * d, v * d * 0.7, Math.sin(u) * s * d))
      }
      nodes.push({ n: x, p: gp, r: x.kind === 'meter' ? 0.9 : big ? 1.5 : 1.2, role: 'grand', par: c.key, label: false })
      links.push({ a: c.key, b: x.key, kind: 'grand', alarm: false })
    })
  })
  // 孫節點雲最遠約到 1.22×R1＋25：整團都要入鏡
  const ext = R1 * (flat ? 1 : 1.22) + 30
  return { key: center.key, center, nodes, links, floor: null, target: new THREE.Vector3(0, 0, 0), dist: ext * (flat ? 3.4 : 3.3),
    dir: flat ? TOP_DIR : new THREE.Vector3(0, 0.85, 1).normalize(), dial: null, locked: false, flat }
}

/** 往上一層：區處若是該縣市唯一的區處，直接回全台（否則會被自動帶回同一個區處） */
function upPick(sel: Selection): Partial<Selection> {
  const path = pathOf(sel)
  const F = path[path.length - 1]
  if (F.kind === 'meter') return { meterId: null }
  if (F.kind === 'dcu') return { dcuId: null, meterId: null }
  if (F.kind === 'office') {
    if (sel.district && officeDcus(F.key).length > DISTRICT_SPLIT) return { district: null, dcuId: null, meterId: null }
    return sel.city && officesOfCity(sel.city).length > 1 ? { office: null, district: null, dcuId: null, meterId: null } : EMPTY
  }
  return EMPTY
}

/* =====================================================================
 * 繪製
 * ===================================================================== */
let GEO: { sphere: THREE.BufferGeometry; body: THREE.BufferGeometry; cap: THREE.BufferGeometry; ring: THREE.BufferGeometry } | null = null
const geo = () => (GEO ??= {
  sphere: new THREE.SphereGeometry(1, 40, 20),
  body: new THREE.CylinderGeometry(1, 1, 1.5, 28),
  cap: new THREE.CylinderGeometry(1.04, 1.04, 0.24, 28),
  ring: new THREE.RingGeometry(1.12, 1.32, 48),
})
const isShared = (g: THREE.BufferGeometry) => !!GEO && Object.values(GEO).includes(g)

interface Item {
  d: DN; obj: THREE.Object3D; label?: CSS2DObject; badge?: CSS2DObject
  mats: THREE.Material[]; base: number[]
  cur: THREE.Vector3; from: THREE.Vector3; end: THREE.Vector3
  delay: number; born: boolean; arc?: { a0: number; da: number; R: number }
  alpha: number; top: number
  /** 新長出來的節點由小變大 */
  scale: number
}

const easeOut = (k: number) => 1 - Math.pow(1 - k, 3)
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)

function nodeObject(d: DN, mats: THREE.Material[]): { obj: THREE.Object3D; top: number } {
  const n = d.n, col = n.health === 'none' ? '#94a3b8' : TIER[n.health]
  const g = new THREE.Group(), G = geo()
  if (n.kind === 'city') {
    const m = new THREE.MeshStandardMaterial({ color: new THREE.Color('#dde1e7').lerp(new THREE.Color(col), 0.1), roughness: 0.35, metalness: 0.05, transparent: true })
    g.add(new THREE.Mesh(G.sphere, m)); mats.push(m)
    const rm = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false })
    const ring = new THREE.Mesh(G.ring, rm); ring.rotation.x = -Math.PI / 2; ring.position.y = -0.97; g.add(ring); mats.push(rm)
    return { obj: g, top: 1 }
  }
  if (n.kind === 'meter') {
    const mark = n.health === 'none' ? 'none' : n.cross ? n.cross.dir : ''
    const m = new THREE.SpriteMaterial({ map: discTex(d.focus ? FOCUS : '#ffffff', d.focus ? '#1e3a8a' : col, mark as Parameters<typeof discTex>[2]), transparent: true, alphaTest: 0.3, fog: true })
    const s = new THREE.Sprite(m); s.scale.setScalar(2 / 0.84); g.add(s); mats.push(m)
    return { obj: g, top: 1 }
  }
  // 縣市以外的非電表節點：深色圓柱，頂蓋顏色＝連線分級（參考稿的熱力站）
  const bm = new THREE.MeshStandardMaterial({ color: d.role === 'center' ? '#1b2433' : '#2b3646', roughness: 0.42, metalness: 0.35, transparent: true })
  const body = new THREE.Mesh(G.body, bm); g.add(body); mats.push(bm)
  const cm = new THREE.MeshBasicMaterial({ color: d.role === 'peer' ? CROSS : col, transparent: true })
  const cap = new THREE.Mesh(G.cap, cm); cap.position.y = 0.78; g.add(cap); mats.push(cm)
  if (d.role === 'center' || d.role === 'peer') {
    const rm = new THREE.MeshBasicMaterial({ color: d.role === 'peer' ? CROSS : FOCUS, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
    const ring = new THREE.Mesh(G.ring, rm); ring.rotation.x = -Math.PI / 2; ring.position.y = -0.74; ring.scale.setScalar(1.25); g.add(ring); mats.push(rm)
  }
  return { obj: g, top: 0.95 }
}

interface Built {
  S: DScene; group: THREE.Group; offset: THREE.Vector3; items: Map<string, Item>
  mats: THREE.Material[]; labels: CSS2DObject[]
  /** 回傳 true＝還在動 */
  step: (now: number) => boolean
  fade: (now: number, to: number, dur: number, keep?: string) => void
  collapse: (now: number, dur: number) => void
  hot: (key: string | null) => void
  posOf: (key: string) => THREE.Vector3 | undefined
}

type Enter = 'still' | 'burst' | 'fadeIn' | 'morph'

function buildScene(S: DScene, offset: THREE.Vector3, enter: Enter, prev: Map<string, THREE.Vector3> | null, keep: string | null): Built {
  const group = new THREE.Group(); group.position.copy(offset)
  const items = new Map<string, Item>()
  const allMats: THREE.Material[] = []
  const labels: CSS2DObject[] = []

  // 地面（全台層）：透視地格＋同心圓
  if (S.floor) {
    const maxR = S.floor[S.floor.length - 1]
    const grid = new THREE.GridHelper(maxR * 3.2, 36, '#c9d0d9', '#dbe0e6')
    const gm = grid.material as THREE.Material; gm.transparent = true; gm.opacity = 0.9; allMats.push(gm)
    group.add(grid)
    for (const R of S.floor) {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 128; i++) { const a = (i / 128) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * R, 0.05, Math.sin(a) * R)) }
      const lm = new THREE.LineBasicMaterial({ color: '#6b7684', transparent: true, opacity: 0.85 })
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lm)); allMats.push(lm)
    }
  }

  const byKey = new Map(S.nodes.map((d) => [d.n.key, d]))
  for (const d of S.nodes) {
    const mats: THREE.Material[] = []
    const { obj, top } = nodeObject(d, mats)
    group.add(obj)
    const base = mats.map((m) => m.opacity)
    allMats.push(...mats)
    let label: CSS2DObject | undefined, badge: CSS2DObject | undefined
    if (d.label) {
      const el = document.createElement('div')
      el.className = 'dr-label' + (d.role === 'center' ? ' dr-center' : '') + (d.focus ? ' dr-focus' : '') + (d.n.kind === 'meter' ? ' dr-sm' : '')
      el.innerHTML = d.n.kind === 'city'
        ? `<b>${d.n.label}</b><i>斷線 DCU：<em${d.n.bad ? '' : ' class="ok"'}>${d.n.bad ?? 0}</em></i>`
        : d.role === 'center' || d.role === 'peer' || d.n.kind === 'meter' ? `<b>${d.n.label}</b><i>${d.n.sub}</i>` : `<b>${d.n.label}</b>`
      label = new CSS2DObject(el); label.center.set(0.5, 1); group.add(label); labels.push(label)
    }
    // 徽章：縣市／區處／行政區都標；DCU 只標有問題的（否則幾乎每台都有零星斷線電表，畫面全紅）
    if (d.n.bad && d.n.kind !== 'city' && d.n.kind !== 'meter' && d.role !== 'grand' && (d.n.kind !== 'dcu' || d.role === 'center' || isAlarm(d.n))) {
      const el = document.createElement('div')
      el.innerHTML = `<span class="dr-badge">${d.n.bad > 99 ? '99+' : d.n.bad}</span>`
      badge = new CSS2DObject(el); badge.center.set(0.5, 0.5); group.add(badge); labels.push(badge)
    }
    // 起點
    const end = d.p.clone()
    let from = end.clone(), born = false, delay = 0
    let arc: Item['arc']
    if (enter === 'burst') {
      born = d.role !== 'center'
      const par = d.par ? byKey.get(d.par) : undefined
      from = d.role === 'grand' && par ? par.p.clone() : new THREE.Vector3()
      delay = d.role === 'grand' ? 320 : d.role === 'peer' ? 200 : 0
    } else if (enter === 'morph' && prev) {
      const pp = prev.get(d.n.key)
      if (pp) {
        from = pp.clone()
        if (d.ringR) {
          const R = d.ringR
          if (Math.abs(Math.hypot(from.x, from.z) - R) < 0.5 && Math.abs(from.y - end.y) < 0.5) {
            const a0 = Math.atan2(from.x, from.z), a1 = Math.atan2(end.x, end.z)
            let da = a1 - a0
            while (da > Math.PI) da -= Math.PI * 2
            while (da < -Math.PI) da += Math.PI * 2
            if (Math.abs(da) > 1e-3) arc = { a0, da, R }
          }
        }
      } else {
        born = true
        const pp2 = d.par ? prev.get(d.par) ?? byKey.get(d.par)?.p : undefined
        from = pp2 ? pp2.clone() : end.clone()
      }
    }
    items.set(d.n.key, { d, obj, label, badge, mats, base, cur: from.clone(), from, end, delay, born, arc, alpha: 1, top, scale: born ? 0.1 : 1 })
  }

  // 連線
  const tree = S.links.filter((l) => l.kind === 'tree' || l.kind === 'grand')
  const cols: number[] = []
  const c = new THREE.Color()
  for (const l of tree) { c.set(l.alarm ? '#ef4444' : l.kind === 'grand' ? '#b3bcc8' : '#8794a6'); cols.push(c.r, c.g, c.b, c.r, c.g, c.b) }
  const treeGeo = new THREE.BufferGeometry()
  treeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tree.length * 6), 3))
  treeGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3))
  const treeMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.7, depthWrite: false })
  const treeLines = new THREE.LineSegments(treeGeo, treeMat); treeLines.frustumCulled = false; group.add(treeLines)
  const crossSets = (['actual', 'owner'] as const).map((k) => {
    const ls = S.links.filter((l) => l.kind === k)
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ls.length * 6), 3))
    const m = k === 'actual' ? new THREE.LineBasicMaterial({ color: CROSS, transparent: true }) : new THREE.LineDashedMaterial({ color: CROSS, dashSize: 1.2, gapSize: 0.9, transparent: true })
    const o = new THREE.LineSegments(g, m); o.frustumCulled = false; group.add(o)
    return { ls, g, m, o, dashed: k === 'owner' }
  })
  const lineMats = [treeMat, ...crossSets.map((x) => x.m)]
  const lineBase = lineMats.map((m) => m.opacity)
  const writeLines = () => {
    const fill = (ls: DLink[], g: THREE.BufferGeometry) => {
      const arr = (g.attributes.position as THREE.BufferAttribute).array as Float32Array
      ls.forEach((l, i) => {
        const a = items.get(l.a)?.cur, b = items.get(l.b)?.cur
        if (!a || !b) return
        arr.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6)
      })
      g.attributes.position.needsUpdate = true; g.computeBoundingSphere()
    }
    fill(tree, treeGeo)
    crossSets.forEach((x) => { fill(x.ls, x.g); if (x.dashed) x.o.computeLineDistances() })
  }

  // 動畫狀態
  const DUR = enter === 'morph' ? 650 : 850
  let t0 = -1
  let fadeA = { from: enter === 'fadeIn' ? 0 : 1, to: 1, t0: 0, dur: enter === 'fadeIn' ? 650 : 0, keep: (keep ?? undefined) as string | undefined, started: false }
  let collapseAt: { t0: number; dur: number } | null = null
  let hotKey: string | null = null
  const moving = enter === 'burst' || enter === 'morph'

  const apply = (it: Item, alpha: number) => {
    const sc = it.d.r * (it.d.n.key === hotKey ? 1.25 : 1)
    it.obj.position.copy(it.cur)
    it.obj.scale.setScalar(sc * it.scale)
    it.mats.forEach((m, i) => { m.opacity = it.base[i] * alpha })
    it.obj.visible = alpha > 0.01
    it.alpha = alpha
    // 2D 由正上方看：「上方」是 -z
    if (S.flat) {
      const tz = it.cur.z - it.d.r * 1.05
      it.label?.position.set(it.cur.x, it.cur.y, tz - 0.4)
      it.badge?.position.set(it.cur.x, it.cur.y, tz + it.d.r * 0.3)
    } else {
      const topY = it.cur.y + it.d.r * it.top
      it.label?.position.set(it.cur.x, topY + 0.6, it.cur.z)
      it.badge?.position.set(it.cur.x, topY, it.cur.z)
    }
  }

  const step = (now: number) => {
    if (t0 < 0) t0 = now
    let busy = false
    // 場景淡入淡出
    if (!fadeA.started) { fadeA.t0 = now; fadeA.started = true }
    const fk = fadeA.dur ? Math.min(1, (now - fadeA.t0) / fadeA.dur) : 1
    const sceneA = fadeA.from + (fadeA.to - fadeA.from) * easeInOut(fk)
    if (fk < 1) busy = true
    // 收合（往上一層時舊場景縮回中心）
    const ck = collapseAt ? Math.min(1, (now - collapseAt.t0) / collapseAt.dur) : 0
    for (const it of items.values()) {
      if (collapseAt) {
        it.cur.lerpVectors(it.from, new THREE.Vector3(), easeInOut(ck))
      } else if (moving) {
        const k = Math.min(1, Math.max(0, (now - t0 - it.delay) / DUR))
        const e = easeOut(k)
        if (k < 1) busy = true
        if (it.arc && k < 1) {
          const a = it.arc.a0 + it.arc.da * e
          it.cur.set(Math.sin(a) * it.arc.R, it.end.y, Math.cos(a) * it.arc.R)
        } else it.cur.lerpVectors(it.from, it.end, e)
        ;it.scale = it.born ? 0.1 + 0.9 * e : 1
      }
      const keepIt = fadeA.keep === it.d.n.key
      apply(it, keepIt ? 1 : sceneA * (collapseAt ? 1 - ck : 1))
      if (it.label) it.label.element.style.visibility = it.scale < 0.7 ? 'hidden' : 'visible'
    }
    if (collapseAt && ck < 1) busy = true
    lineMats.forEach((m, i) => { m.opacity = lineBase[i] * sceneA * (collapseAt ? 1 - ck : 1) })
    writeLines()
    return busy
  }

  const b: Built = {
    S, group, offset: offset.clone(), items, mats: allMats, labels, step,
    fade(now, to, dur, keepKey) {
      const curA = fadeA.from + (fadeA.to - fadeA.from) * (fadeA.dur ? Math.min(1, (now - fadeA.t0) / fadeA.dur) : 1)
      fadeA = { from: curA, to, t0: now, dur, keep: keepKey, started: true }
    },
    collapse(now, dur) { for (const it of items.values()) it.from = it.cur.clone(); collapseAt = { t0: now, dur } },
    hot(key) { hotKey = key },
    posOf(key) { return items.get(key)?.cur },
  }
  return b
}

function disposeBuilt(b: Built) {
  b.group.traverse((o) => {
    if (o instanceof CSS2DObject) o.element.remove()
    const m = o as THREE.Mesh
    if (m.geometry && !isShared(m.geometry)) m.geometry.dispose()
    const mt = m.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(mt)) mt.forEach((x) => x.dispose()); else mt?.dispose()
  })
  b.group.removeFromParent()
}

/* =====================================================================
 * 引擎
 * ===================================================================== */
interface Engine {
  handlers: { pick: (d: DN) => void; hover: (h: HoverInfo | null) => void }
  setScene: (S: DScene) => void
  setHot: (key: string | null) => void
  recenter: () => void
  destroy: () => void
}

function createEngine(host: HTMLDivElement): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearColor(0x000000, 0)
  host.appendChild(renderer.domElement)
  const css = new CSS2DRenderer()
  Object.assign(css.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '0' })
  host.appendChild(css.domElement)

  const scene = new THREE.Scene()
  const fog = new THREE.Fog(BG, 200, 600); scene.fog = fog
  scene.add(new THREE.HemisphereLight(0xffffff, 0xc8d0da, 1.6))
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(60, 140, 90); scene.add(sun)
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 5000)
  camera.position.set(0, 160, 300)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.1
  controls.minDistance = 20; controls.maxDistance = 1400; controls.screenSpacePanning = true

  let cur: Built | null = null
  const outgoing: Built[] = []
  let pending: { S: DScene; offset: THREE.Vector3; at: number } | null = null
  let tween: { t0: number; dur: number; fromT: THREE.Vector3; toT: THREE.Vector3; fromP: THREE.Vector3; toP: THREE.Vector3 } | null = null
  let hover: string | null = null, ext: string | null = null

  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1
    renderer.setSize(w, h); css.setSize(w, h)
    camera.aspect = w / h; camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize); ro.observe(host); resize()

  const flyTo = (target: THREE.Vector3, pos: THREE.Vector3, dur: number) => {
    tween = { t0: performance.now(), dur, fromT: controls.target.clone(), toT: target, fromP: camera.position.clone(), toP: pos }
  }
  const flyScene = (b: Built, dur = 950) => {
    const t = b.offset.clone().add(b.S.target)
    flyTo(t, t.clone().addScaledVector(b.S.dir, b.S.dist), dur)
    controls.enableRotate = !b.S.locked && !b.S.flat
    controls.enablePan = !b.S.locked
    if (b.S.locked) controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE
  }
  const install = (b: Built) => { cur = b; scene.add(b.group); b.hot(hover ?? ext) }

  // 螢幕空間挑選
  const v = new THREE.Vector3()
  const pickAt = (cx: number, cy: number): Item | null => {
    if (!cur || pending) return null
    const rect = renderer.domElement.getBoundingClientRect()
    const x = cx - rect.left, y = cy - rect.top
    const f = rect.height / 2 / Math.tan((camera.fov * Math.PI) / 360)
    let best: Item | null = null, bestS = Infinity
    for (const it of cur.items.values()) {
      if (it.alpha < 0.5) continue
      v.copy(it.cur).add(cur.offset)
      const d = v.distanceTo(camera.position)
      v.project(camera)
      if (v.z > 1) continue
      const sx = ((v.x + 1) / 2) * rect.width, sy = ((1 - v.y) / 2) * rect.height
      const rad = Math.max(7, (it.d.r * 1.1 * f) / d + 3)
      const dd = Math.hypot(sx - x, sy - y)
      const s = dd / rad + (it.d.role === 'grand' ? 0.25 : 0) + d * 1e-4
      if (dd <= rad && s < bestS) { bestS = s; best = it }
    }
    return best
  }
  let down: { x: number; y: number } | null = null
  const el = renderer.domElement
  const onMove = (e: PointerEvent) => {
    const it = pickAt(e.clientX, e.clientY)
    const k = it ? it.d.n.key : null
    if (k !== hover) { hover = k; cur?.hot(hover ?? ext) }
    el.style.cursor = it ? 'pointer' : cur?.S.locked ? 'default' : 'grab'
    eng.handlers.hover(it ? { x: e.clientX, y: e.clientY, title: it.d.n.kind === 'meter' ? it.d.n.key : it.d.n.label, lines: it.d.n.info, color: TIER[it.d.n.health] } : null)
  }
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY } }
  const onUp = (e: PointerEvent) => {
    if (down && e.button === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
      const it = pickAt(e.clientX, e.clientY)
      if (it) { eng.handlers.hover(null); eng.handlers.pick(it.d) }
    }
    down = null
  }
  const onLeave = () => { hover = null; cur?.hot(ext); eng.handlers.hover(null) }
  el.addEventListener('pointermove', onMove); el.addEventListener('pointerdown', onDown); el.addEventListener('pointerup', onUp); el.addEventListener('pointerleave', onLeave)

  let raf = 0
  const loop = () => {
    raf = requestAnimationFrame(loop)
    const now = performance.now()
    if (pending && now >= pending.at) {
      const p = pending; pending = null
      outgoing.forEach(disposeBuilt); outgoing.length = 0
      install(buildScene(p.S, p.offset, 'burst', null, null))
      flyScene(cur!, 1000)
    }
    if (tween) {
      const k = Math.min(1, (now - tween.t0) / tween.dur), e = easeInOut(k)
      controls.target.lerpVectors(tween.fromT, tween.toT, e)
      camera.position.lerpVectors(tween.fromP, tween.toP, e)
      if (k >= 1) tween = null
    }
    cur?.step(now)
    for (let i = outgoing.length - 1; i >= 0; i--) if (!outgoing[i].step(now)) { disposeBuilt(outgoing[i]); outgoing.splice(i, 1) }
    // 霧跟鏡頭距離走：近清遠淡；CSS 標籤跟著淡
    const d = camera.position.distanceTo(controls.target)
    fog.near = d * 1.05; fog.far = d * 2.6
    for (const b of [cur, ...outgoing]) {
      if (!b) continue
      for (const it of b.items.values()) {
        if (!it.label && !it.badge) continue
        v.copy(it.cur).add(b.offset)
        const ff = Math.min(1, Math.max(0, (camera.position.distanceTo(v) - fog.near) / (fog.far - fog.near)))
        const o = String(it.alpha * (1 - ff * 0.85))
        if (it.label) it.label.element.style.opacity = o
        if (it.badge) it.badge.element.style.opacity = o
      }
    }
    controls.update()
    renderer.render(scene, camera)
    css.render(scene, camera)
  }
  loop()

  const eng: Engine = {
    handlers: { pick: () => {}, hover: () => {} },
    setScene(S) {
      const now = performance.now()
      if (pending) {
        // 還在飛進去的途中又換了：直接在預定位置長出最新的場景
        const p = pending; pending = null
        outgoing.forEach(disposeBuilt); outgoing.length = 0
        install(buildScene(S, p.offset, 'burst', null, null)); flyScene(cur!)
        return
      }
      const old = cur
      if (!old) {
        install(buildScene(S, new THREE.Vector3(), 'still', null, null))
        const t = S.target.clone()
        controls.target.copy(t); camera.position.copy(t.clone().addScaledVector(S.dir, S.dist))
        flyScene(cur!, 1)
        return
      }
      if (old.S.key === S.key) {
        // 同一層：篩選、3D/2D、換電表 → 節點滑到新位置（同一圈沿圓弧轉）
        const prev = new Map([...old.items.entries()].map(([k, it]) => [k, it.cur.clone()]))
        const b = buildScene(S, old.offset, 'morph', prev, null)
        disposeBuilt(old)
        install(b)
        flyScene(b, 800)
        return
      }
      const inOld = old.items.get(S.key)
      if (inOld && inOld.d.role !== 'center') {
        // 往下鑽：鏡頭飛向被點的節點，其餘淡出；飛到後由它長出下一層
        const P = old.offset.clone().add(inOld.cur)
        old.fade(now, 0, 380, S.key)
        outgoing.push(old); cur = null
        const dir = camera.position.clone().sub(controls.target).normalize()
        const dist = camera.position.distanceTo(controls.target) * 0.42
        flyTo(P, P.clone().addScaledVector(dir, dist), 420)
        pending = { S, offset: P, at: now + 420 }
        return
      }
      const back = S.nodes.find((d) => d.n.key === old.S.key)
      if (back) {
        // 往上：舊場景縮回中心，上一層在原位淡入，鏡頭拉遠
        const off = old.offset.clone().sub(back.p)
        old.collapse(now, 450); old.fade(now, 0, 450)
        outgoing.push(old)
        install(buildScene(S, off, 'fadeIn', null, old.S.key))
        flyScene(cur!, 1000)
        return
      }
      // 不相干的跳轉（搜尋、告警）：舊的淡出，新的在原地長出
      old.fade(now, 0, 300); outgoing.push(old)
      install(buildScene(S, old.offset.clone(), 'burst', null, null))
      flyScene(cur!, 900)
    },
    setHot(key) { ext = key; cur?.hot(hover ?? ext) },
    recenter() { if (cur) flyScene(cur, 700) },
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose()
      if (cur) disposeBuilt(cur)
      outgoing.forEach(disposeBuilt)
      renderer.dispose(); host.innerHTML = ''
    },
  }
  return eng
}

/* =====================================================================
 * 元件
 * ===================================================================== */
export function OpsDrill3D({ sel, onPick, onHover, hoverCity, dim, onDim }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const eng = useRef<Engine | null>(null)
  const [tiers, setTiers] = useState(ALL_TIERS)
  const S = useMemo(() => layoutDrill(sel, dim, tiers), [sel, dim, tiers])
  const path = useMemo(() => pathOf(sel), [sel])

  useEffect(() => {
    const e = createEngine(wrapRef.current!)
    eng.current = e
    return () => { e.destroy(); eng.current = null }
  }, [])
  const cb = useRef({ onPick, onHover, sel }); cb.current = { onPick, onHover, sel }
  useEffect(() => {
    if (!eng.current) return
    eng.current.handlers = {
      // 點中心（或已選的電表）＝往上一層；其他＝鑽進去
      pick: (d) => cb.current.onPick(d.role === 'center' || d.focus ? upPick(cb.current.sel) : d.n.pick),
      hover: (h) => cb.current.onHover(h),
    }
  }, [])
  useEffect(() => { eng.current?.setScene(S) }, [S])
  useEffect(() => { eng.current?.setHot(hoverCity ?? null) }, [hoverCity])

  // 電表轉盤：←→／滾輪／按鈕
  const dial = S.dial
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
  }, [!!dial]) // eslint-disable-line react-hooks/exhaustive-deps

  // 麵包屑：全台 › 縣市 › 區處 › 行政區 › DCU › 電表
  const crumbs = useMemo(() => {
    const out: { key: string; label: string; pick: Partial<Selection> }[] = []
    for (const t of path) {
      if (t.kind === 'root') out.push({ key: 'root', label: '全台', pick: EMPTY })
      else if (t.kind === 'city') out.push({ key: t.key, label: t.label, pick: { ...EMPTY, city: t.key } })
      else if (t.kind === 'office') {
        out.push({ key: t.key, label: t.label, pick: { office: t.key.split('|')[1], district: null, dcuId: null, meterId: null } })
        if (sel.district) out.push({ key: t.key + '|' + sel.district, label: sel.district, pick: { district: sel.district, dcuId: null, meterId: null } })
      } else if (t.kind === 'dcu') out.push({ key: t.key, label: t.label, pick: { meterId: null } })
      else out.push({ key: t.key, label: t.key, pick: {} })
    }
    return out
  }, [path, sel.district])
  const pathDcu = path.find((x) => x.kind === 'dcu')?.key ?? null

  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `radial-gradient(#d3dae2 1px, transparent 1.2px) 0 0 / 16px 16px, ${BG}` }}>
      <style>{LABEL_CSS}</style>
      <div ref={wrapRef} className="absolute inset-0" />

      {/* 麵包屑（層級） */}
      <div className="absolute left-4 top-3 flex items-center gap-1 text-[12.5px] select-none" data-crumb>
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1
          return (
            <span key={c.key} className="flex items-center gap-1">
              {i > 0 && <ChevronRight size={13} style={{ color: '#94a3b8' }} />}
              <button disabled={last} onClick={() => onPick(c.pick)} className={last ? 'font-bold' : 'hover:underline'} style={{ color: last ? CC.text : '#64748b' }}>{c.label}</button>
            </span>
          )
        })}
      </div>

      {/* 右上：搜尋＋3D/2D＋回正 */}
      <div className="absolute right-4 top-3 flex items-start gap-2">
        <SearchBox onPick={onPick} className="relative w-[250px]" />
        <div className="flex h-9 rounded-md border bg-white overflow-hidden text-[12.5px]" style={{ borderColor: CC.line }}>
          {(['3d', '2d'] as const).map((d) => (
            <button key={d} onClick={() => onDim(d)} className="w-11 font-medium" style={dim === d ? { background: '#e0ecff', color: FOCUS, boxShadow: `inset 0 0 0 1px ${FOCUS}` } : { color: CC.sub }}>{d.toUpperCase()}</button>
          ))}
        </div>
        <button onClick={() => eng.current?.recenter()} title="回到預設視角" className="h-9 w-9 grid place-items-center rounded-md border bg-white" style={{ borderColor: CC.line, color: CC.sub }}><Crosshair size={15} /></button>
      </div>

      {/* 右下：圖例（點分級篩選） */}
      <Legend tiers={tiers} onTiers={setTiers} root={S.key === 'root'} />

      {pathDcu && <CrossCard dcuId={pathDcu} onPick={onPick} />}
      {dial && <MeterDial dial={dial} onSpin={spin} onPick={onPick} />}
    </div>
  )
}

function Legend({ tiers, onTiers, root }: { tiers: Record<Health, boolean>; onTiers: (t: Record<Health, boolean>) => void; root: boolean }) {
  const TIERS: [Health, string][] = [['normal', '≥ 97%'], ['warn', '90–97%'], ['alert', '< 90%'], ['off', '斷線'], ['none', '停用']]
  const row = 'flex items-center gap-2 whitespace-nowrap h-5'
  return (
    <div className="absolute right-4 bottom-4 w-[156px] rounded-md border bg-white/95 px-3 py-2 text-[11.5px] shadow-sm z-10" style={{ borderColor: CC.line, color: CC.text }}>
      {root
        ? <div className={row}><i className="w-3 h-3 rounded-full" style={{ background: 'radial-gradient(circle at 35% 30%, #fff, #b8bec8)' }} />縣市（大小＝電表數）</div>
        : <div className={row}><i className="w-2.5 h-3 rounded-[2px] relative" style={{ background: '#2b3646' }}><b className="absolute -top-px left-0 right-0 h-[3px] rounded-[2px]" style={{ background: TIER.normal }} /></i>區處／DCU</div>}
      <div className={row}><i className="w-3 h-3 rounded-full border-2 bg-white" style={{ borderColor: TIER.normal }} />電表</div>
      <div className={row}><span className="dr-badge" style={{ position: 'static', transform: 'none' }}>3</span>底下斷線數</div>
      <div className={row}><i className="w-4 h-[2px]" style={{ background: CROSS }} />跨台連線</div>
      <div className="mt-1.5 mb-1 text-[10.5px]" style={{ color: CC.sub }}>連線分級（點選篩選）</div>
      <div className="flex flex-col gap-0.5">
        {TIERS.map(([h, t]) => {
          const on = tiers[h]
          return (
            <button key={h} onClick={() => onTiers({ ...tiers, [h]: !on })} className={row + ' text-left'} style={{ opacity: on ? 1 : 0.4 }}>
              <i className="w-2.5 h-2.5 rounded-sm" style={{ background: TIER[h] }} />{t}
              {!on && <span className="ml-auto text-[10px]" style={{ color: CC.sub }}>隱藏</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const LABEL_CSS = `
.dr-label { pointer-events: none; white-space: nowrap; text-align: center; line-height: 1.2; font-family: 'Noto Sans TC', sans-serif; color: #1f2937; font-size: 11.5px;
  text-shadow: 0 0 3px #eef2f5, 0 0 3px #eef2f5, 0 0 2px #eef2f5; padding-bottom: 2px; }
.dr-label b { display: block; font-weight: 600; }
.dr-label i { display: block; font-style: normal; font-size: 10.5px; color: #64748b; }
.dr-label em { font-style: normal; font-weight: 700; color: #ef4444; }
.dr-label em.ok { color: #1f2937; }
.dr-sm { font-size: 10.5px; }
.dr-sm b { font-weight: 500; }
.dr-center b { font-size: 13px; font-weight: 700; color: #1d4ed8; }
.dr-focus b { color: #1d4ed8; font-weight: 700; }
.dr-badge { display: inline-grid; place-items: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: #ef4444; color: #fff;
  font: 600 10px/1 Rubik, sans-serif; box-shadow: 0 0 0 1.5px #fff; transform: translate(12px, -2px); pointer-events: none; }
`
