/**
 * 操作版・立體樹（淺色 3D）—— 參考「Service Governance Center」拓撲圖（戰情室參考 01ubukf…gif、01dzeq…gif）：
 *
 *   - 淺灰底、節點是平面圓（灰階深淺＝節點類型），遠處以霧淡出，前清後淡、看得出景深
 *   - 每個節點的子層排成一圈、掛在它正下方（倒掛圓錐）；選中的子節點轉到正前方，再往下長一圈
 *   - 連線說話：顏色＝連線率分級、線寬＝涵蓋電表數、線段中央紅點＝異常／斷線、藍色虛線流動＝目前展開路徑
 *   - 節點內紅點＝斷線／異常；藍色迴轉箭頭＝歸屬異動（電表掛到非白名單 DCU）
 *   - 連線分級由層級路徑上方的篩選控制；上下游層數固定（ConeOpt）
 *
 * 版面與操作比照立體鑽取：中心固定、左右拖曳旋轉、上下拖曳切換視角、右鍵調整視角、滾輪縮放；
 * 點節點展開，點目前節點回上一層。電表層用轉盤或方向鍵換電表。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { ChevronLeft, ChevronRight, CircleDot, Crosshair, Orbit, X } from 'lucide-react'
import { DCUS, cityStats, dcuById, meterById, metersExpectedAll, metersExpectedOf, metersOfDcu, type Dcu, type Meter } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import { dcuHealth, meterHealth, officeLabel, officesOfCity, type Health, type Selection } from '@/data/commandCenter'
import { CC, RADIAL_COLORS, STATUS, STATUS_TEXT } from './ccTheme'
import { OpsSideInfo, OpsWorkspace, type OpsWorkspaceTools } from './OpsWorkspace'
import { SlidingMenu } from './SlidingMenu'
import { TierFilter } from './TierFilter'
import { useEscUp } from './useEscUp'
import { createOutwardLabelLayout } from './outwardLabels'
import { AI_DIM, aiLit, useAiFocus, type AiFocus } from './aiFocus'
import { fitChartWidth } from './fitChartWidth'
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
  issueOnly: boolean
  issues: Record<IssueKind, boolean>
}
type IssueKind = 'offline' | 'inbound'
export const DEFAULT_CONE: ConeOpt = {
  up: 2, down: 2, tiers: { normal: true, warn: true, alert: true, off: true, none: true },
  issueOnly: false, issues: { offline: true, inbound: true },
}

interface Props {
  sel: Selection
  opt: ConeOpt
  onChange: (opt: ConeOpt) => void
  onPick: (patch: Partial<Selection>) => void
  onHover: (h: HoverInfo | null) => void
  /** 台灣小地圖滑過的縣市：對應節點亮起 */
  hoverCity?: string | null
  /** 視角跟立體鑽取共用：3d＝探索、2d＝俯視 */
  dim: '3d' | '2d'
  onDim: (dim: '3d' | '2d') => void
  workspace: OpsWorkspaceTools
}
type ConeView = 'explore' | 'top'

const BG = '#f7f2f3'
const PATH_BLUE = '#2563eb'
const ALARM_RED = STATUS.red
/** 跨台連線（歸屬錯誤）的紫色 */
const CROSS = '#7c3aed'
interface IssueCounts { offlineDcus: number; offlineMeters: number; inbound: number }
const EMPTY_ISSUES: IssueCounts = { offlineDcus: 0, offlineMeters: 0, inbound: 0 }

function meterIssues(m: Meter | undefined, dcuId: string | null | undefined): IssueCounts {
  if (!m || m.disabled) return EMPTY_ISSUES
  return { offlineDcus: 0, offlineMeters: m.online ? 0 : 1, inbound: m.dcuId === dcuId && m.expectedDcuId !== dcuId ? 1 : 0 }
}

function matchingIssues(counts: IssueCounts, opt: ConeOpt): IssueCounts {
  return {
    offlineDcus: opt.issues.offline ? counts.offlineDcus : 0,
    offlineMeters: opt.issues.offline ? counts.offlineMeters : 0,
    inbound: opt.issues.inbound ? counts.inbound : 0,
  }
}
const hasIssues = (counts: IssueCounts) => counts.offlineDcus + counts.offlineMeters + counts.inbound > 0

export function coneIssueSelection(sel: Selection, opt: ConeOpt): Selection {
  if (!opt.issueOnly || !sel.meterId || hasIssues(matchingIssues(meterIssues(meterById.get(sel.meterId), sel.dcuId), opt))) return sel
  return { ...sel, meterId: null }
}

function indexIssues(city: string | null, district: string | null) {
  const index = new Map<string, IssueCounts>()
  for (const dcu of DCUS) {
    const counts: IssueCounts = {
      offlineDcus: dcuHealth(dcu) === 'off' ? 1 : 0,
      offlineMeters: metersExpectedAll(dcu.id).filter((m) => !m.disabled && !m.online).length,
      inbound: metersOfDcu(dcu.id).filter((m) => !m.disabled && m.expectedDcuId !== dcu.id).length,
    }
    index.set(dcu.id, counts)
    if (district && dcu.city === city && dcu.district !== district) continue
    for (const key of ['root', dcu.city, `${dcu.city}|${dcu.officeCode}`]) {
      const total = index.get(key) ?? { ...EMPTY_ISSUES }
      total.offlineDcus += counts.offlineDcus
      total.offlineMeters += counts.offlineMeters
      total.inbound += counts.inbound
      index.set(key, total)
    }
  }
  return index
}

function issueLabels(counts: IssueCounts, kind: Kind): string[] {
  const labels: string[] = []
  if (counts.offlineDcus) labels.push(`DCU 斷線 ${counts.offlineDcus.toLocaleString()}`)
  if (counts.offlineMeters) labels.push(kind === 'meter' ? '斷線' : `電表斷線 ${counts.offlineMeters.toLocaleString()}`)
  if (counts.inbound) labels.push(kind === 'meter' ? '它台連入' : `它台連入 ${counts.inbound.toLocaleString()}`)
  return labels
}
const issueColor = (counts: IssueCounts) => counts.offlineDcus || counts.offlineMeters ? RADIAL_COLORS.off : counts.inbound ? CROSS : STROKE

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
  // 跨台電表直接寫出對方 DCU：連到哪一台、從哪一台來
  const sub = cross ? (cross.dir === 'in' ? `來自 ${cross.peer}` : `連到 ${cross.peer}`) : h === 'normal' ? '連線' : h === 'off' ? '斷線' : h === 'none' ? '停用' : '歸屬錯誤'
  const rel = cross?.dir === 'in' ? `它台連入：白名單屬 ${m.expectedDcuId}，實際連到本台 ${dcu.key}`
    : cross?.dir === 'out' ? `連入它台：白名單屬本台 ${dcu.key}，實際連到 ${m.dcuId}` : `收容 DCU ${m.dcuId}`
  return { key: m.id, kind: 'meter', label: m.id.slice(-6), sub, health: h, rate: m.online ? 100 : 0, meters: 1, cross,
    pick: { ...dcu.pick, dcuId: dcu.key, meterId: m.id },
    info: [m.id, m.disabled ? '停用' : m.online ? '連線' : `斷線，最後連線 ${m.last.replace(/-/g, '/')}`, rel] }
}

/** 某台 DCU 的跨台連線彙整（依對方 DCU 分組） */
export interface CrossPeer { peer: string; out: number; in: number; meters: { id: string; dir: 'out' | 'in' }[] }
export function crossOf(dcuId: string): CrossPeer[] {
  const m = new Map<string, CrossPeer>()
  const get = (id: string) => { let x = m.get(id); if (!x) m.set(id, (x = { peer: id, out: 0, in: 0, meters: [] })); return x }
  for (const x of metersExpectedOf(dcuId)) if (!x.disabled) { const p = get(x.dcuId); p.out++; p.meters.push({ id: x.id, dir: 'out' }) }
  for (const x of metersOfDcu(dcuId)) if (x.expectedDcuId !== dcuId && !x.disabled) { const p = get(x.expectedDcuId); p.in++; p.meters.push({ id: x.id, dir: 'in' }) }
  return [...m.values()].sort((a, b) => b.out + b.in - (a.out + a.in))
}

/** 目前選取沿線的節點：全台 → 縣市 → 區處（縣市只有一個區處時自動帶入）→ DCU → 電表 */
export function pathOf(sel: Selection, autoOffice = true): TN[] {
  const path = [rootNode()]
  const step = (find: (k: TN[]) => TN | undefined) => {
    const kids = childrenOf(path[path.length - 1], sel)
    const c = find(kids); if (c) path.push(c); return !!c
  }
  if (!sel.city || !step((k) => k.find((c) => c.key === sel.city))) return path
  if (!step((k) => k.find((o) => o.key.endsWith('|' + sel.office)) ?? (k.length === 1 && (autoOffice || sel.dcuId) ? k[0] : undefined))) return path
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
const TURN = Math.PI * 2
const ringR = (n: number, kind: Kind) => Math.max(n === 1 ? 14 : 10, (n * GAP[kind]) / (2 * Math.PI))
const W_BUCKETS = [1.2, 2, 3, 4.5]
/** 單一區處的 DCU 預覽：扇形張角與相鄰節點弧長 */
const SINGLE_FAN = Math.PI * 1.05, SINGLE_FAN_GAP = 9
/** 多個下層時，每個下層自己的預覽扇形：張角與相鄰小點弧長 */
const MULTI_FAN = 1.8, MULTI_FAN_GAP = 4.5
/** 選到的 DCU 移出同層圈後，電表圈和同層圈之間的間隙 */
const RING_GAP = 14
/** 下層節點離父節點的最短距離 */
const BRANCH_STEM = 20
const branchAngle = (index: number, count: number, heading: number, turntableIndex: number | null) => {
  if (turntableIndex !== null) return ((index - turntableIndex) / count) * TURN
  if (count === 1) return heading + Math.PI * 0.14
  // 下游沿父節點的外側張開，朝上游留一個開口。
  const sweep = Math.min(TURN * 0.73, (count - 1) * Math.PI * 0.72)
  return heading + (index / (count - 1) - 0.5) * sweep
}

interface PN {
  n: TN; p: THREE.Vector3; r: number; ghost: boolean; path: boolean; focus: boolean; label: boolean; peer?: boolean
  /** 長出來的來源節點（收放動畫用）；end＝版面上的最終位置（p 在動畫中會被改動） */
  par?: string; end?: THREE.Vector3
  /** 掛在哪一圈上（圓心＝父節點最終位置）：同圈換選取時沿圓弧轉過去，像轉盤 */
  ring?: { c: THREE.Vector3; R: number }
  issues?: IssueCounts
  /** 標籤改從這一點往外放（預設是父節點）；焦點只有單一下層時用來把標籤移到連線側邊 */
  labelFrom?: THREE.Vector3
  /** 標籤再往外推的距離（越過自己底下的預覽扇形） */
  labelPad?: number
}
/** 跨台連線：actual＝電表實際連到的 DCU（紫實線）；owner＝白名單應屬的 DCU（紫虛線） */
interface PX { a: THREE.Vector3; b: THREE.Vector3; kind: 'actual' | 'owner' }
interface PL { a: THREE.Vector3; b: THREE.Vector3; color: string; w: number; ghost: boolean; path: boolean; alarm: boolean }
export interface ConePager {
  level: number; title: string; page: number; pages: number; total: number; parent: string
  /** 區處的 DCU 分頁時：各行政區全部幾台、這一頁幾台 */
  areas?: { name: string; count: number; here: number; pick: Partial<Selection> }[]
}
/** 電表轉盤：焦點是 DCU 或電表時，同一圈（同一頁）的電表依圈上順序排列；si＝目前焦點，-1＝停在 DCU 層尚未選電表 */
export interface ConeDial { items: TN[]; si: number; dcu: TN }
/** 尚未選電表時，指針停在圈的正中（跟 3D 電表圈正前方一致） */
export const dialMid = (n: number) => (n - 1) / 2
interface Layout {
  nodes: PN[]; links: PL[]; cross: PX[]; target: THREE.Vector3; dist: number
  topTarget: THREE.Vector3; topRadius: number; ringCenter: THREE.Vector3; ringRadius: number
  pagers: ConePager[]; path: TN[]; dial: ConeDial | null
}

type Pages = Record<number, { parent: string; page: number }>

function layoutCone(sel: Selection, opt: ConeOpt, pages: Pages, issueIndex: Map<string, IssueCounts> | null): Layout {
  const path = pathOf(sel, false)
  const k = path.length - 1
  // 問題圖以目前範圍為主；選到電表才保留 DCU 當圈心。
  const up = opt.issueOnly ? (path[k].kind === 'meter' ? 1 : 0) : opt.up
  const top = Math.max(0, k - up)
  const issuesOf = (t: TN) => matchingIssues(t.kind === 'meter'
    ? meterIssues(meterById.get(t.key), t.pick.dcuId)
    : issueIndex?.get(t.key) ?? EMPTY_ISSUES, opt)
  const shown = (t: TN, onPath: boolean) => onPath || (opt.issueOnly ? hasIssues(issuesOf(t)) : opt.tiers[t.health])
  const linkColor = (t: TN) => opt.issueOnly ? issueColor(issuesOf(t)) : RADIAL_COLORS[t.health]
  const nodes: PN[] = [], links: PL[] = [], pagers: ConePager[] = [], cross: PX[] = []
  const dcuPos = new Map<string, THREE.Vector3>()
  const pos: THREE.Vector3[] = [new THREE.Vector3(0, 0, 0)]
  const posRing: (PN['ring'] | undefined)[] = [undefined]
  const pathRadii = [NR.root]
  const footprint: THREE.Vector3[] = []
  let dial: ConeDial | null = null
  const lineW = (m: number, max: number, kind: Kind) => {
    if (kind === 'meter') return W_BUCKETS[0]
    const w = 0.8 + 2.6 * Math.sqrt(m / Math.max(max, 1))
    return W_BUCKETS.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a))
  }
  let mainR = 0

  for (let i = 0; i <= k; i++) {
    const parent = path[i], pp = pos[i]
    if (i >= top) nodes.push({ n: parent, p: pp, r: i === k ? Math.max(pathRadii[i], NR[parent.kind]) * (i > 0 && parent.kind !== 'meter' ? 1.23 : 1) : pathRadii[i], ghost: false, path: true, focus: i === k, label: true, par: path[i - 1]?.key, ring: posRing[i] })
    if (i >= top && parent.kind === 'dcu') dcuPos.set(parent.key, pp)
    const next = path[i + 1]
    const onlyPath = opt.issueOnly && next && next.kind !== 'meter'
    const all = childrenOf(parent, sel).filter((c) => onlyPath ? c.key === next.key : shown(c, c.key === next?.key))
    if (!all.length) break
    // 分頁：手動翻過就用手動頁，否則翻到選中的那頁
    const pagesN = Math.ceil(all.length / PAGE)
    let page = 0
    const man = pages[i]
    if (man && man.parent === parent.key) page = Math.min(man.page, pagesN - 1)
    else if (next) page = Math.floor(all.findIndex((c) => c.key === next.key) / PAGE)
    let kids = all.slice(page * PAGE, page * PAGE + PAGE)
    if (next && !kids.some((c) => c.key === next.key)) kids = [next, ...kids.slice(0, PAGE - 1)]
    if (pagesN > 1) {
      let areas: ConePager['areas']
      if (kids[0].kind === 'dcu') {
        const m = new Map<string, NonNullable<ConePager['areas']>[number]>()
        all.forEach((c, j) => {
          const name = c.pick.district; if (!name) return
          let a = m.get(name); if (!a) m.set(name, (a = { name, count: 0, here: 0, pick: { ...c.pick, dcuId: null, meterId: null } }))
          a.count++
          if (kids.some((x) => x.key === c.key)) a.here++
          void j
        })
        areas = [...m.values()].sort((a, b) => b.here - a.here || b.count - a.count)
      }
      pagers.push({ level: i, title: `${parent.label} 的${KIND_LABEL[kids[0].kind]}`, page, pages: pagesN, total: all.length, parent: parent.key, areas })
    }

    const kind = kids[0].kind
    // 縣市、區處、DCU 這幾層至少離父節點 BRANCH_STEM，連線和下層預覽才不會壓到父節點的圓環。
    // 每一層都套用，鑽進下一層時已選的節點不會跳位。
    const R = Math.max(kind === 'meter' ? (opt.issueOnly ? 18 : 0) : BRANCH_STEM, ringR(kids.length, kind))
    const si = next ? Math.max(0, kids.findIndex((c) => c.key === next.key)) : (kids.length - 1) / 2
    const upstream = pos[i - 1]
    // 選到的 DCU 沿放射方向移出同層 DCU 圈，讓它的電表圈和區處的 DCU 圈分開、不重疊。
    // 直接改 pp（節點與連線共用同一個座標），並把它從原本那一圈取下，換選取時不沿圓弧轉。
    if (kind === 'meter' && upstream && posRing[i]) {
      const out = new THREE.Vector3(pp.x - upstream.x, 0, pp.z - upstream.z)
      if (out.lengthSq() > 1e-6) {
        pp.addScaledVector(out.normalize(), R + RING_GAP)
        posRing[i] = undefined
        const self = nodes.find((n) => n.path && n.n.key === parent.key)
        if (self) self.ring = undefined
      }
    }
    const heading = upstream ? Math.atan2(pp.x - upstream.x, pp.z - upstream.z) : 0
    // 全台與電表是完整一圈；只有電表會隨選取轉到正前方。
    const turntableIndex = kind === 'meter' ? si : i === 0 ? (kids.length - 1) / 2 : null
    const maxM = Math.max(...kids.map((c) => c.meters))
    const nodeRadius = (c: TN) => kind === 'meter' ? NR.meter : NR[kind] * (0.7 + 0.65 * Math.sqrt(c.meters / Math.max(maxM, 1)))
    const isMain = i === k
    if (isMain) mainR = R
    const ringPos = kids.map((_, j) => {
      const a = branchAngle(j, kids.length, heading, turntableIndex)
      return new THREE.Vector3(pp.x + Math.sin(a) * R, pp.y - LEVEL_H, pp.z + Math.cos(a) * R)
    })
    if (isMain) footprint.push(...ringPos)
    const ring = R > 1 ? { c: pp.clone(), R } : undefined
    if (next) { pos.push(ringPos[si]); posRing.push(ring); pathRadii.push(nodeRadius(next)) }
    // DCU 層也顯示轉盤（尚未選電表，si＝-1）；選到電表後指針對準焦點。
    if (kind === 'meter' && (next || i === k)) {
      const items = opt.issueOnly ? kids.map((node): TN => {
        const issues = issuesOf(node)
        return { ...node, sub: issueLabels(issues, 'meter').join('・'), health: issues.offlineMeters ? 'off' : 'warn', cross: undefined }
      }) : kids
      dial = { items, si: next ? si : -1, dcu: parent }
    }
    if (i < top) continue

    kids.forEach((c, j) => {
      const onPath = c.key === next?.key
      if (!onPath) nodes.push({ n: c, p: ringPos[j], r: nodeRadius(c), ghost: false, path: false, focus: false, label: true, par: parent.key, ring })
      links.push({ a: pp, b: ringPos[j], color: linkColor(c), w: lineW(c.meters, maxM, c.kind), ghost: false, path: onPath,
        alarm: opt.issueOnly ? c.kind === 'meter' && issuesOf(c).offlineMeters > 0 : c.health === 'off' || c.health === 'alert' })
      if (c.kind === 'dcu') dcuPos.set(c.key, ringPos[j])
    })

    // 電表圈：把跨台連線拉到對方 DCU（對方不在畫面上就在本台兩側補一個節點）
    if (kind === 'meter') {
      let side = 0
      kids.forEach((c, j) => {
        if (!c.cross || (opt.issueOnly && (!opt.issues.inbound || c.cross.dir !== 'in'))) return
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

    // 單一區處仍是一個節點，DCU 預覽在區處外側對稱展開成扇形（約半圈），
    // 不繞回焦點那一側，線和圓點才不會壓到焦點的圓環。
    const singleBranch = kids.length === 1
    if (isMain && (!opt.issueOnly || singleBranch) && opt.down >= 2 && kind !== 'meter') {
      const spacing = kids.length > 1 ? (2 * Math.PI * R) / kids.length : 30
      kids.forEach((c, j) => {
        const g = childrenOf(c, sel).filter((x) => shown(x, false)).slice(0, c.kind === 'dcu' ? 6 : GHOST_MAX)
        if (!g.length) return
        const gr = singleBranch ? Math.min(28, Math.max(10, ((g.length - 1) * SINGLE_FAN_GAP) / SINGLE_FAN))
          : Math.min(Math.max(5, ((g.length - 1) * MULTI_FAN_GAP) / MULTI_FAN), spacing * 0.42)
        const gm = Math.max(...g.map((x) => x.meters))
        const cp = ringPos[j]
        const a0 = Math.atan2(cp.x - pp.x, cp.z - pp.z)
        // 標籤不壓線：
        // 焦點只有單一下層時，焦點標籤原本朝外放，會壓在往下層的連線上，改放到連線側邊。
        // 下層節點的標籤原本朝外放，會落進自己的預覽扇形，改放到扇形邊緣和來線之間的空隙。
        const turn = Math.atan2(Math.sin(a0 - heading), Math.cos(a0 - heading))
        const away = turn >= 0 ? 1 : -1
        const dirFrom = (at: THREE.Vector3, a: number) => new THREE.Vector3(at.x - Math.sin(a), at.y, at.z - Math.cos(a))
        if (singleBranch) {
          const focusNode = nodes.find((n) => n.focus)
          if (focusNode) focusNode.labelFrom = dirFrom(pp, a0 - away * Math.PI / 2)
        }
        const kidNode = nodes.find((n) => !n.ghost && n.n.key === c.key)
        const fanHalf = (singleBranch ? SINGLE_FAN : MULTI_FAN) / 2
        // 多個下層：跟其他層一樣沿圓圈往外放，推到預覽扇形外面；單一下層：和焦點標籤分在連線兩側。
        if (i > 0 && kidNode && g.length > 1) {
          if (singleBranch) kidNode.labelFrom = dirFrom(cp, a0 + away * (fanHalf + Math.PI) / 2)
          else kidNode.labelPad = gr
        }
        g.forEach((x, q) => {
          const a = singleBranch ? a0 + (g.length === 1 ? 0 : (q / (g.length - 1) - 0.5) * SINGLE_FAN)
            : a0 + (g.length === 1 ? 0 : (q / (g.length - 1) - 0.5) * MULTI_FAN)
          const p = new THREE.Vector3(cp.x + Math.sin(a) * gr, cp.y - LEVEL_H * 0.8, cp.z + Math.cos(a) * gr)
          nodes.push({ n: x, p, r: NR[x.kind] * (singleBranch ? 0.96 : 0.85), ghost: true,
            path: false, focus: false, label: singleBranch, par: c.key })
          footprint.push(p)
          links.push({ a: cp, b: p, color: linkColor(x), w: lineW(x.meters, gm, x.kind), ghost: true, path: false, alarm: false })
        })
      })
    }
  }

  const fp = pos[k]
  const hasKids = footprint.length > 0
  const meterFocus = !!dial && dial.si >= 0
  const ringCenter = meterFocus ? pos[k - 1].clone() : fp.clone()
  // 俯視時中心點（全台、縣市…DCU；電表層是所屬 DCU）固定在畫面正中間，各層同一個位置
  const topTarget = ringCenter.clone()
  const target = hasKids ? topTarget.clone().add(new THREE.Vector3(0, -LEVEL_H * (opt.down >= 2 ? 0.85 : 0.55), 0)) : fp.clone()
  // 電表焦點：鏡頭拉近，兩側鄰居電表也在畫面裡
  const dist = hasKids ? Math.min(380, Math.max(120, mainR * 2.7 + 80)) : meterFocus ? 86 : 100
  const ringRadius = meterFocus ? posRing[k]?.R ?? 0 : mainR
  const extent = k > 0 && hasKids
    ? Math.max(...footprint.map((p) => Math.hypot(p.x - topTarget.x, p.z - topTarget.z)))
    : ringRadius
  const topRadius = extent + (hasKids && opt.down >= 2 && !opt.issueOnly ? 14 : 10)
  for (const n of nodes) {
    n.end = n.p.clone()
    if (opt.issueOnly) n.issues = n.peer ? EMPTY_ISSUES : issuesOf(n.n)
    if (isRed(n)) n.r *= RED_SCALE
  }
  return { nodes, links, cross, target, dist, topTarget, topRadius, ringCenter, ringRadius, pagers, path, dial }
}

/* =====================================================================
 * 繪製
 * ===================================================================== */
const texCache = new Map<string, THREE.Texture>()
export function discTex(fill: string, stroke: string, mark: '' | 'alarm' | 'out' | 'in' | 'none') {
  const key = fill + stroke + mark
  let t = texCache.get(key)
  if (t) return t
  // 512 像素：節點被拉近放大時邊緣仍清楚（原本 128 會糊）
  const s = 512, c = document.createElement('canvas'); c.width = c.height = s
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
const STROKE = '#98a9a0'
const mixBg = (c: string, k: number) => '#' + new THREE.Color(c).lerp(new THREE.Color(BG), k).getHexString()

interface Built {
  group: THREE.Group; anim: ((t: number) => void)[]; pickables: PN[]; mats: LineMaterial[]
  contextPoints: Set<THREE.Vector3>
  labels: { key: string; dim: number; object: CSS2DObject; radius: number; context: boolean; origin?: THREE.Vector3 }[]
  styleView: (view: ConeView) => void
  /** AI Agent 圖表點選：只留這幾個點，其他透明化 */
  light: (focus: AiFocus | null) => void
  /** 收放動畫：回傳 false 表示播完 */
  step: (now: number) => boolean
}

const ENTER_MS = 650, EXIT_MS = 420
const easeOut = (k: number) => 1 - Math.pow(1 - k, 3)

/** 紅點（斷線、連線率 < 90%）用大小和實心凸顯；其他節點維持白底外圈。 */
const RED_SCALE = 1.4
function isRed(p: PN) {
  if (p.peer) return false
  if (p.issues) return p.n.kind === 'meter' ? p.issues.offlineMeters > 0 : p.issues.offlineDcus + p.issues.offlineMeters > 0
  return p.n.health === 'off' || p.n.health === 'alert'
}

function nodeTexOf(p: PN) {
  const n = p.n
  const red = isRed(p)
  const markOf = p.issues
    ? p.issues.offlineMeters && n.kind === 'meter' ? 'alarm' : p.issues.inbound && n.kind === 'meter' ? 'in' : ''
    : n.health === 'none' ? 'none' : n.cross ? n.cross.dir : n.health === 'off' || n.health === 'alert' ? 'alarm' : ''
  // 實心紅點本身就是警示，不再疊中間的小紅點；跨台箭頭保留。
  const mark = red && markOf === 'alarm' ? '' : markOf
  let stroke = p.issues ? issueColor(p.issues) : RADIAL_COLORS[n.health]
  let fill = red ? stroke : '#ffffff'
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

function focusedBranch(L: Layout) {
  const anchor = L.dial?.dcu.key ?? L.path[L.path.length - 1].key
  return new Set([anchor, ...L.nodes.filter((p) => p.par === anchor).map((p) => p.n.key)])
}

/**
 * prev＝上一個場景各節點目前的位置：留下的節點從原位滑到新位置，
 * 新長出的節點從來源節點（par）的位置一路展開、由小變大。
 */
function buildContent(L: Layout, res: THREE.Vector2, prev: Map<string, THREE.Vector3> | null): Built {
  const group = new THREE.Group()
  const anim: Built['anim'] = []
  const mats: LineMaterial[] = []
  const labels: Built['labels'] = []
  const contextMats: { material: THREE.Material; opacity: number }[] = []
  const branch = focusedBranch(L)
  const contextPoints = new Set(L.nodes.filter((p) => !branch.has(p.n.key) && (!p.par || !branch.has(p.par))).map((p) => p.p))
  const addContext = (material: THREE.Material) => contextMats.push({ material, opacity: material.opacity })
  const lineMat = (p: ConstructorParameters<typeof LineMaterial>[0]) => {
    const m = new LineMaterial(p); m.fog = true; m.resolution.copy(res); mats.push(m); return m
  }
  const guideMat = new THREE.LineBasicMaterial({ color: '#adbeb4', transparent: true, opacity: 0.18, depthWrite: false })
  if (L.ringRadius > 0) {
    for (const fraction of [0.38, 0.69, 1]) {
      const guide = new THREE.LineLoop(circleGeo(1), guideMat)
      guide.position.copy(L.ringCenter)
      guide.position.y -= LEVEL_H + 0.5
      guide.scale.setScalar(L.ringRadius * fraction)
      group.add(guide)
    }
  }
  let curView: ConeView = 'explore'
  const styleView = (view: ConeView) => {
    curView = view
    guideMat.opacity = view === 'top' ? 0.5 : 0.18
    for (const { material, opacity } of contextMats) material.opacity = opacity * (view === 'top' ? 0.22 : 1)
    paintLit()
  }
  // 同一個 key 可能同時有本體和淡化的副本；標籤方向要以本體為準，所以本體優先、不被副本蓋掉
  const byKey = new Map<string, PN>()
  for (const p of L.nodes) { const had = byKey.get(p.n.key); if (!had || (had.ghost && !p.ghost)) byKey.set(p.n.key, p) }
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
  const groups = new Map<string, { links: PL[]; w: number; ghost: boolean; context: boolean; col: number[] }>()
  const pathLinks: [PL[], PL[]] = [[], []]
  const tmp = new THREE.Color(), bgC = new THREE.Color(BG)
  const dots: { s: THREE.Sprite; l: PL }[] = []
  for (const l of L.links) {
    const context = contextPoints.has(l.a)
    const key = l.w + '|' + l.ghost + '|' + context
    let g = groups.get(key); if (!g) groups.set(key, (g = { links: [], w: l.w, ghost: l.ghost, context, col: [] }))
    g.links.push(l)
    tmp.set(l.color); if (l.ghost) tmp.lerp(bgC, 0.35)
    g.col.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b)
    if (l.path) pathLinks[context ? 1 : 0].push(l)
    if (l.alarm) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: discTex(ALARM_RED, '#ffffff', ''), alphaTest: 0.02, fog: true, transparent: true, depthWrite: false }))
      if (context) addContext(s.material)
      s.scale.setScalar(0.95); s.renderOrder = 2; group.add(s); dots.push({ s, l })
    }
  }
  const lineSets: { links: PL[]; col: number[]; geo: LineSegmentsGeometry }[] = []
  const crossMats: LineMaterial[] = []
  const segsOf = (ls: { a: THREE.Vector3; b: THREE.Vector3 }[]) => () => { const o: number[] = []; for (const l of ls) o.push(l.a.x, l.a.y, l.a.z, l.b.x, l.b.y, l.b.z); return o }
  const updaters: ((final: boolean) => void)[] = []
  for (const g of groups.values()) {
    const m = lineMat({ vertexColors: true, linewidth: g.w, transparent: true, opacity: g.ghost ? 0.52 : 0.62, depthWrite: false })
    if (g.context) addContext(m)
    const { ls, update } = liveLines(segsOf(g.links), m, false)
    ls.geometry.setColors(g.col)
    lineSets.push({ links: g.links, col: g.col, geo: ls.geometry })
    group.add(ls); updaters.push(update)
  }
  pathLinks.forEach((links, index) => {
    if (!links.length) return
    const m = lineMat({ color: PATH_BLUE, linewidth: 2.2, dashed: true, dashSize: 1.6, gapSize: 1.3, transparent: true, depthWrite: false })
    if (index === 1) addContext(m)
    const { ls, update } = liveLines(segsOf(links), m, true)
    ls.renderOrder = 1; group.add(ls); updaters.push(update)
    anim.push((t) => { m.dashOffset = -t * 5 })
  })
  // 跨台連線：實際連入＝紫實線，白名單應屬＝紫虛線
  for (const kind of ['actual', 'owner'] as const) {
    const xs = L.cross.filter((x) => x.kind === kind)
    if (!xs.length) continue
    const m = lineMat(kind === 'actual' ? { color: CROSS, linewidth: 2 } : { color: CROSS, linewidth: 1.6, dashed: true, dashSize: 1.1, gapSize: 0.9 })
    m.transparent = true; crossMats.push(m)
    const { ls, update } = liveLines(segsOf(xs), m, kind === 'owner')
    ls.renderOrder = 1; group.add(ls); updaters.push(update)
  }

  // 節點
  const follow: { p: PN; s: THREE.Sprite; extras: THREE.Object3D[]; label?: CSS2DObject; born: boolean; from: THREE.Vector3; arc?: { a0: number; da: number } }[] = []
  for (const { p, from, born, arc } of anims) {
    const n = p.n
    const context = contextPoints.has(p.p)
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: nodeTexOf(p), alphaTest: 0.02, fog: true, transparent: true, depthWrite: false }))
    s.renderOrder = !context || p.path ? 3 : 0
    if (context) addContext(s.material)
    s.scale.setScalar((p.r * 2) / 0.84)
    group.add(s)
    const extras: THREE.Object3D[] = []
    // 跨台的對方 DCU：紫色水平環；路徑上的節點：藍色水平環（參考稿的綠色橢圓環）
    if (p.peer) extras.push(horizRing(p.r * 1.75, lineMat({ color: CROSS, linewidth: 1.8 })))
    if (p.path) {
      const m = lineMat({ color: p.focus ? PATH_BLUE : '#60a5fa', linewidth: p.focus ? 2.2 : 1.4, transparent: context, depthWrite: !context })
      if (context) addContext(m)
      extras.push(horizRing(p.r * 1.65, m))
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
      const sub = p.issues ? (p.peer ? ['白名單 DCU'] : issueLabels(p.issues, n.kind)) : [n.sub]
      const name = document.createElement('b')
      name.textContent = n.label
      el.appendChild(name)
      for (const text of sub) {
        const detail = document.createElement('i')
        detail.style.color = p.issues ? (text.startsWith('它台連入') ? CROSS : p.peer ? '#5b6068' : STATUS_TEXT.off) : n.cross ? CROSS : STATUS_TEXT[n.health]
        detail.textContent = text
        if (detail.style.color === 'rgb(222, 26, 26)' || text.includes('斷線')) detail.className = 'oc-bad'
        el.appendChild(detail)
      }
      label = new CSS2DObject(el)
      label.center.set(0.5, 0)
      label.renderOrder = p.focus ? 2 : p.path ? 1 : 0
      const origin = p.labelFrom ?? (p.par ? byKey.get(p.par)?.p ?? p.ring?.c : undefined)
      group.add(label); labels.push({ dim: 1, key: n.key, object: label, radius: p.r + (p.labelPad ?? 0), context, origin })
    }
    follow.push({ p, s, extras, label, born, from, arc })
  }

  // 焦點以外的點、標籤與連線淡化；目前所在的路徑保留
  let lit: Set<string> | null = null
  const dimOf = (p: PN | undefined) => !lit || !p || (p.path && !p.ghost) || lit.has(p.n.key) || (p.par && lit.has(p.par)) ? 1 : AI_DIM
  const byPoint = new Map(L.nodes.map((p) => [p.p, p]))
  const base = (context: boolean) => context && curView === 'top' ? 0.22 : 1
  let painted = false
  const paintLit = () => {
    if (!lit && !painted) return
    painted = !!lit
    for (const f of follow) f.s.material.opacity = lit?.has(f.p.n.key) ? 1 : base(contextPoints.has(f.p.p)) * dimOf(f.p)
    for (const d of dots) d.s.material.opacity = base(contextPoints.has(d.l.a)) * dimOf(byPoint.get(d.l.b))
    for (const x of labels) { const p = byKey.get(x.key); x.dim = dimOf(p) }
    for (const m of crossMats) m.opacity = lit ? AI_DIM : 1
    for (const g of lineSets) {
      const col = g.col.slice()
      g.links.forEach((l, i) => {
        const k = 1 - dimOf(byPoint.get(l.b))
        if (!k) return
        for (const o of [i * 6, i * 6 + 3]) { tmp.setRGB(col[o], col[o + 1], col[o + 2]).lerp(bgC, k); col[o] = tmp.r; col[o + 1] = tmp.g; col[o + 2] = tmp.b }
      })
      g.geo.setColors(col)
    }
  }
  const light = (focus: AiFocus | null) => { lit = aiLit(focus, L.nodes.map((p) => ({ key: p.n.key, label: p.n.label }))); paintLit() }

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
        f.label.position.copy(f.p.p)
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
  return { group, anim, pickables: L.nodes, mats, contextPoints, labels, styleView, light, step }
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
const UP = new THREE.Vector3(0, 1, 0)
const ROOT_ZOOM: [number, number] = [15, 900]
const VIEW_DIR: Record<ConeView, THREE.Vector3> = {
  explore: new THREE.Vector3(0, 0.4, 1).normalize(),
  top: new THREE.Vector3(0, 1, 0.001).normalize(),
}
const VIEWS = [
  { id: 'explore', name: '探索', icon: Orbit },
  { id: 'top', name: '俯視', icon: CircleDot },
] as const
const recenter = (engine: Engine, viewport: HTMLDivElement, layout: Layout, view: ConeView, yaw = 0) => {
  const scoped = layout.path.length > 1
  const width = scoped ? viewport.clientWidth || engine.resolution.x : engine.resolution.x
  const height = scoped ? viewport.clientHeight || engine.resolution.y : engine.resolution.y
  const aspect = Math.min(1, width / height)
  const topDistance = Math.max(96, layout.topRadius / (Math.tan(Math.PI / 12) * aspect * 0.74) - LEVEL_H)
  const topTarget = layout.topTarget.clone()
  const meterFocus = !!layout.dial && layout.dial.si >= 0
  const target = view === 'top' ? topTarget : layout.target
  const direction = VIEW_DIR[view].clone().applyAxisAngle(UP, yaw)
  let distance = view === 'top' ? topDistance * (meterFocus ? 1.17 : 1) : layout.dist
  if (scoped) {
    const branch = focusedBranch(layout)
    const visibleBranch = layout.nodes.filter((p) => branch.has(p.n.key) || (p.par && branch.has(p.par)))
    distance = fitChartWidth(viewport, target, direction, distance, visibleBranch)
  }
  // 縮放範圍比照立體鑽取；全台層維持原本的範圍
  engine.flyTo(target, distance, direction, scoped ? [Math.max(20, distance * 0.55), Math.min(1400, distance * 1.65)] : ROOT_ZOOM)
}

export function OpsCone3D({ sel, opt, onChange, onPick, onHover, hoverCity, dim, onDim, workspace }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const eng = useRef<Engine | null>(null)
  const [pages, setPages] = useState<Pages>({})
  const view: ConeView = dim === '3d' ? 'explore' : 'top'
  const setView = (next: ConeView) => onDim(next === 'explore' ? '3d' : '2d')
  // 展示導覽：網址帶 ?tour=電表號 時，俯視 → 探索，每一層轉一圈再往那具電表推進一層
  const pickRef = useRef(onPick); pickRef.current = onPick
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('tour')
    if (!id) return
    const m = meterById.get(id), d = m ? dcuById.get(m.dcuId) : undefined
    if (!m || !d) return
    let alive = true
    const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
    const none = { city: null, office: null, district: null, dcuId: null, meterId: null }
    const steps: Partial<Selection>[] = [
      { ...none, city: d.city },
      { ...none, city: d.city, office: d.officeCode },
      { ...none, city: d.city, office: d.officeCode, dcuId: d.id },
    ]
    const onPick = (p: Partial<Selection>) => pickRef.current(p)
    ;(async () => {
      onPick(none); setView('top'); await wait(3000)
      if (!alive) return
      setView('explore'); await wait(2200)
      if (!alive) return
      await eng.current?.spinTurn(7000)
      for (const st of steps) {
        if (!alive) return
        onPick(st); await wait(2600)
        await eng.current?.spinTurn(7000)
      }
      if (!alive) return
      onPick({ ...steps[steps.length - 1], meterId: m.id }); await wait(2600)
      if (!alive) return
      await eng.current?.spinTurn(7000); await wait(2500)
      ;(window as unknown as { __tourDone?: boolean }).__tourDone = true
    })()
    return () => { alive = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const where = useMemo(() => whereOf(sel), [sel.city, sel.office, sel.district, sel.dcuId, sel.meterId]) // eslint-disable-line react-hooks/exhaustive-deps

  // 兩個視角共用節點位置和場景，切換視角只更新相機及背景層的對比。
  const issueIndex = useMemo(() => opt.issueOnly ? indexIssues(sel.district ? sel.city : null, sel.district) : null,
    [opt.issueOnly, sel.district ? sel.city : null, sel.district])
  const L = useMemo(() => layoutCone(sel, opt, pages, issueIndex), [sel, opt, pages, issueIndex])

  const lastPathKey = useRef('')
  useEffect(() => {
    const e = createEngine(wrapRef.current!)
    eng.current = e
    lastPathKey.current = '' // StrictMode 會重建引擎：重建後要重新對準
    return () => { e.destroy(); eng.current = null }
  }, [])

  // 互動回呼：點選展開；點目前節點＝回上一層
  const up = coneUp(sel, L.path)
  useEscUp(up && (() => onPick(up)))
  const cb = useRef({ onPick, onHover, setView, up }); cb.current = { onPick, onHover, setView, up }
  useEffect(() => {
    if (!eng.current) return
    eng.current.handlers = {
      pick: (p) => {
        const { up, onPick } = cb.current
        if (!p.focus) onPick(p.n.pick)
        else if (up) onPick(up)
      },
      hover: (h) => cb.current.onHover(h),
      changeView: (next) => { cb.current.onHover(null); cb.current.setView(next) },
    }
  }, [])

  // 選取或視角改變 → 鏡頭轉到該視角對準焦點；只翻頁或改篩選時不動鏡頭
  const lastView = useRef<ConeView | null>(null)
  useEffect(() => { eng.current?.setContent(L) }, [L])
  useEffect(() => {
    const e = eng.current; if (!e) return
    const pk = L.path.map((x) => x.key).join('/') + (opt.issueOnly ? `:${opt.issues.offline}/${opt.issues.inbound}` : '')
    const samePath = pk === lastPathKey.current
    const moved = !samePath || view !== lastView.current
    lastPathKey.current = pk; lastView.current = view
    // 只切換視角時保留目前轉到的方位
    if (moved && wrapRef.current) recenter(e, wrapRef.current, L, view, samePath ? e.yaw() : 0)
  }, [L, view, opt.issueOnly, opt.issues])
  // 直帶換邊後可用寬度改變，重新對準
  const latest = useRef({ L, view }); latest.current = { L, view }
  useEffect(() => {
    const ws = wrapRef.current?.closest('.cone-workspace')
    if (!ws) return
    const mo = new MutationObserver(() => {
      const e = eng.current
      if (e && wrapRef.current) recenter(e, wrapRef.current, latest.current.L, latest.current.view, e.yaw())
    })
    mo.observe(ws, { attributes: true, attributeFilter: ['data-map-docked'] })
    return () => mo.disconnect()
  }, [])

  useEffect(() => { eng.current?.setView(view) }, [view])
  const aiFocus = useAiFocus((s) => s.focus)
  useEffect(() => { eng.current?.setAi(aiFocus) }, [aiFocus])
  const pathDcu = L.path.find((x) => x.kind === 'dcu')?.key ?? null

  // 電表焦點保留平移與縮放，轉盤與方向鍵切換同一圈的電表。
  const dial = L.dial
  const focus = L.nodes.find((p) => p.focus)
  const currentIssues = focus?.issues ?? EMPTY_ISSUES
  const meterFocus = !!dial && dial.si >= 0
  useEffect(() => { eng.current?.setMeterFocus(meterFocus) }, [meterFocus])
  const spin = (d: number) => {
    if (!dial) return
    const n = dial.items.length
    // DCU 層：從指針所在的正中往左右各取最近一顆
    const j = dial.si >= 0 ? dial.si + d : d > 0 ? Math.ceil(dialMid(n)) : Math.floor(dialMid(n))
    onPick(dial.items[((j % n) + n) % n].pick)
  }
  useEffect(() => {
    const p = hoverCity ? L.nodes.find((x) => x.n.kind === 'city' && x.n.key === hoverCity && !x.ghost) : undefined
    eng.current?.setHighlight(p ? p.p : null, p ? p.r : 0)
  }, [hoverCity, L])

  const pagers = L.pagers.length > 0 && (
    <div className="cone-pagers flex flex-col items-end gap-1.5">
      {L.pagers.map((pg) => (
        <div key={pg.level} className="cone-plain flex items-center gap-2.5 h-12 px-3">
          <span className="truncate max-w-[220px]" style={{ color: CC.sub }}>{pg.title}</span>
          <button aria-label={`${pg.title}上一頁`} disabled={pg.page <= 0} className="disabled:opacity-30" onClick={() => setPages((s) => ({ ...s, [pg.level]: { parent: pg.parent, page: pg.page - 1 } }))}><ChevronLeft size={20} /></button>
          <span className="cc-num"><b>{pg.page + 1}</b>/{pg.pages}</span>
          <button aria-label={`${pg.title}下一頁`} disabled={pg.page >= pg.pages - 1} className="disabled:opacity-30" onClick={() => setPages((s) => ({ ...s, [pg.level]: { parent: pg.parent, page: pg.page + 1 } }))}><ChevronRight size={20} /></button>
          <span className="cc-num" style={{ color: CC.sub }}>共 {pg.total}</span>
        </div>
      ))}
      {L.pagers.filter((pg) => pg.areas?.length).map((pg) => (
        <div key={`areas-${pg.level}`} className="cone-plain cone-areas" aria-label="行政區分布">
          <div className="cone-areas-head">{pg.areas!.length} 個行政區<span>本頁／全部・點選只看該區</span></div>
          <ul>
            {pg.areas!.map((a) => {
              return (
                <li key={a.name}>
                  <button type="button" data-here={a.here > 0 || undefined} onClick={() => onPick(a.pick)} title={`只看 ${a.name}`}>
                    {a.name}<span className="cc-num">{a.here}／{a.count} 台</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
  return (
    <OpsWorkspace {...workspace} label="立體樹" onPick={onPick} help={<ConeHelp />} legend={<ConeLegend />}
      filters={<ConeFilters opt={opt} onChange={onChange} meterScope={!!pathDcu} />}
      crumbs={L.path.map((node) => ({ ...node, label: node.kind === 'meter' ? node.key : node.label }))}
      camera={<SlidingMenu label="相機視角" className="cone-view-switch">
        {VIEWS.map(({ id, name, icon: Icon }) => (
          <button key={id} type="button" data-menu-item="" aria-pressed={view === id} onClick={() => { onHover(null); setView(id) }}><Icon size={14} />{name}</button>
        ))}
      </SlidingMenu>}
      resetCamera={<button type="button" onClick={() => eng.current && wrapRef.current && recenter(eng.current, wrapRef.current, L, view)} title="回到預設視角"
        aria-label="回到預設視角" className="cone-tool"><Crosshair size={15} /></button>}>
      <style>{LABEL_CSS}</style>
      <div ref={wrapRef} className="ops-chart-viewport absolute inset-0" />

      {/* 旁欄：跟立體鑽取一樣，縣市以下一律固定在右側 */}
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
          {pagers}
          {pathDcu && !opt.issueOnly && <CrossCard dcuId={pathDcu} onPick={onPick} className="cone-plain w-[380px] max-w-full" />}
        </OpsSideInfo>
      )}

      {opt.issueOnly && (
        <div className={`cone-issue-caption${sel.district ? ' cone-issue-caption-district' : ''}`}>
          <h2>問題分布</h2>
          <div className="cone-issue-stats" aria-live="polite">
            {opt.issues.offline && focus?.n.kind !== 'meter' && <span><b>{currentIssues.offlineDcus.toLocaleString()}</b> DCU 斷線</span>}
            {opt.issues.offline && <span><b>{currentIssues.offlineMeters.toLocaleString()}</b> 電表斷線</span>}
            {opt.issues.inbound && <span className="cone-inbound"><b>{currentIssues.inbound.toLocaleString()}</b> 它台連入</span>}
          </div>
          {!hasIssues(currentIssues) && <p>{opt.issues.offline || opt.issues.inbound ? '此範圍無符合條件的節點' : '請選擇問題類型'}</p>}
        </div>
      )}
      {meterFocus && <MeterDial dial={dial} onSpin={spin} onPick={onPick} />}
      {/* 窄畫面有轉盤時，工具列位置靠這個標記判斷（見 commandTree.css） */}
      {meterFocus && <span hidden className="cone-filters-dial" />}
    </OpsWorkspace>
  )
}

/** 上一層：先取消行政區，再依序收合電表、DCU、區處、縣市；已在全台時沒有上一層 */
function coneUp(sel: Selection, path: TN[]): Partial<Selection> | null {
  if (path.length < 2) return null
  const kind = path[path.length - 1].kind
  if (sel.district && (kind === 'office' || kind === 'city')) return { district: null, dcuId: null, meterId: null }
  return collapse(kind)
}

/** 收合某一層 */
function collapse(kind: Kind): Partial<Selection> {
  if (kind === 'city') return { city: null, office: null, district: null, dcuId: null, meterId: null }
  if (kind === 'office') return { office: null, district: null, dcuId: null, meterId: null }
  if (kind === 'dcu') return { dcuId: null, meterId: null }
  return { meterId: null }
}

/** 選到 DCU 時：列出與它有跨台連線（歸屬錯誤）的 DCU，點了跳過去 */
/** 旁欄大標：縣市、區處・行政區、DCU・電表（立體樹 1.0 與立體鑽取共用） */
export function whereOf(sel: Selection) {
  if (!sel.city) return null
  const dcu = sel.dcuId ? dcuById.get(sel.dcuId) : undefined
  const officeCode = sel.office ?? dcu?.officeCode
  // 大字＝區處・行政區（在哪個 part）；上面小字＝縣市；下面小字＝DCU・電表
  const office = officeCode ? officeLabel(officeCode).replace(/\(.*\)/, '') : null
  const big = [office, sel.district].filter(Boolean) as string[]
  const dev = [sel.dcuId, sel.meterId].filter(Boolean).join('・')
  // 選到 DCU／電表時：位置不變，大小對調——區處・行政區改小字，下面 DCU・電表改大字
  if (dev) return { trail: [sel.city], pre: big.join('・'), title: dev }
  return { trail: big.length ? [sel.city] : [], pre: '', title: big.length ? big.join('・') : sel.city }
}

export function CrossCard({ dcuId, onPick, className = 'cone-plain absolute left-3 bottom-3 w-[360px]' }: { dcuId: string; onPick: (p: Partial<Selection>) => void; className?: string }) {
  const peers = useMemo(() => crossOf(dcuId), [dcuId])
  const out = peers.reduce((a, p) => a + p.out, 0), inn = peers.reduce((a, p) => a + p.in, 0)
  return (
    <div className={className} style={{ color: CC.text }}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 min-h-9 border-b" style={{ borderColor: CC.line }}>
        <span className="ops-sec-title inline-flex items-center gap-2 whitespace-nowrap">
          <i className="w-1 h-3.5 rounded-sm" style={{ background: CROSS }} />跨台連線・{dcuId}
        </span>
        <span className="ml-auto flex flex-wrap gap-x-2 ops-type-detail" style={{ color: CC.sub }}>
          <span className="whitespace-nowrap"><b style={{ color: CROSS }}>↗</b> 連入它台 <b className="cc-num">{out}</b></span>
          <span className="whitespace-nowrap"><b style={{ color: CROSS }}>↙</b> 它台連入 <b className="cc-num">{inn}</b></span>
        </span>
      </div>
      {peers.length === 0 ? <div className="px-3 py-3 text-center" style={{ color: CC.sub }}>無歸屬錯誤電表</div> : (
        <div className="cc-scroll max-h-[260px] overflow-y-auto py-1">
          <div className="cone-cross-row px-3 h-6 items-center ops-type-detail" style={{ color: CC.sub }}>
            <span>對方 DCU</span><span className="text-right">連入它台</span><span className="text-right">它台連入</span>
          </div>
          {peers.map((p) => {
            const d = dcuById.get(p.peer), self = dcuById.get(dcuId)
            return (
              <div key={p.peer}>
                <button disabled={!d} onClick={() => d && onPick(dcuNode(d).pick)} title={d ? `前往 ${p.peer}（${d.city}${d.district}）` : '不在目前篩選範圍'}
                  className="cone-cross-row w-full items-center px-3 h-7 text-left hover:bg-violet-50 disabled:opacity-50">
                  <span className="truncate whitespace-nowrap font-semibold">{p.peer}<span className="ml-1.5 ops-type-detail font-normal" style={{ color: CC.sub }}>{d ? d.district : '範圍外'}</span></span>
                  <span className="cc-num text-right">{p.out || '–'}</span>
                  <span className="cc-num text-right">{p.in || '–'}</span>
                </button>
                {/* 每一具跨台電表：從哪台連到哪台，點一下選取該電表 */}
                {p.meters.map((m) => (
                  <button key={m.id} disabled={!self} onClick={() => self && onPick({ ...dcuNode(self).pick, meterId: m.id })}
                    title={m.dir === 'out' ? `白名單屬本台 ${dcuId}，實際連到 ${p.peer}` : `白名單屬 ${p.peer}，實際連到本台 ${dcuId}`}
                    className="w-full flex flex-wrap items-center gap-x-2 pl-6 pr-3 min-h-6 text-left hover:bg-violet-50">
                    <b style={{ color: CROSS }}>{m.dir === 'out' ? '↗' : '↙'}</b>
                    <span className="cc-num">{m.id}</span>
                    <span className="ml-auto whitespace-nowrap" style={{ color: CC.sub }}>
                      {m.dir === 'out' ? <>本台 → <b style={{ color: CROSS }}>{p.peer}</b></> : <><b style={{ color: CROSS }}>{p.peer}</b> → 本台</>}
                    </span>
                  </button>
                ))}
              </div>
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
 * ←→、滾輪、兩側按鈕或點刻度切換。
 */
const DIAL = 420, DIAL_R = 176
const DIAL_HOLD_DELAY = 325, DIAL_REPEAT_DELAY = 140
type DialDirection = -1 | 1
type DialHoldSource = number | 'ArrowLeft' | 'ArrowRight'

export function MeterDial({ dial, onSpin, onPick }: { dial: ConeDial; onSpin: (d: number) => void; onPick: (p: Partial<Selection>) => void }) {
  const { items, si, dcu } = dial
  const n = items.length, cur = si >= 0 ? items[si] : null
  const c = DIAL / 2
  // 轉盤角度累加，換選取時走最短方向（跟 3D 圈的轉向一致）
  const rot = useRef<{ dcu: string; deg: number } | null>(null)
  const target = ((si >= 0 ? si : dialMid(n)) / n) * 360
  let deg = target
  if (rot.current && rot.current.dcu === dcu.key) deg = rot.current.deg + ((((target - rot.current.deg) % 360) + 540) % 360) - 180
  rot.current = { dcu: dcu.key, deg }
  const lastWheel = useRef(0)
  const spin = useRef(onSpin)
  spin.current = onSpin
  const hold = useRef<{ source: DialHoldSource; timer: number } | null>(null)

  const stopHold = useCallback((source?: DialHoldSource) => {
    if (!hold.current || (source !== undefined && source !== hold.current.source)) return
    window.clearTimeout(hold.current.timer)
    hold.current = null
  }, [])
  const startHold = useCallback((source: DialHoldSource, direction: DialDirection) => {
    stopHold()
    const repeat = () => {
      if (hold.current?.source !== source) return
      hold.current.timer = window.setTimeout(repeat, DIAL_REPEAT_DELAY)
      spin.current(direction)
    }
    hold.current = { source, timer: window.setTimeout(repeat, DIAL_HOLD_DELAY) }
    spin.current(direction)
  }, [stopHold])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]')) return
      e.preventDefault()
      if (!e.repeat) startHold(e.key, e.key === 'ArrowLeft' ? -1 : 1)
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') stopHold(e.key)
    }
    const release = () => stopHold()
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', release)
    document.addEventListener('visibilitychange', release)
    return () => {
      release()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', release)
      document.removeEventListener('visibilitychange', release)
    }
  }, [dcu.key, startHold, stopHold])

  const press = (e: React.PointerEvent<HTMLButtonElement>, direction: DialDirection) => {
    if (e.button !== 0 || !e.isPrimary) return
    e.currentTarget.setPointerCapture(e.pointerId)
    startHold(e.pointerId, direction)
  }
  const release = (e: React.PointerEvent<HTMLButtonElement>) => stopHold(e.pointerId)
  const onWheel = (e: React.WheelEvent) => {
    const now = performance.now()
    if (now - lastWheel.current < 160 || Math.abs(e.deltaY) < 2) return
    lastWheel.current = now; onSpin(e.deltaY > 0 ? 1 : -1)
  }
  const col = cur ? STATUS_TEXT[cur.health] : CC.sub
  const btn = 'absolute bottom-3 h-10 w-10 grid place-items-center rounded-full border bg-white hover:bg-slate-50 shadow-sm touch-none'
  return (
    <div className="cone-meter-dial absolute -translate-x-1/2 bottom-0 z-10 select-none"
      style={{ left: `min(max(50%, ${384 + DIAL / 2}px), max(50%, calc(100% - ${DIAL / 2}px)))` }} onWheel={onWheel} data-dial>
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
                  <circle cx={c + sx * DIAL_R} cy={c + sy * DIAL_R} r={on ? 8.5 : m.health === 'off' || m.health === 'alert' ? 5.6 * RED_SCALE : 5.6} fill={on ? PATH_BLUE : TIER[m.health]}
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
          {cur ? <>
            <div className="ops-type-detail" style={{ color: CC.sub }}>{dcu.key}・第 <span className="cc-num">{si + 1}/{n}</span> 具</div>
            <div className="cone-dial-title cc-num font-bold mt-1" style={{ color: '#1d4ed8' }}>{cur.key}</div>
            <div className="ops-type-body mt-1 whitespace-nowrap" style={{ color: cur?.health === 'none' ? CC.sub : col }}>
              {cur.sub}{cur.cross && <b className="ml-1" style={{ color: CROSS }}>{cur.cross.dir === 'out' ? '↗連入它台' : '↙它台連入'}</b>}
            </div>
          </> : <>
            <div className="ops-type-detail" style={{ color: CC.sub }}>{dcu.key}・共 <span className="cc-num">{n}</span> 具</div>
            <div className="cone-dial-title font-bold mt-1" style={{ color: '#1d4ed8' }}>轉動選電表</div>
            <div className="ops-type-body mt-1 whitespace-nowrap" style={{ color: CC.sub }}>點刻度直接進入該電表</div>
          </>}
          <div className="ops-type-detail mt-1.5" style={{ color: CC.sub }}>長按 ← → 連續切換，也可滾輪轉動</div>
        </div>
        {([-1, 1] as const).map((direction) => {
          const prev = direction === -1
          const label = prev ? '上一顆（←）' : '下一顆（→）'
          return (
            <button key={direction} type="button" className={btn} style={{ [prev ? 'left' : 'right']: c - DIAL_R + 6, borderColor: CC.line, color: CC.text }}
              aria-label={label} title={label} onPointerDown={(e) => press(e, direction)}
              onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}
              onClick={(e) => { if (e.detail === 0) onSpin(direction) }}>
              {prev ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function ConeFilters({ opt, onChange, meterScope }: { opt: ConeOpt; onChange: (opt: ConeOpt) => void; meterScope: boolean }) {
  const tiers: [Health, string][] = [...TIER_LABEL, ['none', '停用']]
  return (
    <TierFilter tiers={opt.tiers} onChange={(next) => onChange({ ...opt, tiers: next })}
      options={tiers.map(([key, name]) => [key, meterScope && key === 'warn' ? '注意／歸屬錯誤' : name])} />
  )
}

function ConeLegend() {
  const row = 'flex items-center gap-1.5 whitespace-nowrap'
  const head = 'text-[11px] font-semibold mb-0.5'
  return (
    <div className="flex flex-col gap-1.5 text-[11.5px]" style={{ color: CC.text }}>
      <div>
        <div className={head} style={{ color: CC.sub }}>連線顏色＝連線率</div>
        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
          {TIER_LABEL.map(([k, t]) => <span key={k} className={row}><i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: RADIAL_COLORS[k] }} />{t}</span>)}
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
        <div className={head} style={{ color: CC.sub }}>圓大小＝同層電表數</div>
        <span className={row}>
          {[8, 11, 14].map((size) => <i key={size} className="inline-block rounded-full border" style={{ width: size, height: size, background: '#fff', borderColor: STROKE }} />)}
          <i className="inline-block w-3 h-3 rounded-full ml-2" style={{ background: PATH_BLUE }} />焦點
        </span>
      </div>
    </div>
  )
}

function ConeHelp() {
  const items: [string, string][] = [
    ['左右拖曳／兩指左右滑', '整圈旋轉，放開後慢慢停下'],
    ['左鍵往下／往上拖曳', '探索往下拖到俯視，俯視往上拖回探索'],
    ['右鍵拖曳', '在探索視角調整角度'],
    ['滾輪', '在限制範圍內縮放'],
    ['點節點', '展開下一層；點目前節點回上一層'],
    ['Esc／層級路徑', '回上一層；點 OpenHES 標誌回全台'],
    ['電表層：轉盤／← →', '切換電表，長按可連續切換'],
  ]
  return (
    <>
      <div className="flex flex-col gap-1 mb-3" style={{ color: CC.sub }}>
        <span>連線顏色：<b style={{ color: CC.text }}>下一層的連線率分級</b></span>
        <span>連線粗細：<b style={{ color: CC.text }}>涵蓋的電表數</b></span>
        <span>圓點大小：<b style={{ color: CC.text }}>同層電表數</b>，藍色實心＝目前焦點</span>
      </div>
      <div className="flex flex-col gap-1.5">
        {items.map(([k, v]) => (
          <div key={k} className="cone-help-row"><span>{k}</span><span>{v}</span></div>
        ))}
      </div>
    </>
  )
}

const LABEL_CSS = `
.oc-label { pointer-events: none; white-space: nowrap; text-align: center; line-height: 1.2; font-family: 'Noto Sans TC', sans-serif; color: #1f2329; font-size: var(--ops-type-body);
  padding: 2px 4px; border-radius: 3px; background: #f7f2f3; }
.oc-label b { display: block; font-weight: 600; }
.oc-label i { display: block; font-style: normal; font-size: var(--ops-type-detail); font-family: Rubik, 'Noto Sans TC', sans-serif; }
.oc-label i.oc-bad { font-size: var(--ops-type-section); font-weight: 700; }
.oc-sm { font-size: var(--ops-type-detail); margin-top: -22px; } /* 電表標籤離圓點遠一點、往上抓 */
.oc-path b { font-weight: 700; color: #1d4ed8; }
.oc-focus { background: #edf4ff; box-shadow: 0 0 0 1px #b9d0ff; }
.oc-focus b { font-weight: 700; color: #1d4ed8; font-size: var(--ops-type-section); }
`

/* =====================================================================
 * three.js 引擎（淺色、無光暈）
 * ===================================================================== */
interface Engine {
  handlers: { pick: (p: PN) => void; hover: (h: HoverInfo | null) => void; changeView: (view: ConeView) => void }
  resolution: THREE.Vector2
  setContent: (L: Layout) => void
  setHighlight: (p: THREE.Vector3 | null, r: number) => void
  flyTo: (target: THREE.Vector3, dist: number, dir: THREE.Vector3 | null, zoom?: [number, number]) => void
  /** 目前轉到的水平方位（弧度） */
  yaw: () => number
  setView: (view: ConeView) => void
  setMeterFocus: (active: boolean) => void
  setAi: (focus: AiFocus | null) => void
  /** 展示用：繞中心軸轉一整圈，轉完才 resolve */
  spinTurn: (ms: number) => Promise<void>
  destroy: () => void
}

function createEngine(host: HTMLDivElement): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearColor(BG)
  host.appendChild(renderer.domElement)
  const labels = new CSS2DRenderer()
  // zIndex 0：自成堆疊層，標籤的 z-index 不會蓋過說明卡等浮層
  Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '0', overflow: 'visible' })
  host.appendChild(labels.domElement)

  const scene = new THREE.Scene()
  const fog = new THREE.Fog(BG, 100, 400); scene.fog = fog
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 4000)
  camera.position.set(0, 60, 160)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.1
  controls.minDistance = ROOT_ZOOM[0]; controls.maxDistance = ROOT_ZOOM[1]
  controls.enablePan = false // 中心點固定：不能把圖拖走，只能旋轉、縮放、切換視角
  controls.mouseButtons.LEFT = THREE.MOUSE.PAN

  const resolution = new THREE.Vector2(1, 1)
  // 外部指定的高亮（台灣小地圖滑過）：實心琥珀光圈＋往外擴散的水平環
  const hl = new THREE.Group(); hl.visible = false; scene.add(hl)
  const hlDisc = new THREE.Sprite(new THREE.SpriteMaterial({ map: discTex('#fde68a', '#f59e0b', ''), transparent: true, opacity: 0.55, depthWrite: false, fog: false }))
  hlDisc.renderOrder = -1; hl.add(hlDisc)
  const hlMat = new THREE.LineBasicMaterial({ color: '#f59e0b', transparent: true, depthWrite: false, fog: false })
  const hlRing = new THREE.LineLoop(circleGeo(1), hlMat); hl.add(hlRing)
  let hlR = 1
  let content: Built | null = null
  let view: ConeView = 'top'
  let meterFocus = false
  const updateRotation = () => { controls.enableRotate = view === 'explore' && !meterFocus }
  let exit: ReturnType<typeof buildExit> = null
  let entering = false
  let tween: { t0: number; fromT: THREE.Vector3; toT: THREE.Vector3; fromP: THREE.Vector3; toP: THREE.Vector3 } | null = null
  // 手動拖曳或縮放時由使用者接手鏡頭。
  let zoom = ROOT_ZOOM
  const stopTween = () => { tween = null; [controls.minDistance, controls.maxDistance] = zoom }
  controls.addEventListener('start', stopTween)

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
  const placeLabel = createOutwardLabelLayout(camera, resolution)
  const focalLength = () => resolution.y * camera.projectionMatrix.elements[5] / 2
  const pickAt = (cx: number, cy: number): PN | null => {
    if (!content) return null
    const rect = renderer.domElement.getBoundingClientRect()
    const x = cx - rect.left, y = cy - rect.top
    const f = focalLength()
    let best: PN | null = null, bestScore = Infinity
    for (const p of content.pickables) {
      v.copy(p.p)
      const d = v.distanceTo(camera.position)
      v.project(camera)
      if (v.z > 1 || v.z < -1) continue
      const sx = ((v.x + 1) / 2) * rect.width, sy = ((1 - v.y) / 2) * rect.height
      const rad = Math.max(6, (p.r * f) / d + 2)
      const dd = Math.hypot(sx - x, sy - y)
      // 同距離時偏好非淡層、較靠近鏡頭
      const isContext = view === 'top' && content.contextPoints.has(p.p)
      const score = dd / rad + (p.ghost ? 0.3 : 0) + (isContext ? 0.9 : 0) + d * 1e-4
      if (dd <= rad && score < bestScore) { bestScore = score; best = p }
    }
    return best
  }
  const el = renderer.domElement
  el.style.cursor = 'grab'
  type Tilt = { view: ConeView; target: THREE.Vector3; direction: THREE.Vector3; distance: number; progress: number; toward: THREE.Vector3 }
  type MouseDrag = { mode: 'undecided' | 'tilt' | 'spin' | 'orbit'; lastX: number; lastY: number; tilt?: Tilt }
  let down: { id: number; x: number; y: number; dragged: boolean; mouse?: MouseDrag } | null = null
  const orbitOff = new THREE.Vector3(), orbitSpherical = new THREE.Spherical()
  const tiltDirection = new THREE.Vector3()
  // 探索視角左右滑動＝繞著中心軸轉整圈；放開後帶一點慣性慢慢停下
  const spinOffset = new THREE.Vector3()
  let spinVel = 0
  let turn: { t0: number; ms: number; done: number; resolve: () => void } | null = null
  const spin = (angle: number) => {
    spinOffset.copy(camera.position).sub(controls.target).applyAxisAngle(UP, angle)
    camera.position.copy(controls.target).add(spinOffset)
  }
  const yaw = () => Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z)
  const moveMouse = (drag: MouseDrag, dx: number, dy: number, x: number, y: number) => {
    if (drag.mode === 'orbit') {
      stopTween()
      orbitSpherical.setFromVector3(orbitOff.copy(camera.position).sub(controls.target))
      orbitSpherical.theta -= (x - drag.lastX) * 0.006
      orbitSpherical.phi = THREE.MathUtils.clamp(orbitSpherical.phi - (y - drag.lastY) * 0.005, THREE.MathUtils.degToRad(14), THREE.MathUtils.degToRad(78))
      camera.position.copy(controls.target).add(orbitOff.setFromSpherical(orbitSpherical))
      drag.lastX = x
      drag.lastY = y
      return
    }
    const towardNext = view === 'explore' ? dy : -dy
    if (drag.mode === 'undecided') {
      if (Math.hypot(dx, dy) < 9) return
      if (towardNext > 0 && Math.abs(dy) > Math.abs(dx) * 1.45) {
        drag.mode = 'tilt'
        drag.tilt = {
          view: view === 'explore' ? 'top' : 'explore',
          target: controls.target.clone(),
          direction: camera.position.clone().sub(controls.target).normalize(),
          distance: camera.position.distanceTo(controls.target),
          progress: 0,
          toward: VIEW_DIR[view === 'explore' ? 'top' : 'explore'].clone().applyAxisAngle(UP, yaw()),
        }
      } else if (Math.abs(dx) > Math.abs(dy) * 1.2) {
        drag.mode = 'spin'
      } else return
      stopTween()
    }
    if (drag.tilt) {
      const tilt = drag.tilt
      const travel = tilt.view === 'top' ? dy : -dy
      tilt.progress = THREE.MathUtils.clamp((travel - 9) / 128, 0, 1)
      tiltDirection.copy(tilt.direction).lerp(tilt.toward, tilt.progress).normalize()
      camera.position.copy(tilt.target).addScaledVector(tiltDirection, tilt.distance)
    } else if (drag.mode === 'spin') {
      const a = -(x - drag.lastX) * 0.006
      spin(a); spinVel = a
    }
    drag.lastX = x
    drag.lastY = y
  }
  let hover: string | null = null
  const onMove = (e: PointerEvent) => {
    if (down?.id === e.pointerId) {
      const dx = e.clientX - down.x, dy = e.clientY - down.y
      down.dragged ||= Math.hypot(dx, dy) >= 5
      if (down.mouse) moveMouse(down.mouse, dx, dy, e.clientX, e.clientY)
      return
    }
    const p = pickAt(e.clientX, e.clientY)
    hover = p?.n.key ?? null
    el.style.cursor = p ? 'pointer' : 'grab'
    eng.handlers.hover(p ? {
      x: e.clientX, y: e.clientY, title: `${KIND_LABEL[p.n.kind]}・${p.n.kind === 'meter' ? p.n.key : p.n.label}`,
      lines: p.issues ? (p.peer ? ['白名單 DCU'] : issueLabels(p.issues, p.n.kind)) : p.n.info,
      color: p.issues ? issueColor(p.issues) : RADIAL_COLORS[p.n.health],
    } : null)
  }
  const onDown = (e: PointerEvent) => {
    if (!e.isPrimary) return
    const direct = e.pointerType === 'mouse' && e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey
    const orbit = e.pointerType === 'mouse' && e.button === 2 && view === 'explore'
    if (direct || orbit) {
      // 左鍵判定傾斜／水平旋轉；右鍵在安全角度內自由調整視角。
      e.preventDefault()
      e.stopImmediatePropagation()
      el.setPointerCapture(e.pointerId)
    }
    spinVel = 0
    down = {
      id: e.pointerId, x: e.clientX, y: e.clientY, dragged: false,
      mouse: orbit ? { mode: 'orbit', lastX: e.clientX, lastY: e.clientY } : direct ? { mode: 'undecided', lastX: e.clientX, lastY: e.clientY } : undefined,
    }
    el.style.cursor = 'grabbing'
    eng.handlers.hover(null)
  }
  const finish = (e: PointerEvent, released: boolean) => {
    if (down?.id !== e.pointerId) return
    const tilt = down.mouse?.tilt
    if (down.mouse?.mode !== 'spin' || !released) spinVel = 0
    const travel = e.clientY - down.y
    down = null
    el.style.cursor = 'grab'
    if (!tilt) return
    const towardNext = tilt.view === 'top' ? travel : -travel
    if (released && towardNext >= 64) eng.handlers.changeView(tilt.view)
    else eng.flyTo(tilt.target, tilt.distance, tilt.direction)
  }
  const onCancel = (e: PointerEvent) => finish(e, false)
  const onUp = (e: PointerEvent) => {
    if (down?.id !== e.pointerId) return
    if (!down.dragged && e.button === 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
      const p = pickAt(e.clientX, e.clientY)
      if (p) eng.handlers.pick(p)
    }
    finish(e, true)
  }
  const onLeave = () => { hover = null; eng.handlers.hover(null) }
  const onContextMenu = (e: MouseEvent) => e.preventDefault()
  // 觸控板兩指左右滑＝旋轉；上下滑（滾輪）交給相機縮放
  const onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    e.preventDefault(); e.stopImmediatePropagation()
    if (down) return
    stopTween(); spinVel = 0
    spin(-e.deltaX * 0.004)
  }
  el.addEventListener('pointermove', onMove); el.addEventListener('pointerdown', onDown, true); el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onCancel); el.addEventListener('lostpointercapture', onCancel)
  el.addEventListener('contextmenu', onContextMenu); el.addEventListener('pointerleave', onLeave)
  el.addEventListener('wheel', onWheel, { capture: true, passive: false })

  const clock = new THREE.Clock()
  let raf = 0
  // 高亮：小地圖滑過的縣市優先，其次是左邊排行圖滑過或選取的節點
  let ext: { p: THREE.Vector3; r: number } | null = null, roseHot: string | null = null
  const paintHl = () => {
    const rose = roseHot ? content?.pickables.find((p) => p.n.key === roseHot) : undefined
    const h = ext ?? (rose ? { p: rose.end ?? rose.p, r: rose.r } : null)
    hl.visible = !!h
    if (h) { hl.position.copy(h.p); hlR = Math.max(h.r, 1) }
  }
  const onRoseHot = (e: Event) => { roseHot = (e as CustomEvent<string | null>).detail; paintHl() }
  window.addEventListener('ops-rose-hot', onRoseHot)
  // 把下一層各節點在畫面上的方位角告訴左邊的排行圖（跟立體鑽取用同一個事件）
  let lastSig = '', version = 0
  const publishOrient = () => {
    if (!content) return
    const a0 = yaw(), sig = `${version}|${a0.toFixed(3)}|${hover}`
    if (sig === lastSig) return
    lastSig = sig
    const nodes = content.pickables, focus = nodes.find((p) => p.focus)
    if (!focus) return
    const kidsOf = (key: string) => nodes.filter((p) => p.par === key && !p.ghost && !p.peer)
    let center = focus, kids = kidsOf(focus.n.key)
    if (!kids.length) {
      const parent = nodes.find((p) => p.n.key === focus.par)
      if (parent) { center = parent; kids = kidsOf(parent.n.key) }
    }
    const cy = Math.cos(a0), sy = Math.sin(a0), c = center.end!
    const angles = kids.map((p) => {
      const x = p.end!.x - c.x, z = p.end!.z - c.z
      return { key: p.n.key, label: p.n.label, a: Math.atan2(x * sy + z * cy, x * cy - z * sy) }
    })
    window.dispatchEvent(new CustomEvent('ops-drill-orient', { detail: { scene: center.n.key, angles, focus: hover } }))
  }
  const loop = () => {
    raf = requestAnimationFrame(loop)
    const t = clock.getElapsedTime()
    if (tween) {
      const k = Math.min(1, (performance.now() - tween.t0) / 1000), e = 1 - Math.pow(1 - k, 3)
      controls.target.lerpVectors(tween.fromT, tween.toT, e)
      camera.position.lerpVectors(tween.fromP, tween.toP, e)
      if (k >= 1) stopTween()
    }
    // 霧跟著鏡頭距離走：焦點附近清楚、背後的圈淡出
    const d = camera.position.distanceTo(controls.target)
    fog.near = d * 0.85; fog.far = d * 1.9
    const now = performance.now()
    if (content && entering) entering = content.step(now)
    if (exit && !exit.step(now)) { scene.remove(exit.group); disposeGroup(exit.group); exit = null }
    content?.anim.forEach((f) => f(t))
    if (!down && Math.abs(spinVel) > 1e-4 && !tween) { spin(spinVel); spinVel *= 0.93 }
    if (turn && !tween) {
      const k = Math.min(1, (performance.now() - turn.t0) / turn.ms), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
      const target = e * Math.PI * 2
      spin(target - turn.done); turn.done = target
      if (k >= 1) { const r = turn.resolve; turn = null; r() }
    }
    if (hl.visible) { const q = (t * 1.3) % 1; hlRing.scale.setScalar(hlR * (1.6 + q * 3)); hlMat.opacity = 1 - q; hlDisc.scale.setScalar(hlR * 4.2) }
    controls.update()
    publishOrient()
    renderer.render(scene, camera)
    content?.labels.forEach(({ object, radius, context, origin, dim }) => {
      const depth = placeLabel(object, object.position, radius, origin)
      const f = THREE.MathUtils.clamp((depth - fog.near) / (fog.far - fog.near), 0, 1)
      object.element.style.opacity = ((1 - f * 0.72) * (view === 'top' && context ? 0.22 : 1) * dim).toFixed(2)
    })
    labels.render(scene, camera)
  }
  loop()

  let aiFocus: AiFocus | null = null
  const eng: Engine = {
    handlers: { pick: () => {}, hover: () => {}, changeView: () => {} },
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
      b.styleView(view)
      b.light(aiFocus)
      version++; hover = null; paintHl()
    },
    setHighlight(p, r) {
      ext = p ? { p, r } : null
      paintHl()
    },
    yaw,
    flyTo(target, dist, dir, range) {
      if (range) zoom = range
      // 飛行途中先放寬縮放範圍，到定位才套用，鏡頭才不會跳一下
      ;[controls.minDistance, controls.maxDistance] = [1, 4000]
      const d = dir ? dir.clone().normalize() : camera.position.clone().sub(controls.target).normalize()
      tween = { t0: performance.now(), fromT: controls.target.clone(), toT: target.clone(), fromP: camera.position.clone(), toP: target.clone().add(d.multiplyScalar(dist)) }
    },
    setView(next) {
      view = next
      content?.styleView(view)
      updateRotation()
    },
    setAi(focus) { aiFocus = focus; content?.light(focus) },
    setMeterFocus(active) { meterFocus = active; updateRotation() },
    spinTurn(ms) {
      turn?.resolve()
      return new Promise<void>((resolve) => { turn = { t0: performance.now(), ms, done: 0, resolve } })
    },
    destroy() {
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('wheel', onWheel, true)
      window.removeEventListener('ops-rose-hot', onRoseHot)
      window.dispatchEvent(new CustomEvent('ops-drill-orient', { detail: null }))
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose()
      if (content) disposeGroup(content.group)
      if (exit) disposeGroup(exit.group)
      renderer.dispose()
      host.innerHTML = ''
    },
  }
  return eng
}
