/**
 * 3D 星系版面配置 —— 把 縣市 → 區處 → DCU → 電表 轉成 3D 節點／連線／軌道。
 *
 * 只算位置與樣式，不碰 three.js（渲染在 Galaxy3D.tsx）。
 *   全景 panorama：全台為中心恆星，縣市依地理方位排在三圈軌道上，區處與 DCU 圍繞縣市呈星爆
 *   探索 explore ：選定縣市為中心恆星，各區處一圈軌道、行政區排在軌道上，DCU 像風鈴往下垂，
 *                  選定 DCU 再往下展開電表（每頁 15 顆，逐頁瀏覽）
 * 所有隨機都用 id 做種子，畫面每次相同。
 */
import { DCUS, cityStats, metersExpectedAll, type Dcu } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import {
  byWorst, dcuHealth, districtRows, meterHealth, officeLabel, officesOfCity, type Health, type Selection,
} from '@/data/commandCenter'

export type V3 = [number, number, number]
export type GStyle = 'sun' | 'globe' | 'ball' | 'dot'
export type GKind = 'root' | 'city' | 'office' | 'district' | 'dcu' | 'meter'

export interface GNode {
  id: string
  kind: GKind
  label: string
  style: GStyle
  health: Health
  r: number
  p: V3
  pick?: Partial<Selection>
  info: string[]
  label3d?: 'lg' | 'md' | 'sm'
  /** 0＝隱入背景、1＝正常；查詢時與路徑無關的節點會淡出 */
  vis: number
  focus?: boolean
  alarm?: boolean
}
export interface GLink { a: string; b: string; curve: boolean; vis: number; hot?: boolean }
/** 軌道圓；c＝圓心（省略＝原點） */
export interface GRing { r: number; y: number; label?: string; vis: number; c?: V3 }
export interface GPager { anchor: string; page: number; pages: number; total: number }
export interface GScene { nodes: GNode[]; links: GLink[]; rings: GRing[]; focus: V3; dist: number; pager?: GPager; /** 聚焦時鏡頭改由這個方向看（軌道外側往內），避免被其他風鈴擋住 */ dir?: V3 }

export const PAGE_SIZE = 15
const CHIME_MAX = 12

/* ---------- 決定性亂數 ---------- */
function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) } return h >>> 0 }
function rng(seed: string) { let a = hash(seed); return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function unitVec(r: () => number): V3 {
  const u = r() * 2 - 1, th = r() * Math.PI * 2, s = Math.sqrt(1 - u * u)
  return [s * Math.cos(th), u, s * Math.sin(th)]
}
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const pct = (n: number) => `${n.toFixed(1)}%`
/** 預警視角只標「異常」與「斷線」；「注意」留在背景，避免整片都是紅框 */
const isProblem = (h: Health) => h === 'off' || h === 'alert'

function dcuInfo(d: Dcu): string[] {
  const s = dcuStat(d.id)
  return [`${d.city}${d.district}・${officeLabel(d.officeCode)}`, d.online ? `電表連線率 ${pct(s.connectRate)}（${s.online}/${s.total}）` : `斷線，最後連線 ${d.lastSeen.replace(/-/g, '/')}`]
}
const dcuPick = (d: Dcu): Partial<Selection> => ({ city: d.city, office: d.officeCode, district: d.district, dcuId: d.id, meterId: null })

/* =====================================================================
 * 全景：全台星系
 * ===================================================================== */
export function buildPanorama(sel: Selection, alarm: boolean): GScene {
  const nodes: GNode[] = [], links: GLink[] = []
  const cities = cityStats().filter((c) => c.dcuTotal > 0).sort((a, b) => b.dcuTotal - a.dcuTotal)
  const all = DCUS.length, on = DCUS.filter((d) => d.online).length

  nodes.push({ id: 'root', kind: 'root', label: '全台 AMI', style: 'sun', health: 'normal', r: 8, p: [0, 0, 0], vis: 1, label3d: 'lg',
    pick: { city: null, office: null, district: null, dcuId: null, meterId: null },
    info: [`DCU ${all.toLocaleString()} 台・連線率 ${pct(all ? (on / all) * 100 : 0)}`, `${cities.length} 個縣市有設備`] })

  // 縣市中心（DCU 經緯度平均）→ 相對台灣中心的方位角，北方朝畫面後方
  const bearing = new Map<string, number>()
  for (const c of cities) {
    const ds = DCUS.filter((d) => d.city === c.name)
    const lng = ds.reduce((a, d) => a + d.lng, 0) / ds.length, lat = ds.reduce((a, d) => a + d.lat, 0) / ds.length
    bearing.set(c.name, Math.atan2(lat - 23.75, lng - 120.95))
  }
  const ORBITS = [52, 88, 124]
  const bands = [cities.slice(0, 6), cities.slice(6, 13), cities.slice(13)]
  const rings: GRing[] = ORBITS.map((r) => ({ r, y: 0, vis: sel.city ? 0.35 : 1 }))

  let focus: V3 = [0, 0, 0], dist = 300
  let dir: V3 | undefined
  bands.forEach((band, bi) => {
    const sorted = [...band].sort((a, b) => bearing.get(a.name)! - bearing.get(b.name)!)
    sorted.forEach((c, i) => {
      const R = ORBITS[bi], r = rng('city:' + c.name)
      // 同一圈的縣市一律在同一個圓周上（y=0）、依方位排序後等距
      void r
      const ang = (i / sorted.length) * Math.PI * 2 + bi * 0.6
      const cp: V3 = [Math.cos(ang) * R, 0, -Math.sin(ang) * R]
      const sel1 = sel.city === c.name
      const cityVis = !sel.city || sel1 ? 1 : 0.13
      const ch: Health = c.severity
      nodes.push({ id: 'c:' + c.name, kind: 'city', label: c.name, style: 'globe', health: ch, r: 2.4 + Math.sqrt(c.dcuTotal) * 0.32, p: cp,
        vis: cityVis, label3d: sel1 ? 'lg' : 'md', focus: sel1 && !sel.office && !sel.dcuId, alarm: alarm && isProblem(ch),
        pick: { city: c.name, office: null, district: null, dcuId: null, meterId: null },
        info: [`DCU ${c.dcuTotal} 台・斷線 ${c.dcuTotal - c.dcuOnline}`, `DCU 連線率 ${pct(c.onlineRate * 100)}`, officesOfCity(c.name).map((o) => o.label).join('、')] })
      links.push({ a: 'root', b: 'c:' + c.name, curve: false, vis: cityVis * 0.7, hot: sel1 })
      if (sel1) { focus = cp; dist = 175; dir = [(cp[0] / R) * 0.55, 0.8, (cp[2] / R) * 0.55] }

      const cityR = 2.4 + Math.sqrt(c.dcuTotal) * 0.32
      const out: V3 = [cp[0] / R, 0, cp[2] / R]
      const cityOffices = officesOfCity(c.name)
      rings.push({ r: cityR + 8, y: 0, c: cp, vis: cityVis * 0.6 })
      cityOffices.forEach((o, oi) => {
        // 區處排在縣市外圍的小軌道上（同一圓周、等距，第一個朝外）
        const nOff = cityOffices.length, oR = cityR + 8
        const oa = Math.atan2(out[2], out[0]) + (oi / nOff) * Math.PI * 2
        const op: V3 = [cp[0] + Math.cos(oa) * oR, 0, cp[2] + Math.sin(oa) * oR]
        const oOn = o.dcus.filter((d) => d.online).length
        const oh: Health = o.dcus.length ? (oOn / o.dcus.length >= 0.97 ? 'normal' : oOn / o.dcus.length >= 0.9 ? 'warn' : 'alert') : 'none'
        const selO = sel1 && (sel.office === o.code || !sel.office)
        const oVis = !sel.city ? 0.75 : sel1 ? (selO ? 1 : 0.3) : 0.12
        const oid = `o:${c.name}:${o.code}`
        nodes.push({ id: oid, kind: 'office', label: o.label, style: 'ball', health: oh, r: 1.3 + Math.sqrt(o.dcus.length) * 0.12, p: op,
          vis: oVis, label3d: sel1 ? 'sm' : undefined, focus: sel1 && sel.office === o.code && !sel.dcuId, alarm: alarm && isProblem(oh),
          pick: { city: c.name, office: o.code, district: null, dcuId: null, meterId: null },
          info: [`${c.name}・DCU ${o.dcus.length} 台`, `DCU 連線率 ${pct(o.dcus.length ? (oOn / o.dcus.length) * 100 : 0)}`] })
        links.push({ a: 'c:' + c.name, b: oid, curve: false, vis: oVis * 0.8, hot: sel1 && sel.office === o.code })
        if (sel1 && sel.office === o.code) { focus = op; dist = 120 }

        for (const d of o.dcus) {
          const rd = rng('dcu:' + d.id)
          const dp = add(op, unitVec(rd), 3 + rd() * 7 + Math.sqrt(o.dcus.length) * 0.35)
          const h = dcuHealth(d)
          const isSel = sel.dcuId === d.id
          const inScope = sel1 && (!sel.office || sel.office === d.officeCode) && (!sel.district || sel.district === d.district)
          const dVis = isSel ? 1 : sel.dcuId ? (inScope ? 0.35 : 0.08) : !sel.city ? 0.6 : inScope ? 0.95 : sel1 ? 0.25 : 0.08
          nodes.push({ id: 'd:' + d.id, kind: 'dcu', label: d.id, style: 'dot', health: h, r: h === 'off' ? 0.75 : 0.55, p: dp,
            vis: alarm && isProblem(h) ? Math.max(dVis, 0.7) : dVis, label3d: isSel ? 'sm' : undefined, focus: isSel,
            alarm: alarm && h === 'off', pick: dcuPick(d), info: dcuInfo(d) })
          links.push({ a: oid, b: 'd:' + d.id, curve: false, vis: dVis * 0.35, hot: isSel })
          if (isSel) { focus = dp; dist = 80 }
        }
      })
    })
  })
  return { nodes, links, rings, focus, dist, dir }
}

/* =====================================================================
 * 探索：風鈴圖（中心恆星＝縣市；未選縣市時＝全台）
 * ===================================================================== */
export function buildExplore(sel: Selection, page: number): GScene {
  return sel.city ? exploreCity(sel, page) : exploreTaiwan()
}

/** 展示版 2.0：保留焦點與直屬節點，讓資料球體與直線成為畫面主體。 */
export function buildOrbScene(sel: Selection, page: number, alarm: boolean): GScene {
  const multipleOffices = sel.city && !sel.office && !sel.district && !sel.dcuId && officesOfCity(sel.city).length > 1
  const panorama = !sel.city || multipleOffices
  const source = panorama ? buildPanorama(sel, alarm) : buildExplore(sel, page)
  const center = source.nodes.find((node) => {
    if (sel.dcuId) return node.id === `d:${sel.dcuId}`
    if (sel.district) return node.kind === 'district' && node.r > 0.05 && node.label === sel.district && (!sel.office || node.pick?.office === sel.office)
    return node.id === (sel.city ? `c:${sel.city}` : 'root')
  }) ?? source.nodes[0]
  const childIds = new Set(source.links.filter((link) => link.a === center.id).map((link) => link.b))
  const children = source.nodes.filter((node) => childIds.has(node.id) && node.r > 0.05 && (!sel.office || center.kind !== 'city' || node.pick?.office === sel.office))
  const orbit = Math.max(47, children.length * 3.8)
  const origin: V3 = [0, 0, 0]
  const nodes: GNode[] = [{ ...center, p: origin, r: 10.5, style: 'sun', vis: 1, label3d: 'lg', focus: false, alarm: false }]
  const links: GLink[] = []

  children.forEach((node, i) => {
    const angle = (i / children.length) * Math.PI * 2 - Math.PI / 2
    const p: V3 = [Math.cos(angle) * orbit, -4 - i % 3 * 3, Math.sin(angle) * orbit]
    const problem = alarm && isProblem(node.health)
    const focused = node.focus || node.id === `m:${sel.meterId}`
    // 相鄰節點的指標維持相對大小，同時讓電表也有可辨識的球面。
    const radius = Math.max(2.7, Math.min(7.4, 2.2 + node.r * 0.73))
    nodes.push({ ...node, p, r: focused ? radius * 1.25 : radius, style: 'globe', vis: alarm && !problem && !focused ? 0.54 : 1,
      label3d: node.kind === 'meter' || node.kind === 'dcu' ? 'sm' : 'md', alarm: problem, focus: focused })
    links.push({ a: center.id, b: node.id, curve: false, vis: problem ? 0.86 : alarm ? 0.44 : 0.72, hot: focused })
  })

  return { nodes, links, rings: [], focus: origin, dist: orbit * 3.3, pager: source.pager }
}

/** 未選縣市：全台為恆星、縣市在兩圈軌道上，各自垂下最差的行政區 */
function exploreTaiwan(): GScene {
  const nodes: GNode[] = [], links: GLink[] = []
  const cities = cityStats().filter((c) => c.dcuTotal > 0).sort((a, b) => b.dcuTotal - a.dcuTotal)
  const all = DCUS.length, on = DCUS.filter((d) => d.online).length
  const Y = 20
  nodes.push({ id: 'root', kind: 'root', label: '全台 AMI', style: 'sun', health: 'normal', r: 7, p: [0, Y + 3, 0], vis: 1, label3d: 'lg',
    info: [`DCU ${all.toLocaleString()} 台・連線率 ${pct(all ? (on / all) * 100 : 0)}`] })
  const half = Math.ceil(cities.length / 2)
  const rings: GRing[] = [{ r: 42, y: Y, vis: 1, label: '主要縣市' }, { r: 74, y: Y, vis: 1, label: '其他縣市' }]
  cities.forEach((c, i) => {
    const inner = i < half, R = inner ? 42 : 74, n = inner ? half : cities.length - half, k = inner ? i : i - half
    const ang = (k / n) * Math.PI * 2 + (inner ? 0 : Math.PI / n)
    const r = rng('xc:' + c.name)
    void r
    const cp: V3 = [Math.cos(ang) * R, Y, Math.sin(ang) * R]
    const id = 'c:' + c.name
    nodes.push({ id, kind: 'city', label: c.name, style: 'globe', health: c.severity, r: 1.8 + Math.sqrt(c.dcuTotal) * 0.22, p: cp, vis: 1, label3d: 'md',
      pick: { city: c.name, office: null, district: null, dcuId: null, meterId: null },
      info: [`DCU ${c.dcuTotal} 台・連線率 ${pct(c.onlineRate * 100)}`, '點選展開該縣市'] })
    const ds = DCUS.filter((d) => d.city === c.name)
    const rows = districtRows(ds).sort(byWorst).slice(0, CHIME_MAX)
    chime(nodes, links, id, cp, rows.map((row) => ({
      id: 'x:' + row.key, kind: 'district' as const, label: row.name, style: 'ball' as GStyle, health: row.health, r: 0.6 + Math.sqrt(row.count) * 0.2,
      vis: 1, pick: { city: c.name, office: null, district: row.name, dcuId: null, meterId: null },
      info: [`${c.name}${row.name}・DCU ${row.count} 台`, `DCU 連線率 ${pct(row.rate)}`],
    })), 26)
  })
  return { nodes, links, rings, focus: [0, 0, 0], dist: 190 }
}

function exploreCity(sel: Selection, page: number): GScene {
  const city = sel.city!
  const nodes: GNode[] = [], links: GLink[] = []
  const offices = officesOfCity(city)
  const cs = cityStats().find((c) => c.name === city)
  const Y = 20
  nodes.push({ id: 'c:' + city, kind: 'city', label: city, style: 'sun', health: cs?.severity ?? 'none', r: 6.5, p: [0, Y + 4, 0], vis: 1, label3d: 'lg',
    pick: { office: null, district: null, dcuId: null, meterId: null },
    info: cs ? [`DCU ${cs.dcuTotal} 台・斷線 ${cs.dcuTotal - cs.dcuOnline}`, `DCU 連線率 ${pct(cs.onlineRate * 100)}`] : ['範圍內無 DCU'] })

  const rings: GRing[] = []
  let focus: V3 = [0, 0, 0], dist = 165
  let pager: GPager | undefined
  let dir: V3 | undefined
  offices.forEach((o, oi) => {
    const R = 34 + oi * 30
    const oSel = !sel.office || sel.office === o.code
    rings.push({ r: R, y: Y, label: `${o.label}・${o.dcus.length} 台`, vis: oSel ? 1 : 0.3 })
    const groups = new Map<string, Dcu[]>()
    for (const d of o.dcus) { let a = groups.get(d.district); if (!a) groups.set(d.district, (a = [])); a.push(d) }
    const rows = districtRows(o.dcus)
    const names = [...groups.keys()].sort()
    names.forEach((name, k) => {
      const ds = groups.get(name)!
      const row = rows.find((x) => x.name === name)!
      const ang = (k / names.length) * Math.PI * 2 + oi * 0.5
      const r = rng('xd:' + o.code + name)
      void r
      const p: V3 = [Math.cos(ang) * R, Y, Math.sin(ang) * R]
      const id = `x:${o.code}:${name}`
      const dSel = oSel && (!sel.district || sel.district === name)
      const vis = dSel ? 1 : sel.district ? 0.05 : 0.22
      const isFocus = sel.district === name && oSel && !sel.dcuId
      nodes.push({ id, kind: 'district', label: name, style: 'globe', health: row.health, r: 1.4 + Math.sqrt(ds.length) * 0.42, p, vis,
        label3d: dSel ? 'md' : undefined, focus: isFocus,
        pick: { office: o.code, district: name, dcuId: null, meterId: null },
        info: [`${o.label}・DCU ${ds.length} 台`, `DCU 連線率 ${pct(row.rate)}`] })
      links.push({ a: 'c:' + city, b: id, curve: false, vis: vis * 0.5, hot: isFocus || (!!sel.dcuId && ds.some((d) => d.id === sel.dcuId)) })
      if (sel.district === name && oSel) { focus = [p[0], p[1] - 14, p[2]]; dist = 85; const L = Math.hypot(p[0], p[2]) || 1; dir = [p[0] / L, 0.42, p[2] / L] }

      // 垂下的 DCU：依狀態由差到好，最多 CHIME_MAX 台；選中的 DCU 一定在內
      const sorted = [...ds].sort((a, b) => hRank(dcuHealth(a)) - hRank(dcuHealth(b)) || dcuStat(a.id).connectRate - dcuStat(b.id).connectRate)
      let shown = sorted.slice(0, isFocus || sel.district === name ? 24 : CHIME_MAX)
      if (sel.dcuId && ds.some((d) => d.id === sel.dcuId) && !shown.some((d) => d.id === sel.dcuId)) shown = [...shown.slice(0, -1), ds.find((d) => d.id === sel.dcuId)!]
      const kids = chime(nodes, links, id, p, shown.map((d) => {
        const h = dcuHealth(d), isSel = sel.dcuId === d.id
        return { id: 'd:' + d.id, kind: 'dcu' as const, label: d.id, style: (isSel ? 'globe' : 'ball') as GStyle, health: h, r: isSel ? 1.6 : h === 'off' ? 0.95 : 0.75,
          vis: sel.dcuId ? (isSel ? 1 : vis * 0.45) : vis, label3d: isSel || (sel.district === name && oSel) ? 'sm' as const : undefined, focus: isSel,
          pick: dcuPick(d), info: dcuInfo(d) }
      }), sel.district === name ? 30 : 24, sel.dcuId)
      if (ds.length > shown.length && dSel) {
        nodes.push({ id: id + ':more', kind: 'district', label: `+${ds.length - shown.length}`, style: 'dot', health: 'none', r: 0.01, p: [p[0], p[1] - (sel.district === name ? 30 : 24) - 6, p[2]], vis: 0.8, label3d: 'sm', info: [`另有 ${ds.length - shown.length} 台未展開，可在右側清單點選`] })
      }

      // 選定 DCU：往下垂電表，逐頁顯示
      const dsel = sel.dcuId ? kids.find((n) => n.id === 'd:' + sel.dcuId) : undefined
      if (dsel) {
        const ms = [...metersExpectedAll(sel.dcuId!)].sort((a, b) => hRank(meterHealth(a)) - hRank(meterHealth(b)) || a.id.localeCompare(b.id))
        const pages = Math.max(1, Math.ceil(ms.length / PAGE_SIZE))
        let pg = Math.min(page, pages - 1)
        if (sel.meterId) { const i = ms.findIndex((m) => m.id === sel.meterId); if (i >= 0) pg = Math.floor(i / PAGE_SIZE) }
        pager = { anchor: dsel.id, page: pg, pages, total: ms.length }
        chime(nodes, links, dsel.id, dsel.p, ms.slice(pg * PAGE_SIZE, pg * PAGE_SIZE + PAGE_SIZE).map((m) => {
          const h = meterHealth(m), isSel = sel.meterId === m.id
          return { id: 'm:' + m.id, kind: 'meter' as const, label: m.id, style: (isSel ? 'globe' : 'dot') as GStyle, health: h, r: isSel ? 1 : 0.5,
            vis: sel.meterId ? (isSel ? 1 : 0.55) : 1, label3d: isSel ? 'sm' as const : undefined, focus: isSel,
            pick: { meterId: m.id },
            info: [m.disabled ? '停用' : m.online ? '連線' : `斷線，最後連線 ${m.last.replace(/-/g, '/')}`, m.dcuId !== m.expectedDcuId ? `歸屬錯誤：實際掛在 ${m.dcuId}` : `收容 DCU ${m.dcuId}`] }
        }), 22, sel.meterId)
        const mf = nodes.find((n) => n.id === 'm:' + sel.meterId)
        focus = mf ? mf.p : [dsel.p[0], dsel.p[1] - 12, dsel.p[2]]; dist = mf ? 40 : 72
      }
    })
  })
  return { nodes, links, rings, focus, dist, pager, dir }
}

const hRank = (h: Health) => ({ off: 0, alert: 1, warn: 2, normal: 3, none: 4 })[h]

/** 從 parent 往下垂一串子節點（風鈴）：子節點在 parent 下方攤成圓盤，連線為下垂曲線 */
function chime(nodes: GNode[], links: GLink[], parentId: string, pp: V3, kids: Omit<GNode, 'p'>[], drop: number, hotId?: string | null): GNode[] {
  const n = kids.length
  const out: GNode[] = []
  const spread = 2.2 + Math.sqrt(n) * 1.5
  kids.forEach((k, i) => {
    const r = rng('chime:' + k.id)
    // 同一層的子節點在 parent 正下方的同一個圓周上等距
    void r
    const a = (i / n) * Math.PI * 2
    const p: V3 = [pp[0] + Math.cos(a) * spread, pp[1] - drop, pp[2] + Math.sin(a) * spread]
    const node = { ...k, p } as GNode
    nodes.push(node); out.push(node)
    const hot = !!hotId && k.id.endsWith(':' + hotId)
    links.push({ a: parentId, b: k.id, curve: true, vis: k.vis * 0.9, hot })
  })
  return out
}
