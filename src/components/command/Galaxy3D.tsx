/**
 * 3D 星系視圖（three.js）—— 球體節點＋光暈，參考「值與關聯資料視覺化」的星系提案。
 *
 *   panorama 全景：全台星系，選取時與路徑無關的節點淡出（查詢視角）
 *   explore  探索：風鈴圖，中心恆星＝縣市，DCU 下垂、電表逐頁展開
 *   top      俯視：探索場景由正上方看，風鈴變成星爆
 *   alarm    預警：全景場景，正常節點退成暗藍，問題節點加紅框，上方列出問題節點
 *
 * 版面計算在 galaxyLayout.ts；這裡只負責畫、挑選（螢幕空間最近點）與鏡頭。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { ChevronLeft, ChevronRight, Search, RotateCw, Crosshair } from 'lucide-react'
import { DCUS, cityStats, METERS, dcuById } from '@/data/dcuFleet'
import { officeLabel, type Health, type Selection } from '@/data/commandCenter'
import { buildExplore, buildPanorama, type GNode, type GScene, type V3 } from './galaxyLayout'
import { CC, HC } from './ccTheme'
import type { HoverInfo } from './types'


export type GalaxyMode = 'panorama' | 'explore' | 'top' | 'alarm'

interface Props {
  sel: Selection
  mode: GalaxyMode
  onPick: (patch: Partial<Selection>) => void
  onHover: (h: HoverInfo | null) => void
  /** 外部（台灣小地圖）滑過的縣市：對應行星亮起 */
  hoverCity?: string | null
}

const BG = '#000000'
const SUN = '#ffd36b'
const DIM_NORMAL = '#2c3866'
/** 發光與實心核心的尺寸比例（2026-12-07 依意見縮成原本 2 成，避免刺眼） */
const GLOW = 0.2

/* ---------- 共用貼圖與幾何（建一次） ---------- */
function canvasTex(draw: (g: CanvasRenderingContext2D, s: number) => void, s = 128) {
  const c = document.createElement('canvas'); c.width = c.height = s
  draw(c.getContext('2d')!, s)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  return t
}
let shared: { glow: THREE.Texture; ring: THREE.Texture; globe: THREE.BufferGeometry; sphere: THREE.SphereGeometry } | null = null
function getShared() {
  if (shared) return shared
  const glow = canvasTex((g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2)
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,.55)')
    gr.addColorStop(0.45, 'rgba(255,255,255,.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = gr; g.fillRect(0, 0, s, s)
  })
  const ring = canvasTex((g, s) => {
    g.strokeStyle = '#fff'; g.lineWidth = s * 0.05; g.shadowColor = '#fff'; g.shadowBlur = s * 0.06
    g.beginPath(); g.arc(s / 2, s / 2, s * 0.38, 0, Math.PI * 2); g.stroke()
  })
  // 經緯線球（不用 wireframe，避免三角形斜線）
  const pts: number[] = []
  const seg = 40
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = Math.sin((lat * Math.PI) / 180), rr = Math.cos((lat * Math.PI) / 180)
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2
      pts.push(Math.cos(a0) * rr, y, Math.sin(a0) * rr, Math.cos(a1) * rr, y, Math.sin(a1) * rr)
    }
  }
  for (let m = 0; m < 10; m++) {
    const th = (m / 10) * Math.PI * 2
    for (let i = 0; i < seg / 2; i++) {
      const p0 = (i / (seg / 2)) * Math.PI - Math.PI / 2, p1 = ((i + 1) / (seg / 2)) * Math.PI - Math.PI / 2
      pts.push(Math.cos(p0) * Math.cos(th), Math.sin(p0), Math.cos(p0) * Math.sin(th), Math.cos(p1) * Math.cos(th), Math.sin(p1), Math.cos(p1) * Math.sin(th))
    }
  }
  const globe = new THREE.BufferGeometry(); globe.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  shared = { glow, ring, globe, sphere: new THREE.SphereGeometry(1, 20, 14) }
  return shared
}

const GCOL: Record<Health, string> = { normal: HC.normal, warn: HC.warn, alert: HC.alert, off: HC.off, none: HC.none }
const nodeColor = (n: GNode, alarm: boolean) => {
  if (n.style === 'sun') return SUN
  if (alarm && !n.alarm) return n.health === 'none' ? '#2a2f3d' : DIM_NORMAL
  return GCOL[n.health]
}

/* ---------- 場景內容 ---------- */
interface Built { group: THREE.Group; anim: ((t: number) => void)[]; nodes: GNode[] }

function buildContent(sc0: GScene, alarm: boolean): Built {
  const S = getShared()
  // 幾乎淡出的節點直接不畫（聚焦時才不會被前景的其他風鈴擋住）
  const keep = new Set(sc0.nodes.filter((n) => n.vis >= 0.1).map((n) => n.id))
  const sc: GScene = { ...sc0, nodes: sc0.nodes.filter((n) => keep.has(n.id)), links: sc0.links.filter((l) => keep.has(l.a) && keep.has(l.b) && l.vis >= 0.06) }
  const group = new THREE.Group()
  const anim: Built['anim'] = []
  const byId = new Map(sc.nodes.map((n) => [n.id, n]))
  const tmpC = new THREE.Color()

  // 軌道
  for (const r of sc.rings) {
    const pts: THREE.Vector3[] = []
    for (let i = 0; i <= 160; i++) { const a = (i / 160) * Math.PI * 2; const c = r.c ?? [0, 0, 0]; pts.push(new THREE.Vector3(c[0] + Math.cos(a) * r.r, r.y + (r.c ? c[1] : 0), c[2] + Math.sin(a) * r.r)) }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: '#7d8cc9', transparent: true, opacity: 0.32 * r.vis, depthWrite: false }))
    group.add(line)
    if (r.label) group.add(label(r.label, 'ring', [0, r.y + 1.2, r.r], r.vis))
  }

  // 連線（一次畫完，vertex color 帶亮度）
  const lp: number[] = [], lc: number[] = []
  const hp: number[] = []
  const pushSeg = (a: THREE.Vector3, b: THREE.Vector3, ca: THREE.Color, cb: THREE.Color, hot: boolean) => {
    if (hot) { hp.push(a.x, a.y, a.z, b.x, b.y, b.z); return }
    lp.push(a.x, a.y, a.z, b.x, b.y, b.z); lc.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b)
  }
  for (const l of sc.links) {
    const A = byId.get(l.a), B = byId.get(l.b)
    if (!A || !B) continue
    const ca = new THREE.Color(alarm && !A.alarm ? DIM_NORMAL : A.style === 'sun' ? '#8a7bff' : GCOL[A.health]).multiplyScalar(0.55 * l.vis)
    const cb = new THREE.Color(nodeColor(B, alarm)).multiplyScalar(0.75 * l.vis)
    if (alarm && B.alarm) cb.set(GCOL[B.health]).multiplyScalar(0.9)
    const pa = new THREE.Vector3(...A.p), pb = new THREE.Vector3(...B.p)
    if (!l.curve) { pushSeg(pa, pb, ca, cb, !!l.hot); continue }
    // 風鈴：先垂直往下、中段外擴、末端再收回
    const dy = pa.y - pb.y
    const c1 = new THREE.Vector3(pa.x, pa.y - dy * 0.4, pa.z)
    const c2 = new THREE.Vector3(pb.x + (pb.x - pa.x) * 0.35, pb.y + dy * 0.35, pb.z + (pb.z - pa.z) * 0.35)
    const pts = new THREE.CubicBezierCurve3(pa, c1, c2, pb).getPoints(18)
    for (let i = 0; i < pts.length - 1; i++) {
      const t0 = i / (pts.length - 1), t1 = (i + 1) / (pts.length - 1)
      pushSeg(pts[i], pts[i + 1], ca.clone().lerp(cb, t0), ca.clone().lerp(cb, t1), !!l.hot)
    }
  }
  if (lp.length) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(lc, 3))
    group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })))
  }
  if (hp.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3))
    const m = new THREE.LineBasicMaterial({ color: '#bfe6ff', transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false })
    group.add(new THREE.LineSegments(g, m))
    anim.push((t) => { m.opacity = 0.65 + 0.35 * Math.sin(t * 4) })
  }

  // 節點
  const small = sc.nodes.filter((n) => (n.style === 'ball' || n.style === 'dot') && n.r > 0.05)
  if (small.length) {
    const mat = new THREE.MeshLambertMaterial({ emissive: '#0a1030' })
    const im = new THREE.InstancedMesh(S.sphere, mat, small.length)
    im.userData.sharedGeo = true
    const m4 = new THREE.Matrix4()
    small.forEach((n, i) => {
      m4.makeScale(n.r, n.r, n.r).setPosition(...n.p)
      im.setMatrixAt(i, m4)
      tmpC.set(nodeColor(n, alarm)).multiplyScalar(0.25 + 0.95 * n.vis)
      im.setColorAt(i, tmpC)
    })
    group.add(im)
  }
  for (const n of sc.nodes) {
    const col = nodeColor(n, alarm)
    const pos = new THREE.Vector3(...n.p)
    if (n.style === 'sun') {
      const g = new THREE.Group(); g.position.copy(pos)
      const core = new THREE.Mesh(S.sphere, new THREE.MeshBasicMaterial({ color: '#fff4c4' })); core.scale.setScalar(n.r * GLOW); g.add(core)
      const shell = new THREE.LineSegments(S.globe, new THREE.LineBasicMaterial({ color: '#ffae2b', transparent: true, opacity: 0.85 }))
      shell.scale.setScalar(n.r * 1.32); g.add(shell)
      g.add(sprite(S.glow, '#ffb347', n.r * 5.5 * GLOW, 0.7))
      g.add(sprite(S.glow, '#ff7a1a', n.r * 11 * GLOW, 0.18))
      const moons = [0, 1, 2].map((k) => {
        const m = new THREE.Mesh(S.sphere, new THREE.MeshBasicMaterial({ color: k === 1 ? '#ffd9b0' : '#ff8a3d' }))
        m.scale.setScalar(n.r * (k === 1 ? 0.2 : 0.11) * GLOW); g.add(m)
        m.add(sprite(S.glow, '#ff8a3d', 6, 0.7)) // 子物件跟著衛星一起縮
        return m
      })
      anim.push((t) => {
        shell.rotation.y = t * 0.15
        moons.forEach((m, k) => { const a = t * (0.5 + k * 0.23) + k * 2.1, R = n.r * (1.75 + k * 0.28); m.position.set(Math.cos(a) * R, Math.sin(a * 0.7) * n.r * 0.25, Math.sin(a) * R) })
      })
      group.add(g)
    } else if (n.style === 'globe') {
      const g = new THREE.Group(); g.position.copy(pos)
      // 球體本身維持星系藍（斷線才轉紅），狀態用外框環表示，避免整片黃紅搶過中心恆星
      const hcol = col
      const col2 = alarm ? col : n.health === 'off' ? GCOL.off : n.health === 'none' ? GCOL.none : GCOL.normal
      if (!alarm && (n.health === 'warn' || n.health === 'alert')) {
        const ring = sprite(S.ring, hcol, n.r * 3 + 0.8, 0.85 * n.vis); g.add(ring)
      }
      const lines = new THREE.LineSegments(S.globe, new THREE.LineBasicMaterial({ color: col2, transparent: true, opacity: 0.9 * n.vis, blending: THREE.AdditiveBlending, depthWrite: false }))
      lines.scale.setScalar(n.r); lines.rotation.z = 0.25; g.add(lines)
      const core = new THREE.Mesh(S.sphere, new THREE.MeshBasicMaterial({ color: col2, transparent: true, opacity: 0.14 * n.vis, depthWrite: false }))
      core.scale.setScalar(n.r * 0.97); g.add(core)
      g.add(sprite(S.glow, col2, n.r * 3.4 * GLOW, 0.32 * n.vis))
      g.add(sprite(S.glow, '#cfe0ff', n.r * 0.9 * GLOW, 0.45 * n.vis))
      const sp = 0.15 + (n.r % 1) * 0.2
      anim.push((t) => { lines.rotation.y = t * sp })
      group.add(g)
    } else if (n.health !== 'normal' && n.health !== 'none' && n.vis > 0.3 && !(alarm && !n.alarm)) {
      // 問題的小節點加一點光，背景裡也看得到
      const s = sprite(S.glow, col, n.r * 3.2 * GLOW, 0.35 * n.vis); s.position.copy(pos); group.add(s)
    }
    if (n.alarm) {
      const s = sprite(S.ring, GCOL[n.health], n.r * 3.4 + 1.2, 1); s.position.copy(pos); group.add(s)
      const ph = (n.p[0] * 7) % 6
      anim.push((t) => { (s.material as THREE.SpriteMaterial).opacity = 0.55 + 0.45 * Math.sin(t * 3 + ph) })
    }
    if (n.focus) {
      const s = sprite(S.ring, '#e0f4ff', n.r * 2.6 + 1, 0.7); s.position.copy(pos); group.add(s)
      const base = n.r * 2.6 + 1
      anim.push((t) => { const k = (t * 0.8) % 1; s.scale.setScalar(base * (1 + k * 0.8)); (s.material as THREE.SpriteMaterial).opacity = 0.7 * (1 - k) })
      const s2 = sprite(S.ring, '#e0f4ff', base, 0.55); s2.position.copy(pos); group.add(s2)
    }
    if (n.label3d && n.vis > 0.3) group.add(label(n.label, n.label3d, [n.p[0], n.p[1] + n.r * (n.style === 'sun' ? 1.9 : 1.25) + 0.6, n.p[2]], n.vis, n.health !== 'normal' && n.health !== 'none' && n.style !== 'sun' ? GCOL[n.health] : undefined))
  }
  return { group, anim, nodes: sc.nodes }
}

function sprite(tex: THREE.Texture, color: string, size: number, opacity: number) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }))
  s.scale.setScalar(size)
  return s
}
function label(text: string, size: 'lg' | 'md' | 'sm' | 'ring', p: V3, vis: number, color?: string) {
  const el = document.createElement('div')
  el.className = 'gx-label gx-' + size
  el.textContent = text
  el.style.opacity = String(Math.min(1, 0.35 + vis))
  if (color) el.style.color = color
  const o = new CSS2DObject(el)
  o.position.set(...p)
  o.center.set(0.5, 1)
  return o
}
function disposeGroup(g: THREE.Object3D) {
  g.traverse((o) => {
    if (o instanceof CSS2DObject) o.element.remove()
    const anyO = o as THREE.Mesh
    if (anyO.geometry && !Object.values(getShared()).includes(anyO.geometry as never)) anyO.geometry.dispose()
    const m = anyO.material as THREE.Material | THREE.Material[] | undefined
    if (m) (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose())
  })
}

/* ---------- 鏡頭預設方向 ---------- */
const VIEW_DIR: Record<GalaxyMode, V3> = { panorama: [0, 0.5, 1], alarm: [0, 0.62, 1], explore: [0, 0.3, 1], top: [0, 1, 0.02] }

export function Galaxy3D({ sel, mode, onPick, onHover, hoverCity }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const eng = useRef<Engine | null>(null)
  const [page, setPage] = useState(0)
  const [spin, setSpin] = useState(true)
  useEffect(() => setPage(0), [sel.dcuId])

  const scene = useMemo(() => (mode === 'explore' || mode === 'top' ? buildExplore(sel, page) : buildPanorama(sel, mode === 'alarm')),
    [mode, sel, page])

  // 初始化 three（只做一次）
  useEffect(() => {
    const e = createEngine(wrapRef.current!)
    eng.current = e
    return () => { e.destroy(); eng.current = null }
  }, [])

  // 互動回呼用最新的 props
  const cb = useRef({ onPick, onHover }); cb.current = { onPick, onHover }
  useEffect(() => { if (eng.current) eng.current.handlers = { pick: (n) => n.pick && cb.current.onPick(n.pick), hover: (h) => cb.current.onHover(h) } }, [])

  // 場景重建＋鏡頭移動
  const lastMode = useRef<GalaxyMode | null>(null)
  useEffect(() => {
    const e = eng.current; if (!e) return
    e.setContent(buildContent(scene, mode === 'alarm'))
    const resetDir = lastMode.current !== mode
    lastMode.current = mode
    e.flyTo(scene.focus, scene.dist * (mode === 'top' ? 1.15 : 1), resetDir ? VIEW_DIR[mode] : mode !== 'top' && scene.dir ? scene.dir : null)
  }, [scene, mode])
  useEffect(() => {
    const n = hoverCity ? scene.nodes.find((x) => x.id === 'c:' + hoverCity && x.vis >= 0.1) : undefined
    eng.current?.setHighlight(n ? n.p : null, n ? n.r : 0)
  }, [hoverCity, scene])
  useEffect(() => { if (eng.current) eng.current.controls.autoRotate = spin && mode !== 'top' && !sel.district && !sel.dcuId }, [spin, mode, sel.district, sel.dcuId])

  const alarmItems = useMemo(() => {
    if (mode !== 'alarm') return []
    const order = { city: 0, office: 1, district: 2, dcu: 3, meter: 4, root: 5 }
    return scene.nodes.filter((n) => n.alarm).sort((a, b) => order[a.kind] - order[b.kind] || (a.health === 'off' ? -1 : 0) - (b.health === 'off' ? -1 : 0)).slice(0, 18)
  }, [scene, mode])

  return (
    <div className="absolute inset-0 overflow-hidden rounded-lg" style={{ background: BG }}>
      <style>{LABEL_CSS}</style>
      <div ref={wrapRef} className="absolute inset-0" />

      <SearchBox onPick={onPick} />

      {mode === 'alarm' && alarmItems.length > 0 && (
        <div className="absolute left-1/2 -translate-x-1/2 top-[58px] flex flex-wrap justify-center gap-x-3 gap-y-2 px-4 py-2 rounded-md max-w-[72%]" style={{ background: 'rgba(10,6,16,.78)', border: '1px solid rgba(255,79,163,.35)' }}>
          {alarmItems.map((n) => (
            <button key={n.id} onClick={() => n.pick && onPick(n.pick)} className="flex flex-col items-center gap-1 shrink-0 min-w-[46px]" title={n.info.join('\n')}>
              <i className="w-3 h-3 rounded-full cc-blink" style={{ background: GCOL[n.health], boxShadow: `0 0 10px ${GCOL[n.health]}` }} />
              <span className="text-[10.5px] whitespace-nowrap" style={{ color: CC.text }}>{n.kind === 'office' ? `${n.id.split(':')[1].slice(0, 2)}・${n.label}` : n.label}</span>
            </button>
          ))}
        </div>
      )}

      {scene.pager && (
        <div className="absolute right-3 top-3 flex items-center gap-2 h-9 px-3 rounded-md text-[12px]" style={{ background: 'rgba(4,10,23,.85)', border: `1px solid ${CC.line}` }}>
          <span style={{ color: CC.sub }}>收容電表</span>
          <button disabled={scene.pager.page <= 0} onClick={() => setPage(scene.pager!.page - 1)} className="disabled:opacity-30"><ChevronLeft size={15} /></button>
          <span className="cc-num"><b>{scene.pager.page + 1}</b> / {scene.pager.pages}</span>
          <button disabled={scene.pager.page >= scene.pager.pages - 1} onClick={() => setPage(scene.pager!.page + 1)} className="disabled:opacity-30"><ChevronRight size={15} /></button>
          <span className="cc-num" style={{ color: CC.sub }}>共 {scene.pager.total}</span>
        </div>
      )}

      <div className="absolute right-3 flex flex-col gap-1.5" style={{ top: scene.pager ? 52 : 12 }}>
        <IconBtn on={spin} onClick={() => setSpin((s) => !s)} title={spin ? '停止自轉' : '自動旋轉'}><RotateCw size={15} /></IconBtn>
        <IconBtn onClick={() => eng.current?.flyTo(scene.focus, scene.dist * (mode === 'top' ? 1.15 : 1), VIEW_DIR[mode])} title="回到預設視角"><Crosshair size={15} /></IconBtn>
      </div>
    </div>
  )
}

function IconBtn({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title: string; children: React.ReactNode }) {
  return (
    <button onClick={onClick} title={title} className="h-8 w-8 grid place-items-center rounded-md"
      style={{ background: on ? 'rgba(56,189,248,.22)' : 'rgba(4,10,23,.85)', border: `1px solid ${on ? CC.lineStrong : CC.line}`, color: on ? '#fff' : CC.sub }}>
      {children}
    </button>
  )
}

/* ---------- 查詢 ---------- */
interface Hit { key: string; kind: string; text: string; sub: string; pick: Partial<Selection> }
export function SearchBox({ onPick, className = 'absolute left-3 top-3 w-[260px]' }: { onPick: (p: Partial<Selection>) => void; className?: string }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const hits = useMemo((): Hit[] => {
    const s = q.trim().toLowerCase()
    if (!s) return []
    const out: Hit[] = []
    for (const c of cityStats()) if (c.dcuTotal && c.name.includes(s)) out.push({ key: 'c' + c.name, kind: '縣市', text: c.name, sub: `${c.dcuTotal} 台 DCU`, pick: { city: c.name, office: null, district: null, dcuId: null, meterId: null } })
    const offs = new Map<string, Map<string, number>>()
    const dists = new Map<string, number>()
    for (const d of DCUS) {
      let m = offs.get(d.officeCode); if (!m) offs.set(d.officeCode, (m = new Map())); m.set(d.city, (m.get(d.city) ?? 0) + 1)
      dists.set(d.city + ':' + d.district, (dists.get(d.city + ':' + d.district) ?? 0) + 1)
    }
    for (const [code, m] of offs) {
      const lab = officeLabel(code)
      if (!lab.toLowerCase().includes(s) && code !== s) continue
      const city = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]
      out.push({ key: 'o' + code, kind: '區處', text: lab, sub: [...m.keys()].join('、'), pick: { city, office: code, district: null, dcuId: null, meterId: null } })
    }
    for (const [k, n] of dists) {
      const [city, district] = k.split(':')
      if (district.includes(s) || (city + district).includes(s)) out.push({ key: 'x' + k, kind: '行政區', text: city + district, sub: `${n} 台 DCU`, pick: { city, district, office: null, dcuId: null, meterId: null } })
      if (out.length > 12) break
    }
    let nd = 0
    for (const d of DCUS) {
      if (!d.id.toLowerCase().includes(s)) continue
      out.push({ key: 'd' + d.id, kind: 'DCU', text: d.id, sub: d.city + d.district, pick: { city: d.city, office: d.officeCode, district: d.district, dcuId: d.id, meterId: null } })
      if (++nd >= 6) break
    }
    if (s.length >= 4) {
      let nm = 0
      for (const m of METERS) {
        if (!m.id.toLowerCase().includes(s)) continue
        const d = dcuById.get(m.expectedDcuId)
        out.push({ key: 'm' + m.id, kind: '電表', text: m.id, sub: `白名單 ${m.expectedDcuId}`, pick: { city: m.city, office: d?.officeCode ?? null, district: d?.district ?? m.district, dcuId: m.expectedDcuId, meterId: m.id } })
        if (++nm >= 6) break
      }
    }
    return out.slice(0, 14)
  }, [q])
  return (
    <div className={className}>
      <div className="flex items-center gap-2 h-9 px-3 rounded-md" style={{ background: CC.tip, border: `1px solid ${CC.line}` }}>
        <Search size={14} style={{ color: CC.accent }} />
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) { onPick(hits[0].pick); setOpen(false) } }}
          placeholder="查詢縣市、區處、行政區、DCU、電表" className="flex-1 min-w-0 bg-transparent outline-none text-[12.5px]" style={{ color: CC.text }} />
      </div>
      {open && hits.length > 0 && (
        <div className="mt-1 rounded-md py-1 cc-scroll max-h-[320px] overflow-y-auto" style={{ background: CC.tip, border: `1px solid ${CC.line}` }}>
          {hits.map((h) => (
            <button key={h.key} onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(h.pick); setOpen(false) }} className="w-full flex items-center gap-2 px-3 h-8 text-left text-[12.5px] hover:bg-sky-400/10">
              <span className="text-[10.5px] w-10 shrink-0" style={{ color: CC.accent }}>{h.kind}</span>
              <span className="truncate whitespace-nowrap">{h.text}</span>
              <span className="ml-auto text-[11px] truncate whitespace-nowrap" style={{ color: CC.sub }}>{h.sub}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const LABEL_CSS = `
.gx-label { pointer-events: none; white-space: nowrap; color: #dfe8ff; text-shadow: 0 0 6px rgba(0,0,0,.9), 0 0 2px #000; font-family: 'Noto Sans TC', sans-serif; }
.gx-lg { font-size: 15px; font-weight: 700; letter-spacing: 1px; color: #fff3cf; }
.gx-md { font-size: 12px; font-weight: 500; }
.gx-sm { font-size: 10.5px; color: #b8c6ec; }
.gx-ring { font-size: 10.5px; color: #8796c9; letter-spacing: 1px; }
`

/* =====================================================================
 * three.js 引擎
 * ===================================================================== */
interface Engine {
  controls: OrbitControls
  handlers: { pick: (n: GNode) => void; hover: (h: HoverInfo | null) => void }
  setContent: (b: Built) => void
  setHighlight: (p: V3 | null, r: number) => void
  flyTo: (target: V3, dist: number, dir: V3 | null) => void
  destroy: () => void
}

function createEngine(host: HTMLDivElement): Engine {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setClearColor(BG)
  host.appendChild(renderer.domElement)
  const labels = new CSS2DRenderer()
  Object.assign(labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' })
  host.appendChild(labels.domElement)

  const scene = new THREE.Scene()
  scene.fog = new THREE.FogExp2(BG, 0.0021)
  const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 3000)
  camera.position.set(0, 120, 240)
  scene.add(new THREE.AmbientLight('#7f8cff', 1.1))
  const sunLight = new THREE.PointLight('#ffe0a0', 3, 0, 0); scene.add(sunLight)
  const fill = new THREE.DirectionalLight('#6d8bff', 1.2); fill.position.set(-1, 2, 1.5); scene.add(fill)

  // 背景星塵
  {
    const r = Math.random, pts: number[] = []
    for (let i = 0; i < 1800; i++) { const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(500 + r() * 700); pts.push(v.x, v.y, v.z) }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: '#5a6aa8', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0.6, fog: false })))
  }

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.08
  controls.autoRotate = true; controls.autoRotateSpeed = 0.35
  controls.minDistance = 8; controls.maxDistance = 700

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.62, 0.5, 0.28)
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  let content: Built | null = null
  // 外部指定的高亮環（台灣小地圖滑過時）
  const S0 = getShared()
  const hl = new THREE.Group(); hl.visible = false; scene.add(hl)
  const hlRing = sprite(S0.ring, '#ffffff', 1, 1), hlGlow = sprite(S0.glow, '#9fd0ff', 1, 0.8)
  hl.add(hlGlow, hlRing)
  let hlR = 1
  let tween: { t0: number; fromT: THREE.Vector3; toT: THREE.Vector3; fromP: THREE.Vector3; toP: THREE.Vector3 } | null = null

  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1
    renderer.setSize(w, h); composer.setSize(w, h); labels.setSize(w, h); bloom.resolution.set(w, h)
    camera.aspect = w / h; camera.updateProjectionMatrix()
  }
  const ro = new ResizeObserver(resize); ro.observe(host); resize()

  // 螢幕空間挑選
  const v = new THREE.Vector3()
  let hovered: GNode | null = null
  const pickAt = (cx: number, cy: number): GNode | null => {
    if (!content) return null
    const rect = renderer.domElement.getBoundingClientRect()
    const x = cx - rect.left, y = cy - rect.top
    const f = rect.height / 2 / Math.tan((camera.fov * Math.PI) / 360)
    let best: GNode | null = null, bestScore = Infinity
    for (const n of content.nodes) {
      if (n.vis < 0.15 || n.r < 0.05) continue
      v.set(...n.p)
      const d = v.distanceTo(camera.position)
      v.project(camera)
      if (v.z > 1) continue
      const sx = (v.x + 1) / 2 * rect.width, sy = (1 - v.y) / 2 * rect.height
      const rad = Math.max(7, (n.r * (n.style === 'sun' ? 1.3 : 1) * f) / d + 3)
      const dd = Math.hypot(sx - x, sy - y)
      if (dd <= rad && dd / rad < bestScore) { bestScore = dd / rad; best = n }
    }
    return best
  }
  let down: { x: number; y: number } | null = null
  const onMove = (e: PointerEvent) => {
    const n = pickAt(e.clientX, e.clientY)
    hovered = n
    renderer.domElement.style.cursor = n?.pick ? 'pointer' : 'grab'
    eng.handlers.hover(n ? { x: e.clientX, y: e.clientY, title: n.label, lines: n.info, color: n.style === 'sun' ? SUN : GCOL[n.health] } : null)
  }
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY } }
  const onUp = (e: PointerEvent) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) { const n = pickAt(e.clientX, e.clientY); if (n?.pick) eng.handlers.pick(n) }
    down = null
  }
  const onLeave = () => { hovered = null; eng.handlers.hover(null) }
  renderer.domElement.addEventListener('pointermove', onMove)
  renderer.domElement.addEventListener('pointerdown', onDown)
  renderer.domElement.addEventListener('pointerup', onUp)
  renderer.domElement.addEventListener('pointerleave', onLeave)

  const clock = new THREE.Clock()
  let raf = 0
  const loop = () => {
    raf = requestAnimationFrame(loop)
    const t = clock.getElapsedTime()
    if (tween) {
      const k = Math.min(1, (performance.now() - tween.t0) / 1100), e = 1 - Math.pow(1 - k, 3)
      controls.target.lerpVectors(tween.fromT, tween.toT, e)
      camera.position.lerpVectors(tween.fromP, tween.toP, e)
      if (k >= 1) tween = null
    }
    content?.anim.forEach((f) => f(t))
    if (hl.visible) { const k = (t * 1.2) % 1; hlRing.scale.setScalar(hlR * (2.6 + k * 1.6)); (hlRing.material as THREE.SpriteMaterial).opacity = 1 - k; hlGlow.scale.setScalar(hlR * 5 * GLOW) }
    controls.update()
    composer.render()
    labels.render(scene, camera)
  }
  loop()
  void hovered

  const eng: Engine = {
    controls,
    handlers: { pick: () => {}, hover: () => {} },
    setContent(b) {
      if (content) { scene.remove(content.group); disposeGroup(content.group) }
      content = b; scene.add(b.group)
      const sun = b.nodes.find((n) => n.style === 'sun'); if (sun) sunLight.position.set(...sun.p)
    },
    setHighlight(p, r) {
      hl.visible = !!p
      if (p) { hl.position.set(...p); hlR = Math.max(r, 1.5) }
    },
    flyTo(target, dist, dir) {
      const toT = new THREE.Vector3(...target)
      const d = dir ? new THREE.Vector3(...dir).normalize() : camera.position.clone().sub(controls.target).normalize()
      tween = { t0: performance.now(), fromT: controls.target.clone(), toT, fromP: camera.position.clone(), toP: toT.clone().add(d.multiplyScalar(dist)) }
    },
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose()
      if (content) disposeGroup(content.group)
      renderer.dispose(); composer.dispose()
      host.innerHTML = ''
    },
  }
  return eng
}
