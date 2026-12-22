/**
 * 戰情室・拓撲視角 —— 四欄由左而右：縣市 → 區處 → DCU → 電表，
 * 以曲線連出上下層關係；選取路徑高亮並以流動虛線表示。
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Dcu, Meter } from '@/data/dcuFleet'
import { byWorst, cityRows, dcuRows, meterHealth, officeName, officesOfCity, type RankRow, type Selection } from '@/data/commandCenter'
import { CC, HC, RADIAL_COLORS, SHOWCASE_COLORS } from './ccTheme'
import { AI_DIM, aiLit, useAiFocus } from './aiFocus'
import type { HoverInfo } from './types'

interface Props {
  sel: Selection
  dcus: Dcu[]
  meters: Meter[]
  onPick: (patch: Partial<Selection>) => void
  onHover: (h: HoverInfo | null) => void
  showcase?: boolean
  ops?: boolean
  hoverCity?: string | null
}

const MAX_DCU_ROWS = 26
const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const mx = (x1 + x2) / 2
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`
}

export function TopologyView({ sel, dcus, meters, onPick, onHover, showcase = false, ops = false, hoverCity }: Props) {
  const aiFocus = useAiFocus((s) => s.focus)
  const palette = ops ? RADIAL_COLORS : showcase ? SHOWCASE_COLORS : HC
  const edge = ops || showcase ? (x1: number, y1: number, x2: number, y2: number) => `M${x1},${y1} L${x2},${y2}` : curve
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 1000, h: 700 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const { w, h } = size
  const top = 56, bottom = h - 56
  const colW = Math.min(180, w * 0.19)
  const xs = [24, w * 0.3, w * 0.55, w * 0.8 - 10]

  const cities = useMemo(() => cityRows(), [])
  // 縣市 ↔ 區處 是多對多（台北、新北各有兩個區處；北北、北南又同時跨台北新北）
  const { offices, cityOffices } = useMemo(() => {
    const byCode = new Map<string, { code: string; name: string; cities: string[]; dcu: number }>()
    const cityOffices = new Map<string, string[]>()
    for (const c of cities) {
      const os = officesOfCity(c.name)
      cityOffices.set(c.name, os.map((o) => o.code))
      for (const o of os) {
        const e = byCode.get(o.code) ?? { code: o.code, name: officeName(o.code), cities: [], dcu: 0 }
        e.cities.push(c.name); e.dcu += o.dcus.length
        byCode.set(o.code, e)
      }
    }
    return { offices: [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code)), cityOffices }
  }, [cities])
  const dcuList = useMemo(() => {
    const rows = dcuRows(dcus).sort(byWorst)
    // 選取中的 DCU 一定要在列表內
    const shown = rows.slice(0, MAX_DCU_ROWS)
    if (sel.dcuId && !shown.some((r) => r.key === sel.dcuId)) {
      const r = rows.find((x) => x.key === sel.dcuId)
      if (r) shown[shown.length - 1] = r
    }
    return { shown, more: rows.length - shown.length }
  }, [dcus, sel.dcuId])

  const rowY = (n: number, i: number) => {
    const step = Math.min(30, (bottom - top) / Math.max(n, 1))
    const total = step * n
    return top + (bottom - top - total) / 2 + step * i + step / 2
  }
  const cityY = new Map(cities.map((c, i) => [c.name, rowY(cities.length, i)]))
  const officeY = new Map(offices.map((o, i) => [o.code, rowY(offices.length, i)]))
  const dcuN = dcuList.shown.length + (dcuList.more > 0 ? 1 : 0)
  const dcuY = new Map(dcuList.shown.map((r, i) => [r.key, rowY(dcuN, i)]))
  const cityOfficeSet = new Set(sel.city ? cityOffices.get(sel.city) ?? [] : [])
  const dcuOffice = new Map(dcus.map((d) => [d.id, d.officeCode]))

  // 電表欄：點陣（選 DCU 時逐顆；否則顯示範圍內狀態比例的方格）
  const grid = useMemo(() => {
    const list = sel.dcuId ? meters : []
    const cols = 10
    const cell = Math.min(16, (w - xs[3] - 30) / cols)
    return { list, cols, cell }
  }, [meters, sel.dcuId, w])
  const gridTop = Math.max(top, (top + bottom) / 2 - (Math.ceil(grid.list.length / grid.cols) * grid.cell) / 2)
  const gridAnchorY = sel.dcuId ? gridTop + (Math.ceil(grid.list.length / grid.cols) * grid.cell) / 2 : (top + bottom) / 2

  // AI Agent 圖表點選時：其他列與電表格透明化
  const ai = aiLit(aiFocus, [...cities, ...(sel.city ? dcuList.shown : []), ...grid.list.map((m) => ({ key: m.id }))])
  const faded = (key: string) => !!ai && !ai.has(key)

  const headers = ['L1 縣市', 'L2 區處', 'L3 DCU', 'L4 電表']

  return (
    <div ref={ref} style={{ position: 'absolute', inset: 0 }}>
      <svg width={w} height={h}>
        <defs>
          <linearGradient id="cc-link" x1="0" x2="1"><stop offset="0" stopColor={CC.accent} stopOpacity=".05" /><stop offset="1" stopColor={CC.accent} stopOpacity=".35" /></linearGradient>
        </defs>
        {headers.map((t, i) => (
          <g key={t}>
            <text x={xs[i]} y={28} fill={CC.accent} fontSize={13} fontWeight={700} letterSpacing={1}>{t}</text>
            <line x1={xs[i]} x2={xs[i] + (i === 3 ? w - xs[3] - 24 : colW)} y1={38} y2={38} stroke={CC.line} />
          </g>
        ))}

        {/* 縣市 → 區處 */}
        {cities.flatMap((c) => (cityOffices.get(c.name) ?? []).map((o) => {
          const on = c.key === sel.city && (!sel.office || sel.office === o)
          return <path key={'co' + c.key + o} d={edge(xs[0] + colW, cityY.get(c.name)!, xs[1], officeY.get(o)!)} fill="none"
            stroke={on ? CC.hi : CC.lineMid} strokeWidth={on ? 2 : 1} className={on ? 'cc-dash' : undefined} />
        }))}
        {/* 區處 → DCU */}
        {sel.city && dcuList.shown.map((r) => {
          const on = r.key === sel.dcuId
          const o = dcuOffice.get(r.key)
          if (!o || !officeY.has(o)) return null
          return <path key={'od' + r.key} d={edge(xs[1] + colW, officeY.get(o)!, xs[2], dcuY.get(r.key)!)} fill="none"
            stroke={on ? CC.hi : r.health === 'off' ? 'rgba(239,68,68,.45)' : CC.lineMid} strokeWidth={on ? 2 : 1} className={on ? 'cc-dash' : undefined} />
        })}
        {/* DCU → 電表 */}
        {sel.dcuId && dcuY.has(sel.dcuId) && (
          <path d={edge(xs[2] + colW, dcuY.get(sel.dcuId)!, xs[3] - 6, gridAnchorY)} fill="none" stroke={CC.hi} strokeWidth={2} className="cc-dash" />
        )}

        {/* 欄位節點 */}
        {cities.map((c) => (
          <Row key={c.key} x={xs[0]} y={cityY.get(c.name)!} w={colW} row={c} color={palette[c.health]} fade={faded(c.key) && c.key !== sel.city} active={c.key === sel.city || c.key === hoverCity} dim={!!sel.city && c.key !== sel.city && c.key !== hoverCity}
            onClick={() => onPick({ city: c.key, office: null, district: null, dcuId: null, meterId: null })}
            onHover={(e) => onHover({ x: e.clientX, y: e.clientY, title: c.name, color: palette[c.health], lines: c.count ? [c.sub, `DCU ${c.count} 台`, `DCU 連線率 ${c.rate.toFixed(1)}%`] : ['範圍內無 DCU'] })}
            onLeave={() => onHover(null)} />
        ))}
        {offices.map((o) => {
          const on = o.code === sel.office || (!sel.office && cityOfficeSet.has(o.code))
          const city = sel.city && o.cities.includes(sel.city) ? sel.city : o.cities[0]
          return (
            <g key={o.code} transform={`translate(${xs[1]},${officeY.get(o.code)!})`} style={{ cursor: 'pointer' }}
              onClick={() => onPick({ city, office: o.code === sel.office ? null : o.code, district: null, dcuId: null, meterId: null })}
              onMouseMove={(e) => onHover({ x: e.clientX, y: e.clientY, title: `${o.name}區處(${o.code})`, lines: [`轄 ${o.cities.join('、')}`, `DCU ${o.dcu} 台`, `點選看 ${city} 的此區處 DCU`] })}
              onMouseLeave={() => onHover(null)}>
              <rect x={0} y={-11} width={colW} height={22} rx={4} fill={on ? CC.fillOn : CC.fill} stroke={on ? CC.hi : CC.line} />
              <text x={10} y={4} fill={o.dcu ? CC.text : CC.sub} fontSize={12} fontWeight={on ? 700 : 400}>{o.name}<tspan fill={CC.sub} dx={6}>({o.code})</tspan></text>
              <text x={colW - 8} y={4} fill={CC.sub} fontSize={11} textAnchor="end" className="cc-num">{o.dcu}</text>
            </g>
          )
        })}
        {sel.city ? (
          <>
            {dcuList.shown.map((r) => (
              <Row key={r.key} x={xs[2]} y={dcuY.get(r.key)!} w={colW} row={r} color={palette[r.health]} fade={faded(r.key) && r.key !== sel.dcuId} active={r.key === sel.dcuId} dim={!!sel.dcuId && r.key !== sel.dcuId}
                onClick={() => onPick({ dcuId: r.key === sel.dcuId ? null : r.key, meterId: null })}
                onHover={(e) => onHover({ x: e.clientX, y: e.clientY, title: r.name, color: palette[r.health], lines: [r.sub, r.health === 'off' ? '斷線' : `電表連線率 ${r.rate.toFixed(1)}%`, `白名單電表 ${r.count} 具`] })}
                onLeave={() => onHover(null)} />
            ))}
            {dcuList.more > 0 && <text x={xs[2] + 8} y={rowY(dcuN, dcuN - 1) + 4} fill={CC.sub} fontSize={11}>…另有 {dcuList.more} 台（依狀態由差到好排序）</text>}
          </>
        ) : <text x={xs[2]} y={(top + bottom) / 2} fill={CC.sub} fontSize={13}>點選縣市或區處展開 DCU</text>}

        {sel.dcuId ? grid.list.map((m, i) => {
          const hh = meterHealth(m)
          const x = xs[3] + (i % grid.cols) * grid.cell, y = gridTop + Math.floor(i / grid.cols) * grid.cell
          const on = m.id === sel.meterId
          return (
            <rect key={m.id} x={x} y={y} width={grid.cell - 3} height={grid.cell - 3} rx={2} fill={palette[hh]} opacity={faded(m.id) ? AI_DIM : on ? 1 : 0.8}
              stroke={on ? CC.hi : 'none'} strokeWidth={2} style={{ cursor: 'pointer' }}
              onClick={() => onPick({ meterId: on ? null : m.id })}
              onMouseMove={(e) => onHover({ x: e.clientX, y: e.clientY, title: m.id, color: palette[hh], lines: [m.disabled ? '停用' : m.online ? '連線' : '斷線', `最後連線 ${m.last.replace(/-/g, '/')}`, m.dcuId !== m.expectedDcuId ? `歸屬錯誤：實際收容 ${m.dcuId}` : `收容 DCU ${m.dcuId}`] })}
              onMouseLeave={() => onHover(null)} />
          )
        }) : <text x={xs[3]} y={(top + bottom) / 2} fill={CC.sub} fontSize={13}>點選 DCU 展開收容電表</text>}
      </svg>
    </div>
  )
}

function Row({ x, y, w, row, color: c, active, dim, fade, onClick, onHover, onLeave }: {
  x: number; y: number; w: number; row: RankRow; color: string; active: boolean; dim: boolean; fade?: boolean
  onClick: () => void; onHover: (e: React.MouseEvent) => void; onLeave: () => void
}) {
  const barW = 32 // 進度條固定寬，避免壓到名稱
  return (
    <g transform={`translate(${x},${y})`} style={{ cursor: row.count ? 'pointer' : 'default' }} opacity={fade ? AI_DIM : dim ? 0.45 : 1}
      onClick={() => row.count && onClick()} onMouseMove={onHover} onMouseLeave={onLeave}>
      <rect x={-4} y={-11} width={w + 4} height={22} rx={4} fill={active ? CC.fillOn : 'transparent'} stroke={active ? CC.hi : 'none'} />
      <circle cx={4} cy={0} r={4} fill={c} className={row.health === 'off' ? 'cc-blink' : undefined} />
      <text x={14} y={4} fill={row.count ? CC.text : CC.sub} fontSize={11.5} fontWeight={active ? 700 : 400}>{row.name}</text>
      {row.count > 0 && (
        <>
          <rect x={w - barW - 50} y={-2} width={barW} height={4} rx={2} fill={CC.track} />
          <rect x={w - barW - 50} y={-2} width={barW * Math.min(1, row.rate / 100)} height={4} rx={2} fill={c} />
          <text x={w - 2} y={4} fill={c} fontSize={11} textAnchor="end" className="cc-num">{row.rate.toFixed(1)}%</text>
        </>
      )}
    </g>
  )
}
