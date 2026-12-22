/**
 * 操作版・逐層鑽取（2026-12-07，參考 戰情室參考/參考.gif、參考02.gif）
 *
 *   - 一次只看一層：全台＝縣市球體排在透視地格上的同心橢圓（球大小＝電表數、標籤寫斷線 DCU 數）；
 *     其他層＝焦點節點在中央，子節點（圓柱）散在四周，各自再帶一小撮孫節點
 *   - 點節點：鏡頭飛進去、其他節點淡出 → 該節點變成新場景的中心，下一層由中心炸開
 *   - 往上（麵包屑、再點一次中心）：舊場景縮回中心，上一層在原位淡入、鏡頭拉遠
 *   - 探索／俯視共用同一場景，垂直拖曳時相機與節點高度一起平順過渡。
 *   - 電表層：DCU 在中央、電表排成一圈；選到電表時也可用底部轉盤切換。
 *   - 紅色數字徽章＝底下斷線數；滑過顯示資訊卡；右下圖例可點分級篩選
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { ArrowLeft, CircleDot, Crosshair, Orbit, X } from 'lucide-react'
import { geoCentroid, geoMercator } from 'd3-geo'
import { dcuById, type Dcu } from '@/data/dcuFleet'
import { countiesGeoAll, type GeoFeature } from '@/data/geo/geo'
import { dcuStat } from '@/data/dcuMetrics'
import { officesOfCity, type Health, type Selection } from '@/data/commandCenter'
import { CC, RADIAL_COLORS } from './ccTheme'
import { OpsSideInfo, OpsWorkspace, type OpsWorkspaceTools } from './OpsWorkspace'
import { SlidingMenu } from './SlidingMenu'
import { TierFilter } from './TierFilter'
import { createOutwardLabelLayout } from './outwardLabels'
import { AI_DIM, aiLit, useAiFocus, type AiFocus } from './aiFocus'
import { fitChartWidth } from './fitChartWidth'
import { childrenOf, CrossCard, dcuNode, discTex, MeterDial, pathOf, whereOf, type ConeDial, type TN } from './OpsCone3D'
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
  workspace: OpsWorkspaceTools
}

const BG = '#f7f2f3'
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
interface DN { n: TN; p: THREE.Vector3; r: number; role: Role; par?: string; label: boolean; focus?: boolean; ringR?: number
  /** 全台立體地圖上的縣市錨點：本身不畫，只承載標籤與點選 */
  anchor?: boolean }
/** 全台立體地圖的一個縣市塊：形狀已投影到場景座標，h＝擠出高度 */
interface CountyBlock { key: string | null; shapes: THREE.Shape[]; rings: THREE.Vector2[][]; h: number; color: string }
interface DLink { a: string; b: string; kind: 'tree' | 'grand' | 'actual' | 'owner'; alarm: boolean }
interface DScene {
  key: string; center: TN; nodes: DN[]; links: DLink[]
  /** 全台層地面上的同心圓半徑 */
  floor: number[] | null
  /** 全台層的立體縣市地圖（有值時取代同心圓） */
  map: CountyBlock[] | null
  target: THREE.Vector3; dist: number; topDist: number; dir: THREE.Vector3
  dial: ConeDial | null
  /** 電表焦點：保留環形旋轉與視角切換。 */
  locked: boolean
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

/* ---- 全台立體地圖 ---- */
/** 地圖在場景中的寬高（台灣本島約 MAP_H 高） */
const MAP_W = 230, MAP_H = 230
/** 縣市塊高度：所有縣市同一底座，斷線越多越高（線性，最多的那一塊＝底座＋MAP_SPAN） */
const MAP_BASE = 1.6, MAP_SPAN = 18
/** 金門、連江離本島太遠，搬到本島西北側（場景座標） */
const MAP_INSET: Record<string, [number, number]> = { 連江縣: [-92, -100], 金門縣: [-92, -62] }

let COUNTIES: { name: string; shapes: THREE.Shape[]; rings: THREE.Vector2[][]; center: THREE.Vector2 }[] | null = null
/** 縣市形狀投影一次後快取：x＝東西，y＝南北（往南為正，對應場景 z） */
function countyFeatures() {
  if (COUNTIES) return COUNTIES
  const feats = countiesGeoAll().features
  const main = feats.filter((f) => !(f.properties.name in MAP_INSET))
  const proj = geoMercator().fitExtent([[-MAP_W / 2, -MAP_H / 2], [MAP_W / 2, MAP_H / 2]], { type: 'FeatureCollection', features: main } as never)
  const polysOf = (f: GeoFeature): number[][][][] => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
  COUNTIES = feats.map((f) => {
    const name = f.properties.name as string
    const rings = polysOf(f).map((poly) => poly.map((ring) => {
      const out: THREE.Vector2[] = []
      for (const ll of ring) {
        const [x, y] = proj(ll as [number, number])!
        const last = out[out.length - 1]
        if (!last || Math.hypot(last.x - x, last.y - y) > 0.35) out.push(new THREE.Vector2(x, y))
      }
      return out
    }))
    const [cx, cy] = proj(geoCentroid(f as never))!
    const center = new THREE.Vector2(cx, cy)
    // 離島：整塊平移到插圖位置
    const inset = MAP_INSET[name]
    if (inset) {
      const dx = inset[0] - cx, dy = inset[1] - cy
      rings.forEach((poly) => poly.forEach((ring) => ring.forEach((v) => { v.x += dx; v.y += dy })))
      center.set(inset[0], inset[1])
    }
    // ExtrudeGeometry 在 XY 平面擠出，之後繞 X 轉 -90°：形狀的 (x, -y) 落在場景 (x, z)
    const shapes = rings.filter((poly) => poly[0].length >= 3).map((poly) => {
      const sh = new THREE.Shape(poly[0].map((v) => new THREE.Vector2(v.x, -v.y)))
      for (const hole of poly.slice(1)) if (hole.length >= 3) sh.holes.push(new THREE.Path(hole.map((v) => new THREE.Vector2(v.x, -v.y))))
      return sh
    })
    return { name, shapes, rings: rings.map((poly) => poly[0]), center }
  })
  return COUNTIES
}

function layoutDrill(sel: Selection, tiers: Record<Health, boolean>): DScene {
  const path = pathOf(sel)
  const F = path[path.length - 1]
  const C = F.kind === 'meter' ? path[path.length - 2] : F
  const shown = (t: TN, keep = false) => keep || tiers[t.health]
  const nodes: DN[] = [], links: DLink[] = []

  // ---- 全台：立體縣市地圖，高度＝斷線 DCU 數 ----
  if (C.kind === 'root') {
    const all = childrenOf(C, sel)
    const byName = new Map(all.map((c) => [c.label, c]))
    const maxBad = Math.max(1, ...all.map((c) => c.bad ?? 0))
    const map: CountyBlock[] = []
    for (const f of countyFeatures()) {
      const c = byName.get(f.name)
      const on = !!c && shown(c)
      const h = on ? MAP_BASE + MAP_SPAN * ((c!.bad ?? 0) / maxBad) : MAP_BASE * 0.5
      map.push({ key: on ? c!.key : null, shapes: f.shapes, rings: f.rings, h, color: on ? RADIAL_COLORS[c!.health] : '#d5dbe2' })
      if (on) nodes.push({ n: c!, p: new THREE.Vector3(f.center.x, h, f.center.y), r: 3, role: 'child', label: true, anchor: true })
    }
    return { key: 'root', center: C, nodes, links, floor: null, map, target: new THREE.Vector3(0, 0, 0), dist: MAP_H * 2.05,
      topDist: MAP_H * 2.3, dir: new THREE.Vector3(0, 0.9, 1).normalize(), dial: null, locked: false }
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
    const y = -12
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
        nodes.push({ n: dcuNode(d), p: new THREE.Vector3(Math.sin(a) * rr, -4, Math.cos(a) * rr), r: 2.2, role: 'peer', label: true })
      }
      links.push({ a: c.key, b: c.cross.peer, kind: c.cross.dir === 'out' ? 'actual' : 'owner', alarm: false })
    })
    const fp = si >= 0 ? pos.get(kids[si].key)! : null
    const dist = fp ? 80 : Math.max(120, R * 3.4)
    return {
      key: C.key, center: C, nodes, links, floor: null, map: null,
      target: fp ? fp.clone() : new THREE.Vector3(0, y / 2, 0),
      dist, topDist: dist,
      dir: fp ? new THREE.Vector3(0, 0.42, 1).normalize() : new THREE.Vector3(0, 0.8, 1).normalize(),
      dial: si >= 0 ? { items: kids, si, dcu: C } : null, locked: si >= 0,
    }
  }

  // ---- 縣市／區處：子節點散在中心四周，各帶一撮孫節點 ----
  const big = C.kind === 'city' || isDistrict(kids[0] ?? C)
  const R1 = Math.max(big ? 30 : 36, (n * (big ? 30 : 8.5)) / (2 * Math.PI))
  const cap = n > 150 ? 3 : n > 80 ? 4 : n > 40 ? 6 : n > 12 ? 9 : 14
  kids.forEach((c, j) => {
    // 子節點整齊排在同一圈、孫節點只往自己那一格的外側展開：線條都往外放射，不會互相交錯
    const a = (j / n) * Math.PI * 2
    const p = new THREE.Vector3(Math.sin(a) * R1, 0, Math.cos(a) * R1)
    nodes.push({ n: c, p, r: big ? 3 : 2.1, role: 'child', par: center.key, label: n <= 40 || (isAlarm(c) && n <= 140) })
    links.push({ a: center.key, b: c.key, kind: 'tree', alarm: c.health === 'off' })
    // childrenOf 已依「差→好」排序，所以截斷時保留有問題的
    const g = kidsOf(c, sel).filter((x) => shown(x)).slice(0, cap)
    const out = new THREE.Vector3(Math.sin(a), 0, Math.cos(a))
    const span = g.length > 1 ? Math.min(0.11, (((2 * Math.PI) / n) * 0.85) / (g.length - 1)) : 0
    g.forEach((x, q) => {
      const ga = a + (q - (g.length - 1) / 2) * span, gr = R1 + 16 + (q % 2) * 6
      const gp = new THREE.Vector3(Math.sin(ga) * gr, 0, Math.cos(ga) * gr)
      nodes.push({ n: x, p: gp, r: x.kind === 'meter' ? 0.9 : big ? 1.5 : 1.2, role: 'grand', par: c.key, label: false })
      links.push({ a: c.key, b: x.key, kind: 'grand', alarm: false })
    })
  })
  // 孫節點最遠到 R1＋22：整團都要入鏡
  const ext = R1 + 30
  return { key: center.key, center, nodes, links, floor: null, map: null, target: new THREE.Vector3(0, 0, 0), dist: ext * 3.3,
    topDist: ext * 3.4, dir: new THREE.Vector3(0, 0.85, 1).normalize(), dial: null, locked: false }
}

/** 往上一層：區處若是該縣市唯一的區處，直接回全台（否則會被自動帶回同一個區處） */
/** 第一次往下鑽時的返回提示：只顯示一次，幾秒後消失 */
const BACK_HINT_KEY = 'openhes.drill.backHint', BACK_HINT_MS = 5000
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
let GEO: { sphere: THREE.BufferGeometry; body: THREE.BufferGeometry; cap: THREE.BufferGeometry; ring: THREE.BufferGeometry; shadow: THREE.BufferGeometry } | null = null
const geo = () => (GEO ??= {
  sphere: new THREE.SphereGeometry(1, 40, 20),
  body: new THREE.CylinderGeometry(1, 1, 1.5, 28),
  cap: new THREE.CylinderGeometry(1.04, 1.04, 0.24, 28),
  ring: new THREE.RingGeometry(1.12, 1.32, 48),
  shadow: new THREE.PlaneGeometry(1, 1),
})
const isShared = (g: THREE.BufferGeometry) => !!GEO && Object.values(GEO).includes(g)

interface Item {
  d: DN; obj: THREE.Object3D; label?: CSS2DObject; badge?: CSS2DObject
  mats: THREE.Material[]; base: number[]
  cur: THREE.Vector3; from: THREE.Vector3; end: THREE.Vector3
  delay: number; born: boolean; arc?: { a0: number; da: number; R: number }
  alpha: number; top: number
  /** AI Agent 焦點以外的點：平順淡到 AI_DIM */
  dim: number
  /** 新長出來的節點由小變大 */
  scale: number
}

const easeOut = (k: number) => 1 - Math.pow(1 - k, 3)
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)

/** 地面柔和陰影（取代縣市底下的狀態環）：中心淡灰往外透明 */
let SHADOW: THREE.Texture | null = null
const shadowTex = () => SHADOW ??= (() => {
  const s = 128, c = document.createElement('canvas'); c.width = c.height = s
  const g = c.getContext('2d')!
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
  grd.addColorStop(0, 'rgba(60,72,88,.32)'); grd.addColorStop(0.55, 'rgba(60,72,88,.12)'); grd.addColorStop(1, 'rgba(60,72,88,0)')
  g.fillStyle = grd; g.fillRect(0, 0, s, s)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  return t
})()

/** 紅點（斷線、連線率 < 90%）放大，和立體樹一致 */
const RED_SCALE = 1.25
/** 資料柱高度（以節點半徑為單位）：線性比例，最矮 COL_MIN，電表最多的那根 COL_MIN + COL_SPAN */
const COL_MIN = 0.3, COL_SPAN = 6
/** 自發光比例：讓背光面不至於比標準色暗太多 */
const SELF_LIT = 0.22

/**
 * 節點外觀：
 * - 縣市：霧面球體，本體就是狀態標準色，底下一圈柔和陰影。
 * - 區處、DCU：資料柱，柱身是狀態標準色，柱高＝電表數（同一層互相比較）。
 * - 電表：沿用立體樹的圓點。
 * share＝這個節點的電表數佔同層最多者的比例（0–1）。
 */
function nodeObject(d: DN, mats: THREE.Material[], share: number): { obj: THREE.Object3D; top: number } {
  const n = d.n, col = n.health === 'none' ? '#94a3b8' : RADIAL_COLORS[n.health]
  const red = isAlarm(n)
  const g = new THREE.Group(), G = geo()
  if (d.anchor) return { obj: g, top: 0 }
  const shadow = (w: number, y: number) => {
    const sm = new THREE.MeshBasicMaterial({ map: shadowTex(), transparent: true, depthWrite: false })
    const sh = new THREE.Mesh(G.shadow, sm); sh.rotation.x = -Math.PI / 2; sh.position.y = y; sh.scale.setScalar(w); g.add(sh); mats.push(sm)
  }
  if (n.kind === 'city') {
    const k = red ? RED_SCALE : 1
    const m = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: SELF_LIT, roughness: 0.8, metalness: 0, transparent: true })
    const ball = new THREE.Mesh(G.sphere, m); ball.scale.setScalar(k); ball.position.y = k - 1; g.add(ball); mats.push(m)
    shadow(2.6 * k, -0.98)
    return { obj: g, top: 2 * k - 1 }
  }
  if (n.kind === 'meter') {
    const mark = n.health === 'none' ? 'none' : n.cross ? n.cross.dir : ''
    const m = new THREE.SpriteMaterial({ map: discTex(d.focus ? FOCUS : red ? col : '#ffffff', d.focus ? '#1e3a8a' : col, mark as Parameters<typeof discTex>[2]), transparent: true, alphaTest: 0.3, fog: true })
    const s = new THREE.Sprite(m); s.scale.setScalar((2 / 0.84) * (red && !d.focus ? RED_SCALE : 1)); g.add(s); mats.push(m)
    return { obj: g, top: 1 }
  }
  // 區處、DCU：資料柱。底部固定在 y＝-0.75，往上長。
  const body = d.role === 'peer' ? CROSS : col
  const w = red ? RED_SCALE : 1
  // 下一層的預覽柱壓低，主角仍是目前這一層
  const h = COL_MIN + COL_SPAN * (d.role === 'grand' ? 0.4 : 1) * Math.max(0, Math.min(1, share))
  const bm = new THREE.MeshStandardMaterial({ color: body, emissive: body, emissiveIntensity: SELF_LIT, roughness: 0.78, metalness: 0, transparent: true })
  const bar = new THREE.Mesh(G.body, bm); bar.scale.set(w, h / 1.5, w); bar.position.y = -0.75 + h / 2; g.add(bar); mats.push(bm)
  // 頂面淡一階，看得出柱頂
  const cm = new THREE.MeshBasicMaterial({ color: new THREE.Color(body).lerp(new THREE.Color('#ffffff'), 0.35), transparent: true })
  const cap = new THREE.Mesh(G.cap, cm); cap.scale.set(w, 0.5, w); cap.position.y = -0.75 + h + 0.06; g.add(cap); mats.push(cm)
  shadow(2.8 * w, -0.74)
  if (d.role === 'center' || d.role === 'peer') {
    const rm = new THREE.MeshBasicMaterial({ color: d.role === 'peer' ? CROSS : FOCUS, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false })
    const ring = new THREE.Mesh(G.ring, rm); ring.rotation.x = -Math.PI / 2; ring.position.y = -0.72; ring.scale.setScalar(1.25 * w); g.add(ring); mats.push(rm)
  }
  return { obj: g, top: -0.75 + h + 0.2 }
}

interface Built {
  S: DScene; group: THREE.Group; offset: THREE.Vector3; items: Map<string, Item>
  mats: THREE.Material[]; labels: CSS2DObject[]
  /** 回傳 true＝還在動 */
  step: (now: number, flatness: number) => boolean
  fade: (now: number, to: number, dur: number, keep?: string) => void
  collapse: (now: number, dur: number) => void
  hot: (key: string | null) => void
  /** AI Agent 圖表點選：只留這幾個點，其他透明化 */
  light: (focus: AiFocus | null) => void
  posOf: (key: string) => THREE.Vector3 | undefined
  /** 立體地圖的縣市塊（射線點選） */
  pickables: THREE.Object3D[]
}

type Enter = 'still' | 'burst' | 'fadeIn' | 'morph'

function buildScene(S: DScene, offset: THREE.Vector3, enter: Enter, prev: Map<string, THREE.Vector3> | null, keep: string | null): Built {
  const group = new THREE.Group(); group.position.copy(offset)
  const items = new Map<string, Item>()
  const allMats: THREE.Material[] = []
  const labels: CSS2DObject[] = []

  // 地面：只留同心圓，不畫方格
  if (S.floor) {
    for (const R of S.floor) {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 128; i++) { const a = (i / 128) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * R, 0.05, Math.sin(a) * R)) }
      const lm = new THREE.LineBasicMaterial({ color: '#6b7684', transparent: true, opacity: 0.85 })
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lm)); allMats.push(lm)
    }
  }

  // 全台立體地圖：每個縣市擠出成塊，頂面＝狀態色、側面深一階、頂緣白線分界
  const mapParts: { key: string | null; mesh: THREE.Mesh; top: THREE.MeshStandardMaterial; fade: THREE.Material[]; base: number[] }[] = []
  const pickables: THREE.Object3D[] = []
  if (S.map) {
    // 底圖格線由畫布背景提供，這裡不再疊一層透視格線
    for (const b of S.map) {
      const geom = new THREE.ExtrudeGeometry(b.shapes, { depth: b.h, bevelEnabled: false })
      const top = new THREE.MeshStandardMaterial({ color: b.color, emissive: b.color, emissiveIntensity: SELF_LIT, roughness: 0.8, metalness: 0, transparent: true })
      const side = new THREE.MeshStandardMaterial({ color: new THREE.Color(b.color).lerp(new THREE.Color('#33404f'), 0.22), roughness: 0.85, metalness: 0, transparent: true })
      const mesh = new THREE.Mesh(geom, [top, side]); mesh.rotation.x = -Math.PI / 2
      mesh.userData.key = b.key
      group.add(mesh)
      const fade: THREE.Material[] = [top, side]
      for (const ring of b.rings) {
        const lm = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95 })
        const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ring.map((v) => new THREE.Vector3(v.x, 0, v.y))), lm)
        line.position.y = b.h + 0.04; line.userData.top = b.h + 0.04
        mesh.userData.lines = [...(mesh.userData.lines ?? []), line]
        group.add(line); fade.push(lm)
      }
      allMats.push(...fade)
      if (b.key) pickables.push(mesh)
      mapParts.push({ key: b.key, mesh, top, fade, base: fade.map((m) => m.opacity) })
    }
  }

  const byKey = new Map(S.nodes.map((d) => [d.n.key, d]))
  // 柱高以同一場景、同一類型中電表最多的節點為基準
  const maxMeters = new Map<string, number>()
  for (const d of S.nodes) maxMeters.set(d.n.kind, Math.max(maxMeters.get(d.n.kind) ?? 0, d.n.meters))
  for (const d of S.nodes) {
    const mats: THREE.Material[] = []
    const { obj, top } = nodeObject(d, mats, d.n.meters / Math.max(1, maxMeters.get(d.n.kind) ?? 1))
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
      label = new CSS2DObject(el)
      label.renderOrder = d.focus ? 2 : d.role === 'center' ? 1 : 0
      group.add(label); labels.push(label)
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
    items.set(d.n.key, { d, obj, label, badge, mats, base, cur: from.clone(), from, end, delay, born, arc, alpha: 1, dim: 1, top, scale: born ? 0.1 : 1 })
  }

  // 連線
  const tree = S.links.filter((l) => l.kind === 'tree' || l.kind === 'grand')
  const cols: number[] = []
  const c = new THREE.Color()
  for (const l of tree) { c.set(l.alarm ? '#ef4444' : l.kind === 'grand' ? '#b3bcc8' : '#8794a6'); cols.push(c.r, c.g, c.b, 1, c.r, c.g, c.b, 1) }
  const treeGeo = new THREE.BufferGeometry()
  treeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tree.length * 6), 3))
  treeGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 4))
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
        const a = items.get(l.a)?.obj.position, b = items.get(l.b)?.obj.position
        if (!a || !b) return
        arr.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6)
      })
      g.attributes.position.needsUpdate = true; g.computeBoundingSphere()
    }
    fill(tree, treeGeo)
    const col = treeGeo.attributes.color as THREE.BufferAttribute
    tree.forEach((l, i) => {
      const a = items.get(l.b)?.dim ?? 1
      if (col.getW(i * 2) === a) return
      col.setW(i * 2, a); col.setW(i * 2 + 1, a); col.needsUpdate = true
    })
    crossSets.forEach((x) => { fill(x.ls, x.g); if (x.dashed) x.o.computeLineDistances() })
  }

  // 動畫狀態
  const DUR = enter === 'morph' ? 650 : 850
  let t0 = -1
  let fadeA = { from: enter === 'fadeIn' ? 0 : 1, to: 1, t0: 0, dur: enter === 'fadeIn' ? 650 : 0, keep: (keep ?? undefined) as string | undefined, started: false }
  let collapseAt: { t0: number; dur: number } | null = null
  let hotKey: string | null = null
  /** null＝不淡化；子節點在焦點內時，它的孫節點一起留著 */
  let lit: Set<string> | null = null
  // 中心柱半透明，不擋住後面的焦點
  const dimOf = (key: string) => !lit || lit.has(key) ? 1 : key === S.center.key ? 0.35 : AI_DIM
  const ease = (from: number, to: number) => Math.abs(to - from) < 0.005 ? to : from + (to - from) * 0.18
  const mapDim = new Map<object, number>()
  const moving = enter === 'burst' || enter === 'morph'

  const apply = (it: Item, alpha: number, flatness: number) => {
    const sc = it.d.r * (it.d.n.key === hotKey ? 1.25 : 1)
    const pos = it.obj.position.copy(it.cur)
    pos.y *= 1 - flatness
    it.obj.scale.setScalar(sc * it.scale)
    it.mats.forEach((m, i) => { m.opacity = it.base[i] * alpha * it.dim })
    it.obj.visible = alpha > 0.01
    it.alpha = alpha
    it.label?.position.copy(pos)
    // 徽章保留在節點旁，名稱則依相機投影放到分支外側。
    it.badge?.position.set(pos.x, pos.y + it.d.r * it.top * (1 - flatness), pos.z - it.d.r * 0.75 * flatness)
  }

  const step = (now: number, flatness: number) => {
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
      it.dim = ease(it.dim, dimOf(it.d.n.key))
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
      apply(it, keepIt ? 1 : sceneA * (collapseAt ? 1 - ck : 1), flatness)
      if (it.label) it.label.element.style.visibility = it.scale < 0.7 ? 'hidden' : 'visible'
    }
    // 立體地圖：進場時從地面長高，淡入淡出跟著場景
    if (mapParts.length) {
      const rise = moving ? easeOut(Math.min(1, Math.max(0, (now - t0) / DUR))) : 1
      if (rise < 1) busy = true
      const a = sceneA * (collapseAt ? 1 - ck : 1)
      for (const m of mapParts) {
        const k = 0.04 + 0.96 * rise * (collapseAt ? 1 - ck : 1)
        m.mesh.scale.z = k
        for (const line of m.mesh.userData.lines as THREE.Object3D[]) line.position.y = line.userData.top * k
        const md = ease(mapDim.get(m) ?? 1, !lit || (m.key && lit.has(m.key)) ? 1 : AI_DIM)
        mapDim.set(m, md)
        m.fade.forEach((mt, i) => { mt.opacity = m.base[i] * a * md })
        m.mesh.visible = a > 0.01
      }
    }
    if (collapseAt && ck < 1) busy = true
    // 跨台連線（treeMat 以外）在有焦點時整組淡化；樹狀連線逐條跟著節點
    lineMats.forEach((m, i) => { m.opacity = lineBase[i] * sceneA * (collapseAt ? 1 - ck : 1) * (lit && i > 0 ? AI_DIM : 1) })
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
    hot(key) {
      hotKey = key
      for (const m of mapParts) m.top.emissiveIntensity = m.key && m.key === key ? SELF_LIT + 0.3 : SELF_LIT
    },
    light(focus) {
      lit = aiLit(focus, S.nodes.filter((d) => d.role !== 'center').map((d) => ({ key: d.n.key, label: d.n.label })))
      if (lit) for (const d of S.nodes) if (d.role === 'grand' && d.par && lit.has(d.par)) lit.add(d.n.key)
    },
    pickables,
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
  handlers: { pick: (d: DN) => void; hover: (h: HoverInfo | null) => void; changeView: (dim: DrillDim) => void }
  setScene: (S: DScene) => void
  setView: (dim: DrillDim) => void
  setHot: (key: string | null) => void
  setAi: (focus: AiFocus | null) => void
  recenter: () => void
  destroy: () => void
}

interface CameraFrame {
  target: THREE.Vector3
  direction: THREE.Vector3
  distance: number
  flatness: number
}

function createEngine(host: HTMLDivElement, initialDim: DrillDim): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearColor(0x000000, 0)
  host.appendChild(renderer.domElement)
  const css = new CSS2DRenderer()
  Object.assign(css.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '0', overflow: 'visible' })
  host.appendChild(css.domElement)

  const scene = new THREE.Scene()
  const fog = new THREE.Fog(BG, 200, 600); scene.fog = fog
  scene.add(new THREE.HemisphereLight(0xffffff, 0xc8d0da, 1.6))
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(60, 140, 90); scene.add(sun)
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 5000)
  camera.position.set(0, 160, 300)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.1
  controls.minDistance = 20; controls.maxDistance = 1400; controls.screenSpacePanning = true; controls.enablePan = false

  // 全台層沿用原本的 root zoom；縣市以下則以每層的自動入鏡距離限制縮放範圍。
  const ROOT_MIN_DISTANCE = 20, ROOT_MAX_DISTANCE = 1400
  const VIEW_MIN_POLAR = THREE.MathUtils.degToRad(14)
  const VIEW_MAX_POLAR = THREE.MathUtils.degToRad(78)

  let cur: Built | null = null
  const outgoing: Built[] = []
  let pending: { S: DScene; offset: THREE.Vector3; at: number } | null = null
  let tween: { t0: number; dur: number; move: (progress: number) => void } | null = null
  let view = initialDim
  let flatness = view === '2d' ? 1 : 0
  let hover: string | null = null, ext: string | null = null
  /** 左邊排行圖滑過的節點 */
  let roseHot: string | null = null
  const resolution = new THREE.Vector2()
  const UP = new THREE.Vector3(0, 1, 0)

  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1
    resolution.set(w, h)
    renderer.setSize(w, h); css.setSize(w, h)
    camera.aspect = w / h; camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize); ro.observe(host); resize()

  const flyTo = (target: THREE.Vector3, pos: THREE.Vector3, dur: number, toFlatness = flatness) => {
    const fromTarget = controls.target.clone(), fromPosition = camera.position.clone(), fromFlatness = flatness
    tween = { t0: performance.now(), dur, move: (progress) => {
      controls.target.lerpVectors(fromTarget, target, progress)
      camera.position.lerpVectors(fromPosition, pos, progress)
      flatness = THREE.MathUtils.lerp(fromFlatness, toFlatness, progress)
    } }
  }
  const currentFrame = (): CameraFrame => {
    const offset = camera.position.clone().sub(controls.target)
    return { target: controls.target.clone(), direction: offset.clone().normalize(), distance: offset.length(), flatness }
  }
  const viewFrame = (b: Built, dim: DrillDim, yaw = 0): CameraFrame => {
    const S = b.S
    const flat = dim === '2d'
    const target = S.target.clone()
    if (flat) target.y = 0
    const direction = (flat ? TOP_DIR : S.dir).clone().applyAxisAngle(UP, yaw)
    const nodes = flat ? S.nodes.map(({ p, r }) => ({ p: new THREE.Vector3(p.x, 0, p.z), r })) : S.nodes
    const distance = fitChartWidth(host, target, direction, flat ? S.topDist : S.dist, nodes)
    return { target: target.add(b.offset), direction, distance, flatness: flat ? 1 : 0 }
  }
  const tiltDirection = new THREE.Vector3()
  const applyTilt = (from: CameraFrame, to: CameraFrame, progress: number) => {
    controls.target.lerpVectors(from.target, to.target, progress)
    tiltDirection.lerpVectors(from.direction, to.direction, progress).normalize()
    camera.position.copy(controls.target).addScaledVector(tiltDirection, THREE.MathUtils.lerp(from.distance, to.distance, progress))
    flatness = THREE.MathUtils.lerp(from.flatness, to.flatness, progress)
  }
  const easeTilt = (to: CameraFrame, dur: number) => {
    const from = currentFrame()
    tween = { t0: performance.now(), dur, move: (progress) => applyTilt(from, to, progress) }
  }
  const syncControls = (b: Built, fittedDistance?: number) => {
    controls.enableRotate = !b.S.locked && view === '3d'
    controls.enablePan = false // 中心點固定：任何層級都不能把圖拖走，只能旋轉、縮放、切換視角
    if (b.S.key === 'root') {
      controls.minDistance = ROOT_MIN_DISTANCE
      controls.maxDistance = ROOT_MAX_DISTANCE
    } else {
      const fit = fittedDistance ?? viewFrame(b, view).distance
      controls.minDistance = Math.max(ROOT_MIN_DISTANCE, fit * 0.55)
      controls.maxDistance = Math.min(ROOT_MAX_DISTANCE, fit * 1.65)
    }
  }
  const flyScene = (b: Built, dur = 950) => {
    const frame = viewFrame(b, view)
    syncControls(b, frame.distance)
    flyTo(frame.target, frame.target.clone().addScaledVector(frame.direction, frame.distance), dur, frame.flatness)
  }
  const ws = host.closest('.cone-workspace')
  const dockMo = new MutationObserver(() => { if (cur && !tween && !down) flyScene(cur, 500) })
  if (ws) dockMo.observe(ws, { attributes: true, attributeFilter: ['data-map-docked'] })
  let aiFocus: AiFocus | null = null
  const install = (b: Built) => { cur = b; scene.add(b.group); b.hot(hover ?? roseHot ?? ext); b.light(aiFocus) }

  // 螢幕空間挑選
  const v = new THREE.Vector3()
  const labelOrigin = new THREE.Vector3()
  const ray = new THREE.Raycaster()
  const placeLabel = createOutwardLabelLayout(camera, resolution)
  const pickAt = (cx: number, cy: number): Item | null => {
    if (!cur || pending) return null
    const rect = renderer.domElement.getBoundingClientRect()
    const x = cx - rect.left, y = cy - rect.top
    // 立體地圖：直接用射線打縣市塊
    if (cur.pickables.length) {
      ray.setFromCamera(new THREE.Vector2((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1), camera)
      const hit = ray.intersectObjects(cur.pickables, false)[0]
      const it = hit ? cur.items.get(hit.object.userData.key as string) : undefined
      if (it && it.alpha >= 0.5) return it
    }
    const f = rect.height / 2 / Math.tan((camera.fov * Math.PI) / 360)
    let best: Item | null = null, bestS = Infinity
    for (const it of cur.items.values()) {
      if (it.alpha < 0.5) continue
      v.copy(it.obj.position).add(cur.offset)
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
  type Tilt = { next: DrillDim; from: CameraFrame; to: CameraFrame; restore: CameraFrame }
  type MouseDrag = { mode: 'undecided' | 'spin' | 'pan' | 'tilt' | 'orbit'; lastX: number; lastY: number; tilt?: Tilt }
  let down: { id: number; x: number; y: number; dragged: boolean; mouse?: MouseDrag } | null = null
  const el = renderer.domElement
  el.style.cursor = 'grab'
  const spinOff = new THREE.Vector3(), panOffset = new THREE.Vector3(), panUp = new THREE.Vector3()
  const orbitOff = new THREE.Vector3(), orbitSpherical = new THREE.Spherical()
  let spinVel = 0
  const spin = (a: number) => {
    spinOff.copy(camera.position).sub(controls.target).applyAxisAngle(UP, a)
    camera.position.copy(controls.target).add(spinOff)
  }
  const viewSettled = () => flatness === (view === '2d' ? 1 : 0)
  const moveMouse = (drag: MouseDrag, dx: number, dy: number, x: number, y: number) => {
    if (!cur) return
    if (drag.mode === 'orbit') {
      tween = null
      orbitSpherical.setFromVector3(orbitOff.copy(camera.position).sub(controls.target))
      orbitSpherical.theta -= (x - drag.lastX) * 0.006
      orbitSpherical.phi = THREE.MathUtils.clamp(orbitSpherical.phi - (y - drag.lastY) * 0.005, VIEW_MIN_POLAR, VIEW_MAX_POLAR)
      camera.position.copy(controls.target).add(orbitOff.setFromSpherical(orbitSpherical))
      drag.lastX = x
      drag.lastY = y
      return
    }
    if (drag.mode === 'undecided') {
      if (Math.hypot(dx, dy) < 9) return
      const towardNext = view === '3d' ? dy : -dy
      if (towardNext > 0 && Math.abs(dy) > Math.abs(dx) * 1.45) {
        const from = currentFrame()
        const next = view === '3d' ? '2d' : '3d'
        const yaw = Math.atan2(from.direction.x, from.direction.z)
        drag.mode = 'tilt'
        drag.tilt = {
          next, from, to: viewFrame(cur, next, yaw),
          restore: viewSettled() ? from : viewFrame(cur, view, yaw),
        }
      } else {
        if (!viewSettled()) return
        drag.mode = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'spin' : 'pan'
        if (drag.mode === 'pan' && !controls.enablePan) return
      }
      tween = null
    }
    if (drag.tilt) {
      const travel = drag.tilt.next === '2d' ? dy : -dy
      const progress = THREE.MathUtils.clamp((travel - 9) / 128, 0, 1)
      applyTilt(drag.tilt.from, drag.tilt.to, progress)
    } else if (drag.mode === 'spin') {
      const a = -(x - drag.lastX) * 0.006
      spin(a)
      spinVel = a
    } else if (controls.enablePan) {
      const focal = resolution.y / 2 / Math.tan((camera.fov * Math.PI) / 360)
      const unitsPerPixel = camera.position.distanceTo(controls.target) / focal
      panOffset.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar((drag.lastX - x) * unitsPerPixel)
      panUp.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar((y - drag.lastY) * unitsPerPixel)
      panOffset.add(panUp)
      controls.target.add(panOffset)
      camera.position.add(panOffset)
    }
    drag.lastX = x
    drag.lastY = y
  }
  const onMove = (e: PointerEvent) => {
    if (down?.id === e.pointerId) {
      const dx = e.clientX - down.x, dy = e.clientY - down.y
      down.dragged ||= Math.hypot(dx, dy) >= 5
      if (down.mouse) moveMouse(down.mouse, dx, dy, e.clientX, e.clientY)
      return
    }
    const it = pickAt(e.clientX, e.clientY)
    const k = it ? it.d.n.key : null
    if (k !== hover) { hover = k; cur?.hot(hover ?? roseHot ?? ext) }
    el.style.cursor = it ? 'pointer' : 'grab'
    eng.handlers.hover(it ? { x: e.clientX, y: e.clientY, title: it.d.n.kind === 'meter' ? it.d.n.key : it.d.n.label, lines: it.d.n.info, color: RADIAL_COLORS[it.d.n.health] } : null)
  }
  const onDown = (e: PointerEvent) => {
    if (!e.isPrimary) return
    const direct = e.pointerType === 'mouse' && e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey
    const orbit = e.pointerType === 'mouse' && e.button === 2 && view === '3d'
    if (direct || orbit) {
      // 左鍵判定傾斜／水平旋轉；右鍵在安全角度內自由調整視角。
      e.preventDefault()
      e.stopImmediatePropagation()
      el.setPointerCapture(e.pointerId)
    }
    down = {
      id: e.pointerId, x: e.clientX, y: e.clientY, dragged: false,
      mouse: orbit
        ? { mode: 'orbit', lastX: e.clientX, lastY: e.clientY }
        : direct ? { mode: 'undecided', lastX: e.clientX, lastY: e.clientY } : undefined,
    }
    spinVel = 0
    el.style.cursor = 'grabbing'
    eng.handlers.hover(null)
  }
  const finish = (e: PointerEvent, released: boolean) => {
    if (down?.id !== e.pointerId) return
    const tilt = down.mouse?.tilt
    const dy = e.clientY - down.y
    const click = released && !down.dragged && e.button === 0 && Math.hypot(e.clientX - down.x, dy) < 5
    if (down.mouse?.mode !== 'spin' || !released) spinVel = 0
    down = null
    el.style.cursor = 'grab'
    if (tilt && cur) {
      const travel = tilt.next === '2d' ? dy : -dy
      if (released && travel >= 64) {
        view = tilt.next
        syncControls(cur)
        easeTilt(tilt.to, 340)
        eng.handlers.changeView(view)
      } else {
        easeTilt(tilt.restore, 260)
      }
    } else if (click) {
      const it = pickAt(e.clientX, e.clientY)
      if (it) eng.handlers.pick(it.d)
    }
  }
  const onUp = (e: PointerEvent) => finish(e, true)
  const onCancel = (e: PointerEvent) => finish(e, false)
  const onLeave = () => { hover = null; cur?.hot(roseHot ?? ext); eng.handlers.hover(null) }
  const onContextMenu = (e: MouseEvent) => e.preventDefault()
  const onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    e.preventDefault(); e.stopImmediatePropagation()
    if (down || !viewSettled()) return
    tween = null; spinVel = 0
    spin(-e.deltaX * 0.004)
  }
  el.addEventListener('pointermove', onMove); el.addEventListener('pointerdown', onDown, true); el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onCancel); el.addEventListener('lostpointercapture', onCancel); el.addEventListener('pointerleave', onLeave)
  el.addEventListener('contextmenu', onContextMenu)
  el.addEventListener('wheel', onWheel, { capture: true, passive: false })

  // 左邊排行圖滑過的列：大圖同一個節點亮起
  const onRoseHot = (e: Event) => { roseHot = (e as CustomEvent<string | null>).detail; cur?.hot(hover ?? roseHot ?? ext) }
  window.addEventListener('ops-rose-hot', onRoseHot)
  // 把大圖的方向告訴左邊的排行圖：每個節點在畫面上的方位角（前方＝畫面下方）與目前焦點
  let lastSig = ''
  const publishOrient = () => {
    if (!cur) return
    const off = camera.position.clone().sub(controls.target)
    const yaw = Math.atan2(off.x, off.z), cy = Math.cos(yaw), sy = Math.sin(yaw)
    const c = cur.items.get(cur.S.center.key)?.end ?? new THREE.Vector3()
    const angles: { key: string; label: string; a: number }[] = []
    for (const [key, it] of cur.items) {
      if (key === cur.S.center.key) continue
      const x = it.end.x - c.x, z = it.end.z - c.z
      if (Math.hypot(x, z) < 1e-3) continue
      angles.push({ key, label: it.d.n.label, a: Math.atan2(x * sy + z * cy, x * cy - z * sy) })
    }
    const focus = hover ?? ext
    const sig = `${cur.S.key}|${yaw.toFixed(3)}|${focus}|${angles.length}`
    if (sig === lastSig) return
    lastSig = sig
    window.dispatchEvent(new CustomEvent('ops-drill-orient', { detail: { scene: cur.S.key, angles, focus } }))
  }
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
    if (!down && !tween && Math.abs(spinVel) > 1e-4) { spin(spinVel); spinVel *= 0.92 }
    if (tween) {
      const k = Math.min(1, (now - tween.t0) / tween.dur)
      tween.move(easeInOut(k))
      if (k >= 1) tween = null
    }
    cur?.step(now, flatness)
    for (let i = outgoing.length - 1; i >= 0; i--) if (!outgoing[i].step(now, flatness)) { disposeBuilt(outgoing[i]); outgoing.splice(i, 1) }
    // 霧跟鏡頭距離走：近清遠淡；CSS 標籤跟著淡
    const d = camera.position.distanceTo(controls.target)
    fog.near = d * 1.05; fog.far = d * 2.6
    controls.update()
    renderer.render(scene, camera)
    publishOrient()
    for (const b of [cur, ...outgoing]) {
      if (!b) continue
      for (const it of b.items.values()) {
        if (!it.label && !it.badge) continue
        v.copy(it.obj.position).add(b.offset)
        const ff = Math.min(1, Math.max(0, (camera.position.distanceTo(v) - fog.near) / (fog.far - fog.near)))
        const o = String(it.alpha * (it.d.role === 'center' ? 1 : it.dim) * (1 - ff * 0.85))
        if (it.label) {
          const parent = it.d.par ? b.items.get(it.d.par) : undefined
          labelOrigin.copy(b.offset)
          if (parent) labelOrigin.add(parent.obj.position)
          const radiusScale = it.d.n.kind === 'meter' ? 1.04 : it.d.role === 'center' || it.d.role === 'peer' ? 1.45 : 1.2
          placeLabel(it.label, v, it.obj.scale.x * radiusScale, it.d.role === 'center' ? undefined : labelOrigin)
          it.label.element.style.opacity = o
        }
        if (it.badge) it.badge.element.style.opacity = o
      }
    }
    css.render(scene, camera)
  }
  loop()

  const eng: Engine = {
    handlers: { pick: () => {}, hover: () => {}, changeView: () => {} },
    setScene(S) {
      const now = performance.now()
      if (down) { down = null; el.style.cursor = 'grab' }
      spinVel = 0
      if (pending) {
        // 還在飛進去的途中又換了：直接在預定位置長出最新的場景
        const p = pending; pending = null
        outgoing.forEach(disposeBuilt); outgoing.length = 0
        install(buildScene(S, p.offset, 'burst', null, null)); flyScene(cur!)
        return
      }
      const old = cur
      if (!old) {
        const b = buildScene(S, new THREE.Vector3(), 'still', null, null)
        install(b)
        const frame = viewFrame(b, view)
        controls.target.copy(frame.target)
        camera.position.copy(frame.target).addScaledVector(frame.direction, frame.distance)
        flatness = frame.flatness
        syncControls(b, frame.distance)
        return
      }
      if (old.S.key === S.key) {
        // 同一層：篩選或換電表 → 節點滑到新位置（同一圈沿圓弧轉）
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
        const P = old.offset.clone().add(inOld.obj.position)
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
        off.y += back.p.y * flatness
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
    setView(dim) {
      if (view === dim) return
      view = dim
      if (down) { down = null; el.style.cursor = 'grab' }
      spinVel = 0
      if (!cur) return
      const { direction } = currentFrame()
      const frame = viewFrame(cur, dim, Math.atan2(direction.x, direction.z))
      syncControls(cur, frame.distance)
      easeTilt(frame, 560)
    },
    setHot(key) { ext = key; cur?.hot(hover ?? roseHot ?? ext) },
    setAi(focus) { aiFocus = focus; cur?.light(focus) },
    recenter() { if (cur) flyScene(cur, 700) },
    destroy() {
      window.dispatchEvent(new CustomEvent('ops-drill-orient', { detail: null }))
      window.removeEventListener('ops-rose-hot', onRoseHot)
      cancelAnimationFrame(raf); ro.disconnect(); dockMo.disconnect(); controls.dispose()
      el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerdown', onDown, true); el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onCancel); el.removeEventListener('lostpointercapture', onCancel); el.removeEventListener('pointerleave', onLeave)
      el.removeEventListener('contextmenu', onContextMenu)
      el.removeEventListener('wheel', onWheel, true)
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
export function OpsDrill3D({ sel, onPick, onHover, hoverCity, dim, onDim, workspace }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const eng = useRef<Engine | null>(null)
  const initialDim = useRef(dim)
  const [tiers, setTiers] = useState(ALL_TIERS)
  const S = useMemo(() => layoutDrill(sel, tiers), [sel, tiers])
  const path = useMemo(() => pathOf(sel), [sel])

  useEffect(() => {
    const e = createEngine(wrapRef.current!, initialDim.current)
    eng.current = e
    return () => { e.destroy(); eng.current = null }
  }, [])
  const cb = useRef({ onPick, onHover, onDim, sel }); cb.current = { onPick, onHover, onDim, sel }
  useEffect(() => {
    if (!eng.current) return
    eng.current.handlers = {
      // 點中心（或已選的電表）＝往上一層；其他＝鑽進去
      pick: (d) => cb.current.onPick(d.role === 'center' || d.focus ? upPick(cb.current.sel) : d.n.pick),
      hover: (h) => cb.current.onHover(h),
      changeView: (dim) => cb.current.onDim(dim),
    }
  }, [])
  useEffect(() => { eng.current?.setScene(S) }, [S])
  useEffect(() => { eng.current?.setView(dim) }, [dim])
  useEffect(() => { eng.current?.setHot(hoverCity ?? null) }, [hoverCity])
  const aiFocus = useAiFocus((s) => s.focus)
  useEffect(() => { eng.current?.setAi(aiFocus) }, [aiFocus])

  // 電表轉盤：←→／滾輪／按鈕
  const dial = S.dial
  const spin = (d: number) => {
    if (!dial) return
    const n = dial.items.length
    onPick(dial.items[(((dial.si + d) % n) + n) % n].pick)
  }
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
  const where = whereOf(sel)

  // 回上一層：返回鈕、Esc，以及第一次往下鑽時的提示
  const atRoot = path.length === 1
  const up = atRoot ? null : upPick(sel)
  const upName = up ? (() => { const t = pathOf({ ...sel, ...up }); const u = t[t.length - 1]; return u.kind === 'root' ? '全台' : u.kind === 'meter' ? u.key : u.label })() : ''
  const goUp = () => { if (up) onPick(up) }
  const goUpRef = useRef(goUp); goUpRef.current = goUp
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('[aria-expanded="true"]'))) return
      goUpRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // 上一層是全台時不放返回鈕：點左上角 OpenHES 標誌就回全台（Esc 仍可用）
  const showBack = !!up && upName !== '全台'
  const [backHint, setBackHint] = useState(false)
  useEffect(() => {
    if (!showBack || backHint) return
    let seen = false
    try { seen = localStorage.getItem(BACK_HINT_KEY) === '1'; localStorage.setItem(BACK_HINT_KEY, '1') } catch { /* 無痕模式：每次都提示 */ }
    if (seen) return
    setBackHint(true)
  }, [showBack]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!backHint) return
    const id = setTimeout(() => setBackHint(false), BACK_HINT_MS)
    return () => clearTimeout(id)
  }, [backHint])
  const back = showBack && (
    <span className="dr-back-wrap">
      <button type="button" className="dr-back" onClick={() => { setBackHint(false); goUp() }} title="回上一層（Esc）" aria-keyshortcuts="Escape">
        <ArrowLeft size={14} />回 {upName}
      </button>
      {backHint && <span className="dr-back-hint" role="status">點這裡或按 Esc 回上一層</span>}
    </span>
  )

  return (
    <OpsWorkspace {...workspace} label="立體鑽取" onPick={onPick} crumbs={crumbs} back={back}
      help={<div className="space-y-2"><p>點選節點鑽進下一層。按左上「回上一層」、Esc、點中心或層級路徑可返回；點 OpenHES 標誌回全台。</p><p>按住左鍵，探索往下拖到俯視，俯視往上拖回探索。也可用視角按鈕切換。</p><p>左右拖曳或用觸控板兩指左右滑可旋轉；右鍵拖曳可調整視角；滾輪可在限制範圍內縮放。</p><p>電表層可用轉盤或方向鍵切換，長按可連續切換。</p></div>}
      legend={<DrillLegend root={S.key === 'root'} />}
      filters={<TierFilter tiers={tiers} options={TIERS} onChange={setTiers} />}
      camera={<SlidingMenu label="立體鑽取視角" className="cone-view-switch">
        <button type="button" data-menu-item="" aria-pressed={dim === '3d'} onClick={() => onDim('3d')}><Orbit size={14} />探索</button>
        <button type="button" data-menu-item="" aria-pressed={dim === '2d'} onClick={() => onDim('2d')}><CircleDot size={14} />俯視</button>
      </SlidingMenu>}
      resetCamera={<button type="button" onClick={() => eng.current?.recenter()} title="回到預設視角"
        aria-label="回到預設視角" className="cone-tool"><Crosshair size={15} /></button>}>
      <style>{LABEL_CSS}</style>
      <div ref={wrapRef} className="ops-drill-canvas ops-chart-viewport absolute inset-0" />
      {/* 窄畫面有轉盤時，工具列位置靠這個標記判斷（見 commandTree.css） */}
      {dial && <span hidden className="cone-filters-dial" />}

      {/* 旁欄：比照立體樹 1.0 的視窗系統——大標、行政區、跨台連線、指標排成一欄；地圖與排行會自動換到另一側 */}
      {where && (
        <OpsSideInfo side="right" summary={workspace.scopeSummary}>
          {workspace.pinMap && workspace.cornerMap && <div className="cone-side-map" aria-label="縣市 DCU 連線率">{workspace.cornerMap}</div>}
          <div className="cone-where" aria-live="polite">
            {where.trail.length > 0 && <div className="cone-where-trail">{where.trail.join(' · ')}</div>}
            {where.pre && <div className="cone-where-trail">{where.pre}</div>}
            <h2 className={`cone-where-title${sel.dcuId ? ' cc-num' : ''}`}>
              {where.title.split('・').map((t, i) => <span key={t} className="whitespace-nowrap">{i > 0 && !sel.meterId && '・'}{t}</span>)}
            </h2>
          </div>
          {sel.district && (
            <button onClick={() => onPick({ district: null, dcuId: null, meterId: null })} className="cone-plain h-9 px-2.5 flex items-center gap-1.5"
              style={{ color: CC.text }}>
              行政區：{sel.district}<X size={13} />
            </button>
          )}
          {pathDcu && <CrossCard dcuId={pathDcu} onPick={onPick} className="cone-plain w-[380px] max-w-full" />}
        </OpsSideInfo>
      )}
      {dial && <MeterDial dial={dial} onSpin={spin} onPick={onPick} />}
    </OpsWorkspace>
  )
}

const TIERS: [Health, string][] = [['normal', '≥ 97%'], ['warn', '90–97%'], ['alert', '< 90%'], ['off', '斷線'], ['none', '停用']]

function DrillLegend({ root }: { root: boolean }) {
  const row = 'flex items-center gap-2 h-5'
  return (
    <div className="ops-legend-list">
      {root
        ? <div className={row}><i className="w-3 h-3 rounded-full" style={{ background: RADIAL_COLORS.normal }} />縣市（顏色＝狀態，高度＝斷線 DCU 數）</div>
        : <div className={row}><span className="flex items-end gap-[2px] h-3"><i className="w-1.5 h-1.5 rounded-[1px]" style={{ background: RADIAL_COLORS.normal }} /><i className="w-1.5 h-3 rounded-[1px]" style={{ background: RADIAL_COLORS.warn }} /></span>區處／DCU（柱高＝電表數）</div>}
      <div className={row}><i className="w-3 h-3 rounded-full border-2 bg-white" style={{ borderColor: RADIAL_COLORS.normal }} />電表</div>
      <div className={row}><span className="dr-badge" style={{ position: 'static', transform: 'none' }}>3</span>底下斷線數</div>
      <div className={row}><i className="w-4 h-[2px]" style={{ background: CROSS }} />跨台連線</div>
    </div>
  )
}

const LABEL_CSS = `
.dr-label { pointer-events: none; white-space: nowrap; text-align: center; line-height: 1.2; font-family: 'Noto Sans TC', sans-serif; color: #1f2937; font-size: var(--ops-type-body);
  padding: 2px 4px; border-radius: 3px; background: rgba(247,242,243,.94); }
.dr-label b { display: block; font-weight: 600; }
.dr-label i { display: block; font-style: normal; font-size: var(--ops-type-detail); color: #64748b; }
.dr-label em { font-style: normal; font-weight: 700; color: #ef4444; }
.dr-label em.ok { color: #1f2937; }
.dr-sm { font-size: var(--ops-type-detail); }
.dr-sm b { font-weight: 500; }
.dr-center b, .dr-focus b { font-size: var(--ops-type-section); font-weight: 700; color: #1d4ed8; }
.dr-badge { display: inline-grid; place-items: center; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: #ef4444; color: #fff;
  font: 600 10px/1 Rubik, sans-serif; box-shadow: 0 0 0 1.5px #fff; transform: translate(12px, -2px); pointer-events: none; }
`
