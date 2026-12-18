/**
 * 展示版右上：簡易台灣地圖（取代「縣市 DCU 連線率」清單）。
 * 縣市依 DCU 連線率分級上色；滑過顯示資訊並讓 3D 星系對應行星亮起，點選進入該縣市。
 * 金門、連江距本島太遠，放在左上角小框。
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { geoMercator, geoPath } from 'd3-geo'
import { countiesGeoAll, type GeoCollection } from '@/data/geo/geo'
import { cityStats } from '@/data/dcuFleet'
import { officesOfCity, officeName, type Health } from '@/data/commandCenter'
import { CC, HC, HEALTH_LABEL } from './ccTheme'
import { TIER } from './OpsTree'

interface Props {
  selected: string | null
  hovered: string | null
  onHover: (city: string | null) => void
  onPick: (city: string) => void
  /** 操作版（淺色）：改用操作版連線分級色，框線與字改深色 */
  light?: boolean
  palette?: Record<Health, string>
}

const INSET = ['金門縣', '連江縣']

export function MiniTaiwanMap({ selected, hovered, onHover, onPick, light, palette }: Props) {
  const PAL = palette ?? (light ? TIER : HC)
  const HI = light ? '#1d4ed8' : '#ffffff'
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 250, h: 360 })
  useLayoutEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const stats = useMemo(() => new Map(cityStats().map((c) => [c.name, c])), [])
  const geo = useMemo(() => countiesGeoAll(), [])
  const { w, h } = size

  const paths = useMemo(() => {
    const main: GeoCollection = { type: 'FeatureCollection', features: geo.features.filter((f) => !INSET.includes(f.properties.name)) }
    const proj = geoMercator().fitExtent([[8, 8], [w - 8, h - 8]], main as never)
    const gp = geoPath(proj)
    const out = main.features.map((f) => ({ name: f.properties.name as string, d: gp(f as never) ?? '', c: gp.centroid(f as never) }))
    // 離島小框
    const box = Math.min(58, w * 0.24)
    INSET.forEach((name, i) => {
      const f = geo.features.find((x) => x.properties.name === name)
      if (!f) return
      const x0 = 6, y0 = 6 + i * (box + 8)
      const p = geoMercator().fitExtent([[x0 + 6, y0 + 6], [x0 + box - 6, y0 + box - 6]], f as never)
      const g2 = geoPath(p)
      out.push({ name, d: g2(f as never) ?? '', c: [x0 + box / 2, y0 + box - 4] as [number, number] })
    })
    return { list: out, box }
  }, [geo, w, h])

  const healthOf = (name: string): Health => { const s = stats.get(name); return s && s.dcuTotal ? s.severity : 'none' }
  const info = hovered ?? selected
  const s = info ? stats.get(info) : undefined

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div ref={ref} className="relative flex-1 min-h-0">
        <svg width={w} height={h} style={{ display: 'block' }}>
          <defs>
            <filter id="tw-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          </defs>
          {[0, 1].map((i) => (
            <g key={i}>
              <rect x={6} y={6 + i * (paths.box + 8)} width={paths.box} height={paths.box} rx={4} fill="none" stroke={CC.line} strokeDasharray="3 3" />
            </g>
          ))}
          {paths.list.map((p) => {
            const hh = healthOf(p.name), has = hh !== 'none'
            const on = p.name === hovered, picked = p.name === selected
            return (
              <path key={p.name} data-city={p.name} d={p.d} fill={PAL[hh]} fillOpacity={on ? 0.85 : picked ? 0.7 : has ? (light ? 0.42 : 0.32) : 0.12}
                stroke={on || picked ? HI : light ? '#ffffff' : PAL[hh]} strokeOpacity={on || picked ? 1 : 0.7} strokeWidth={on || picked ? 1.6 : light ? 0.8 : 0.6}
                filter={on && !light ? 'url(#tw-glow)' : undefined}
                style={{ cursor: has ? 'pointer' : 'default', transition: 'fill-opacity .15s' }}
                onMouseEnter={() => onHover(p.name)} onMouseLeave={() => onHover(null)}
                onClick={() => has && onPick(p.name)} />
            )
          })}
          {paths.list.filter((p) => p.name === hovered || p.name === selected).map((p) => (
            <text key={'t' + p.name} x={p.c[0]} y={p.c[1]} textAnchor="middle" fontSize={11} fontWeight={700} fill={light ? '#0f172a' : '#fff'} pointerEvents="none"
              style={{ paintOrder: 'stroke', stroke: light ? 'rgba(255,255,255,.9)' : 'rgba(0,0,0,.75)', strokeWidth: 3 }}>{p.name}</text>
          ))}
        </svg>
      </div>
      <div className="mini-map-card mt-2 rounded-md px-2.5 py-2 text-[12px] min-h-[64px]" style={{ background: CC.fill, border: `1px solid ${CC.line}` }}>
        {info ? (
          <>
            <div className="flex items-center gap-2 font-bold">
              <i className="w-2 h-2 rounded-full" style={{ background: PAL[healthOf(info)] }} />{info}
              <span className="ml-auto text-[11px] font-normal" style={{ color: PAL[healthOf(info)] }}>{HEALTH_LABEL[healthOf(info)]}</span>
            </div>
            {s && s.dcuTotal ? (
              <>
                <div className="flex justify-between mt-1"><span style={{ color: CC.sub }}>DCU</span><span className="cc-num">{s.dcuTotal} 台・斷線 {s.dcuTotal - s.dcuOnline}</span></div>
                <div className="flex justify-between"><span style={{ color: CC.sub }}>DCU 連線率</span><span className="cc-num" style={{ color: PAL[s.severity] }}>{(s.onlineRate * 100).toFixed(1)}%</span></div>
                <div className="flex justify-between"><span style={{ color: CC.sub }}>區處</span><span className="truncate ml-3">{officesOfCity(info).map((o) => officeName(o.code)).join('・')}</span></div>
              </>
            ) : <div className="mt-1" style={{ color: CC.sub }}>範圍內無 DCU</div>}
          </>
        ) : <div className="h-full grid place-items-center" style={{ color: CC.sub }}>滑過縣市查看，點選進入</div>}
      </div>
    </div>
  )
}
