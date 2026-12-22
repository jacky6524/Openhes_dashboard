/**
 * 操作版・探索樹（淺色）—— 參考「圖數據可視化」白底維運工具的做法：
 *
 *   - 節點安靜：淡藍空心圓，狀態只用灰階深淺（越深越差），不搶戲
 *   - 連線說話：顏色＝下一層的連線率分級，線寬＝涵蓋電表數，有斷線／異常時線段中央打紅點
 *   - 由上而下的分層樹：全台 → 縣市 → 區處 → DCU → 電表，只有選中的節點往下展開；
 *     同層節點太多時分頁，依狀態由差到好排序
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { DCUS, cityStats, metersExpectedAll } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import { dcuHealth, meterHealth, officeLabel, officesOfCity, type Health, type Selection } from '@/data/commandCenter'
import { CC, RADIAL_COLORS, STATUS, STATUS_TEXT } from './ccTheme'
import { AI_DIM, aiLit, useAiFocus } from './aiFocus'
import type { HoverInfo } from './types'

interface Props {
  sel: Selection
  onPick: (patch: Partial<Selection>) => void
  onHover: (h: HoverInfo | null) => void
  hoverCity?: string | null
}

/** 連線顏色分級（白底維運慣例：綠／黃／紅／暗紅） */
export const TIER: Record<Health, string> = { normal: STATUS.green, warn: STATUS.yellow, alert: STATUS.red, off: STATUS.red, none: '#cbd5e1' }
export const TIER_LABEL: [Health, string][] = [['normal', '≥ 97%'], ['warn', '90–97%'], ['alert', '< 90%'], ['off', '斷線']]
/** 節點灰階：狀態越差越深 */
const NODE_FILL: Record<Health, string> = { normal: '#eaf1ff', warn: '#cfd5de', alert: '#8e97a6', off: '#3f4654', none: '#f8fafc' }
const NODE_STROKE: Record<Health, string> = { normal: '#8fb0f0', warn: '#9aa3b1', alert: '#6b7484', off: '#2b313c', none: '#cbd5e1' }

interface TNode { key: string; label: string; sub: string; health: Health; rate: number; meters: number; pick: Partial<Selection>; info: string[] }
interface TRow { title: string; nodes: TNode[]; selected: string | null; r: number }

const rateHealth = (r: number): Health => (r >= 0.97 ? 'normal' : r >= 0.9 ? 'warn' : 'alert')
const HR: Record<Health, number> = { off: 0, alert: 1, warn: 2, normal: 3, none: 4 }
const worst = (a: TNode, b: TNode) => HR[a.health] - HR[b.health] || a.rate - b.rate

function metersOf(ids: string[]) { let t = 0; for (const id of ids) t += dcuStat(id).total; return t }

export function OpsTree({ sel, onPick, onHover, hoverCity }: Props) {
  const aiFocus = useAiFocus((s) => s.focus)
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 1000, h: 700 })
  useLayoutEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  /** 手動翻頁：key＝該列的父節點，換父節點就回到自動頁 */
  const [pages, setPages] = useState<Record<number, { parent: string; page: number }>>({})

  const rows = useMemo((): TRow[] => {
    const out: TRow[] = []
    const all = DCUS.length, on = DCUS.filter((d) => d.online).length
    out.push({ title: '全台', selected: 'root', r: 18, nodes: [{
      key: 'root', label: '全台', sub: `${all} 台 DCU`, health: rateHealth(all ? on / all : 1), rate: all ? (on / all) * 100 : 0,
      meters: 0, pick: { city: null, office: null, district: null, dcuId: null, meterId: null }, info: [`DCU ${all} 台・連線率 ${(all ? (on / all) * 100 : 0).toFixed(1)}%`] }] })

    const cities = cityStats().filter((c) => c.dcuTotal > 0)
    out.push({ title: `縣市 ${cities.length}`, selected: sel.city, r: 14, nodes: cities.map((c) => ({
      key: c.name, label: c.name, sub: `${(c.onlineRate * 100).toFixed(1)}%`, health: c.severity, rate: c.onlineRate * 100,
      meters: metersOf(DCUS.filter((d) => d.city === c.name).map((d) => d.id)),
      pick: { city: c.name, office: null, district: null, dcuId: null, meterId: null },
      info: [`DCU ${c.dcuTotal} 台・斷線 ${c.dcuTotal - c.dcuOnline}`, `DCU 連線率 ${(c.onlineRate * 100).toFixed(1)}%`] })) })
    if (!sel.city) return out

    const offices = officesOfCity(sel.city).filter((o) => !sel.district || o.dcus.some((d) => d.district === sel.district))
    const office = sel.office ?? (offices.length === 1 ? offices[0].code : null)
    out.push({ title: `區處 ${offices.length}`, selected: office, r: 13, nodes: offices.map((o) => {
      const r = o.dcus.filter((d) => d.online).length / o.dcus.length
      return { key: o.code, label: officeLabel(o.code), sub: `${(r * 100).toFixed(1)}%`, health: rateHealth(r), rate: r * 100, meters: metersOf(o.dcus.map((d) => d.id)),
        pick: { office: o.code, dcuId: null, meterId: null }, info: [`${sel.city}・DCU ${o.dcus.length} 台`, `DCU 連線率 ${(r * 100).toFixed(1)}%`] }
    }) })
    const chosenOffice = offices.find((o) => o.code === office)
    if (!chosenOffice) return out
    const ds = chosenOffice.dcus.filter((d) => !sel.district || d.district === sel.district)
    out.push({ title: `DCU ${ds.length}${sel.district ? `・${sel.district}` : ''}`, selected: sel.dcuId, r: 10, nodes: ds.map((d) => {
      const s = dcuStat(d.id), h = dcuHealth(d)
      return { key: d.id, label: d.id, sub: d.online ? `${s.connectRate.toFixed(1)}%` : '斷線', health: h, rate: d.online ? s.connectRate : 0, meters: s.total,
        pick: { office: chosenOffice.code, district: d.district, dcuId: d.id, meterId: null },
        info: [`${d.city}${d.district}`, d.online ? `電表連線率 ${s.connectRate.toFixed(1)}%（${s.online}/${s.total}）` : `斷線，最後連線 ${d.lastSeen.replace(/-/g, '/')}`] }
    }).sort(worst) })
    if (!sel.dcuId) return out

    const ms = metersExpectedAll(sel.dcuId)
    out.push({ title: `電表 ${ms.length}`, selected: sel.meterId, r: 7, nodes: ms.map((m) => {
      const h = meterHealth(m)
      return { key: m.id, label: m.id.slice(-6), sub: h === 'normal' ? '連線' : h === 'warn' ? '歸屬錯誤' : h === 'off' ? '斷線' : '停用', health: h, rate: m.online ? 100 : 0, meters: 1,
        pick: { meterId: m.id },
        info: [m.id, m.disabled ? '停用' : m.online ? '連線' : `斷線，最後連線 ${m.last.replace(/-/g, '/')}`, m.dcuId !== m.expectedDcuId ? `歸屬錯誤：實際掛在 ${m.dcuId}` : `收容 DCU ${m.dcuId}`] }
    }).sort(worst) })
    return out
  }, [sel])

  const { w, h } = size
  const padX = Math.min(132, w * 0.26), padTop = 40, padBottom = 66
  const rowH = Math.min(150, (h - padTop - padBottom) / Math.max(rows.length - 1, 1))
  const usableW = w - padX - 20

  // 每列分頁：節點間距至少 64px（電表 58px），選中的一定在當頁
  const laid = rows.map((row, i) => {
    const gap = i === 4 ? 58 : 66
    const per = Math.max(3, Math.floor(usableW / gap))
    const pages = Math.max(1, Math.ceil(row.nodes.length / per))
    const parentKey = i > 0 ? rows[i - 1].selected ?? '' : ''
    const manual = pagesState(i)
    let page = 0
    if (manual && manual.parent === parentKey) page = Math.min(manual.page, pages - 1)
    else if (row.selected) { const k = row.nodes.findIndex((n) => n.key === row.selected); if (k >= 0) page = Math.floor(k / per) }
    const shown = row.nodes.slice(page * per, page * per + per)
    const step = usableW / Math.max(shown.length, 1)
    const y = padTop + i * rowH
    const xs = shown.map((_, k) => padX + step * (k + 0.5))
    return { row, shown, xs, y, page, pages, parentKey }
  })
  function pagesState(i: number) { return pages[i] }

  const xOf = (li: number, key: string | null) => {
    const L = laid[li]; if (!key) return null
    const k = L.shown.findIndex((n) => n.key === key)
    return k >= 0 ? L.xs[k] : null
  }

  const ai = aiLit(aiFocus, laid.flatMap((L) => L.shown))
  return (
    <div ref={ref} className="absolute inset-0">
      <svg width={w} height={h} style={{ display: 'block' }}>
        {/* 列標題與分隔線 */}
        {laid.map((L, i) => (
          <g key={'h' + i}>
            <line x1={padX - 10} x2={w - 20} y1={L.y} y2={L.y} stroke={CC.line} />
            <text x={16} y={L.y + 4} fill={CC.sub} fontSize={12} fontWeight={600}>{L.row.title}</text>
          </g>
        ))}

        {/* 連線：只從每列選中的節點往下一列展開 */}
        {laid.slice(1).map((L, j) => {
          const P = laid[j]
          const px = xOf(j, P.row.selected)
          if (px == null) return null
          const maxM = Math.max(1, ...L.shown.map((n) => n.meters))
          return (
            <g key={'l' + j}>
              {L.shown.map((n, k) => {
                const x = L.xs[k], y0 = P.y + P.row.r + 32, y1 = L.y - L.row.r - 2
                const my = (y0 + y1) / 2
                const d = `M${px},${y0} L${x},${y1}`
                const wdt = n.meters > 1 ? 1 + 5 * Math.sqrt(n.meters / maxM) : 1.2
                const onPath = n.key === L.row.selected
                const problem = n.health === 'off' || n.health === 'alert'
                const cx = (px + x) / 2
                return (
                  <g key={n.key} opacity={ai && !onPath && !ai.has(n.key) ? AI_DIM : 1}>
                    {k === 0 && <line x1={px} x2={px} y1={P.y + P.row.r + 30} y2={y0} stroke={CC.lineMid} />}
                    <path d={d} fill="none" stroke={RADIAL_COLORS[n.health]} strokeWidth={wdt} strokeOpacity={L.row.selected && !onPath ? 0.35 : 0.85} />
                    {onPath && <path d={d} fill="none" stroke="#1d4ed8" strokeWidth={2} className="cc-dash" />}
                    {problem && <circle cx={cx} cy={my} r={3.6} fill="#ef4444" stroke="#fff" strokeWidth={1.2} />}
                  </g>
                )
              })}
            </g>
          )
        })}

        {/* 節點 */}
        {laid.map((L, i) => L.shown.map((n, k) => {
          const x = L.xs[k], on = n.key === L.row.selected
          const hot = i === 1 && n.key === hoverCity
          const dim = !!L.row.selected && !on && !hot && i < laid.length - 1
          return (
            <g key={i + n.key} transform={`translate(${x},${L.y})`} style={{ cursor: 'pointer' }} opacity={ai && !on && !ai.has(n.key) ? AI_DIM : dim ? 0.55 : 1}
              onClick={() => onPick(on && i > 0 ? collapse(i) : n.pick)}
              onMouseMove={(e) => onHover({ x: e.clientX, y: e.clientY, title: n.label === n.key ? n.label : n.key, color: RADIAL_COLORS[n.health], lines: n.info })}
              onMouseLeave={() => onHover(null)}>
              {on && <circle r={L.row.r + 5} fill="none" stroke="#2563eb" strokeWidth={2} />}
              {hot && <circle r={L.row.r + 4} fill="none" stroke={CC.accent} strokeWidth={2} />}
              <circle r={L.row.r} fill={on ? '#2563eb' : NODE_FILL[n.health]} stroke={on ? '#1d4ed8' : NODE_STROKE[n.health]} strokeWidth={1.4}
                strokeDasharray={n.health === 'none' ? '3 2' : undefined} />
              <text y={L.row.r + 14} textAnchor="middle" fontSize={i === 4 ? 10 : 11.5} fill={CC.text} fontWeight={on ? 700 : 400}>{n.label}</text>
              <text y={L.row.r + 27} textAnchor="middle" fontSize={10} fill={STATUS_TEXT[n.health]} className="cc-num">{n.sub}</text>
            </g>
          )
        }))}
      </svg>

      {/* 分頁 */}
      {laid.map((L, i) => L.pages > 1 && (
        <div key={'p' + i} className="absolute flex items-center gap-1 text-[11px]" style={{ left: 14, top: L.y + 12, color: CC.sub }}>
          <button className="h-5 w-5 grid place-items-center rounded border disabled:opacity-30" style={{ borderColor: CC.line }} disabled={L.page <= 0}
            onClick={() => setPages((p) => ({ ...p, [i]: { parent: L.parentKey, page: L.page - 1 } }))}><ChevronLeft size={12} /></button>
          <span className="cc-num w-9 text-center">{L.page + 1}/{L.pages}</span>
          <button className="h-5 w-5 grid place-items-center rounded border disabled:opacity-30" style={{ borderColor: CC.line }} disabled={L.page >= L.pages - 1}
            onClick={() => setPages((p) => ({ ...p, [i]: { parent: L.parentKey, page: L.page + 1 } }))}><ChevronRight size={12} /></button>
        </div>
      ))}

      {sel.district && (
        <button onClick={() => onPick({ district: null, dcuId: null, meterId: null })} className="absolute right-3 top-3 h-8 px-3 rounded-md flex items-center gap-1.5 text-[12px] border"
          style={{ borderColor: CC.line, color: CC.text, background: '#fff' }}>
          行政區：{sel.district}<X size={13} />
        </button>
      )}

    </div>
  )
}

export function OpsTreeLegend() {
  return (
    <div className="ops-legend-list">
      <div className="grid grid-cols-2 gap-1 mb-2">
        {TIER_LABEL.map(([k, t]) => <span key={k} className="flex items-center gap-1"><i className="inline-block w-4 h-[3px] rounded" style={{ background: RADIAL_COLORS[k] }} />{t}</span>)}
      </div>
      <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full" style={{ background: '#ef4444' }} />線上紅點＝異常／斷線</span>
      <p>線寬＝涵蓋電表數</p>
      <span className="flex items-center gap-1"><i className="inline-block w-3 h-3 rounded-full border" style={{ background: NODE_FILL.normal, borderColor: NODE_STROKE.normal }} />→<i className="inline-block w-3 h-3 rounded-full" style={{ background: NODE_FILL.off }} />節點越深越差</span>
    </div>
  )
}

/** 再點一次已選節點：收合回上一層 */
function collapse(level: number): Partial<Selection> {
  if (level === 1) return { city: null, office: null, district: null, dcuId: null, meterId: null }
  if (level === 2) return { office: null, district: null, dcuId: null, meterId: null }
  if (level === 3) return { dcuId: null, meterId: null }
  return { meterId: null }
}
