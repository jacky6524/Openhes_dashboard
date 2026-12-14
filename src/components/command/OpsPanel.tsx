/**
 * 操作版的直式範圍指標與可展開的地圖、排行和告警。
 */
import { useMemo, useState, type CSSProperties } from 'react'
import { AlertTriangle, Unplug } from 'lucide-react'
import { dcuById, meterById } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import { meterHealth, officeLabel, type AlarmRow, type Health, type RankRow, type ScopeKpi, type Selection } from '@/data/commandCenter'
import { CC, RADIAL_COLORS, STATUS_TEXT } from './ccTheme'
import { MiniTaiwanMap } from './MiniTaiwanMap'
import { SlidingMenu } from './SlidingMenu'

const BLUE = 'var(--ops-blue, #1890ff)'
const RED = 'var(--ops-red, #ef4444)'
const AMBER = 'var(--ops-amber, #f59e0b)'

export type RankKind = 'city' | 'office' | 'district' | 'dcu' | 'meter'
interface Props {
  sel: Selection
  kpi: ScopeKpi
  alarms: AlarmRow[]
  rank: { title: string; rows: RankRow[]; kind: RankKind }
  onRank: (r: RankRow) => void
  onAlarm: (a: AlarmRow) => void
  mapHover: string | null
  onMapHover: (c: string | null) => void
  onMapPick: (c: string) => void
}

export const meterLabel = (h: Health) => ({ normal: '連線', warn: '歸屬錯誤', alert: '異常', off: '斷線', none: '停用' })[h]

function scopeTitle(sel: Selection) {
  return sel.meterId ?? sel.dcuId ?? (sel.city ? `${sel.city}${sel.office ? '・' + officeLabel(sel.office).replace(/\(.*\)/, '') : ''}${sel.district ? '・' + sel.district : ''}` : '全台')
}

export function OpsScopeSummary({ sel, kpi }: Pick<Props, 'sel' | 'kpi'>) {
  const level = sel.meterId ? '電表' : sel.dcuId ? 'DCU' : sel.district ? '行政區' : sel.office ? '區處' : sel.city ? '縣市' : '全台'
  const title = scopeTitle(sel)
  const dcuStats = [
    { label: 'DCU', value: kpi.dcuTotal.toLocaleString() },
    { label: 'DCU 斷線', value: kpi.dcuOffline.toLocaleString(), warn: kpi.dcuOffline > 0 },
    { label: 'DCU 連線率', value: `${kpi.dcuRate.toFixed(1)}%` },
    { label: 'LP', value: `${kpi.lpRate.toFixed(1)}%` },
  ]

  return (
    <section key={title} aria-label="目前範圍指標" className="cone-inline-summary ed-stagger">
      <div className="cone-summary-heading">
        <h2 className="text-[15px] font-bold truncate" title={title}>{title}</h2>
        <span className="text-[11.5px] shrink-0" style={{ color: CC.sub }}>{level}層級</span>
      </div>
      <div className="cone-summary-meters">
        <Donut total={kpi.meterTotal} on={kpi.meterTotal - kpi.meterOffline} />
        <div className="cone-summary-meter-values">
          <Stat color={BLUE} label="電表連線" value={kpi.meterRate.toFixed(1)} unit="%" />
          <Stat color={RED} label="斷線電表" value={kpi.meterOffline.toLocaleString()} warn={kpi.meterOffline > 0} />
          <Stat color={AMBER} label="歸屬錯誤" value={kpi.misassigned.toLocaleString()} />
        </div>
      </div>
      <dl className="cone-summary-dcus" style={{ color: CC.sub }}>
        {dcuStats.map(({ label, value, warn }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="cc-num font-bold" style={{ color: warn ? RED : CC.text }}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function OpsPanel(props: Props) {
  return (
    <div className="cc-ops-panel flex flex-col min-h-0 px-4" style={{ background: CC.panel, color: CC.text }}>
      <OpsPanelDetails {...props} title={scopeTitle(props.sel)} />
    </div>
  )
}

function OpsPanelDetails({ sel, kpi, alarms, rank, onRank, onAlarm, mapHover, onMapHover, onMapPick, title }: Props & { title: string }) {
  const off = alarms.filter((a) => a.kind === 'dcuOffline'), mis = alarms.filter((a) => a.kind === 'misassigned')
  const [tab, setTab] = useState(0)
  const tabs: { label: string; badge?: number }[] = [
    { label: rank.kind === 'meter' ? '收容電表' : rank.kind === 'city' ? '縣市排行' : rank.title.split('・').pop()! + '排行' },
    { label: 'DCU 斷線', badge: off.length },
    { label: '歸屬錯誤', badge: mis.length },
  ]
  return (
    <>
      {/* 每一層都保留台灣地圖；縣市以下再加趨勢圖，電表層加明細 */}
      <div className="ops-scope-map pt-3 shrink-0 flex flex-col" data-compact={sel.city ? '' : undefined}>
        <div className="text-[12.5px] font-semibold mb-1">縣市 DCU 連線率</div>
        <MiniTaiwanMap light palette={RADIAL_COLORS} selected={sel.city} hovered={mapHover} onHover={onMapHover} onPick={onMapPick} />
      </div>
      {sel.meterId ? <MeterDetail id={sel.meterId} />
        : sel.city ? <Trend seed={title} rate={sel.dcuId ? kpi.meterRate : kpi.dcuRate} caption={sel.dcuId ? '電表連線率' : 'DCU 連線率'} /> : null}

      {/* 頁籤表格 */}
      <SlidingMenu label="戰情摘要" className="mt-3 shrink-0 text-[12.5px]">
        {tabs.map((x, i) => (
          <button key={x.label} type="button" data-menu-item="" aria-pressed={i === tab} onClick={() => setTab(i)}
            className="flex h-7 flex-1 items-center justify-center gap-1 px-1.5 whitespace-nowrap">
            {x.label}
            {!!x.badge && <span className="min-w-[16px] h-4 px-1 rounded-full text-[9.5px] grid place-items-center text-white cc-num" style={{ background: RED }}>{x.badge > 99 ? '99+' : x.badge}</span>}
          </button>
        ))}
      </SlidingMenu>
      <div className="flex-1 min-h-0 overflow-y-auto cc-scroll -mr-3 pr-3 pb-3">
        {tab === 0 ? <RankTable rank={rank} sel={sel} onRank={onRank} palette={RADIAL_COLORS} /> : <AlarmTable rows={tab === 1 ? off : mis} onPick={onAlarm} />}
      </div>
    </>
  )
}

function Donut({ total, on }: { total: number; on: number }) {
  const r = 40, c = 2 * Math.PI * r, k = total ? on / total : 0
  const size = 70
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 104 104">
        <circle cx={52} cy={52} r={r} fill="none" stroke={CC.track} strokeWidth={8} />
        <circle cx={52} cy={52} r={r} fill="none" stroke={RED} strokeWidth={8} strokeDasharray={`${c} ${c}`} transform="rotate(-90 52 52)" />
        <circle cx={52} cy={52} r={r} fill="none" stroke={BLUE} strokeWidth={8} strokeDasharray={`${c * k} ${c}`} transform="rotate(-90 52 52)" style={{ transition: 'stroke-dasharray .6s' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center leading-tight">
        <div>
          <div className="text-[9px]" style={{ color: CC.sub }}>電表數</div>
          <div className="cc-num text-[11.5px] font-bold">{total.toLocaleString()}</div>
        </div>
      </div>
    </div>
  )
}

function Stat({ color, label, value, unit, warn }: { color: string; label: string; value: string; unit?: string; warn?: boolean }) {
  return (
    <div className="cone-summary-meter-row leading-tight">
      <div className="flex items-center gap-1 text-[11px] whitespace-nowrap" style={{ color: CC.sub }}><i className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />{label}</div>
      <div className="cc-num text-xs font-semibold whitespace-nowrap" style={{ color: warn ? RED : CC.text }}>{value}<span className="text-[11px] font-normal ml-0.5" style={{ color: CC.sub }}>{unit}</span></div>
    </div>
  )
}

/** 連線率趨勢（示範資料：以目前值為終點、依範圍名稱產生固定起伏） */
function Trend({ seed, rate, caption }: { seed: string; rate: number; caption: string }) {
  const [span, setSpan] = useState<'週' | '月' | '季' | '年'>('月')
  const n = { 週: 7, 月: 30, 季: 13, 年: 12 }[span]
  const pts = useMemo(() => {
    let h = 0; for (const ch of seed + span) h = (h * 31 + ch.charCodeAt(0)) >>> 0
    const rnd = () => { h = (h * 1103515245 + 12345) >>> 0; return (h >>> 8) / 16777216 }
    const out: number[] = []
    let v = rate
    for (let i = 0; i < n; i++) { out.unshift(Math.min(100, Math.max(0, v))); v += (rnd() - 0.5) * 2.4 + (rate - v) * 0.15 }
    return out
  }, [seed, span, rate, n])
  const W = 304, H = 104, lo = Math.floor(Math.min(...pts) - 1), hi = Math.min(100, Math.ceil(Math.max(...pts) + 1))
  const x = (i: number) => 26 + (i / Math.max(1, n - 1)) * (W - 34), y = (v: number) => 10 + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - 40)
  // 最低的 3 點（彼此至少隔 3 格）標數字
  const lows: number[] = []
  for (const i of [...pts.keys()].sort((a, b) => pts[a] - pts[b])) { if (lows.every((j) => Math.abs(j - i) >= 3)) lows.push(i); if (lows.length === 3) break }
  const labels = { 週: ['一', '二', '三', '四', '五', '六', '日'], 月: Array.from({ length: 30 }, (_, i) => String(i + 1).padStart(2, '0')), 季: Array.from({ length: 13 }, (_, i) => `W${i + 1}`), 年: Array.from({ length: 12 }, (_, i) => `${i + 1}月`) }[span]
  const step = Math.ceil(n / 8)
  return (
    <div className="pt-3 shrink-0">
      <div className="flex items-center text-[12.5px]">
        <span className="font-semibold">{caption}趨勢</span>
        <SlidingMenu label="趨勢區間" className="ml-auto cc-slider-numbers text-[11.5px]">
          {(['週', '月', '季', '年'] as const).map((s) => (
            <button key={s} type="button" data-menu-item="" aria-pressed={span === s} onClick={() => setSpan(s)}>{s}</button>
          ))}
        </SlidingMenu>
      </div>
      <div className="text-[11px] mt-0.5" style={{ color: CC.sub }}>一根細線一{span === '年' ? '個月' : span === '季' ? '週' : '天'} · 點＝連線率 · 最低 3 點標數字（示範資料）</div>
      <svg key={span + seed} width={W} height={H} className="block mt-1 ed-chart">
        {[lo, hi].map((v) => <text key={v} x={20} y={y(v) + 3} textAnchor="end" fontSize={10} fill={CC.sub} className="cc-num">{Math.round(v)}</text>)}
        {pts.map((v, i) => {
          const low = lows.includes(i), d = { animationDelay: `${i * (600 / n)}ms` }
          return (
            <g key={i}>
              <line x1={x(i)} x2={x(i)} y1={6} y2={H - 18} stroke={CC.track} />
              <line x1={x(i)} x2={x(i)} y1={y(v)} y2={y(v) + 16} stroke={low ? RED : CC.text} strokeWidth={1.2} className="ed-draw" style={d} />
              <circle cx={x(i)} cy={y(v)} r={low ? 3.6 : 2.4} fill={low ? RED : BLUE} className="ed-grow" style={d} />
              {low && <text x={x(i)} y={y(v) + 28} textAnchor="middle" fontSize={10} fontWeight={600} fill={RED} className="cc-num ed-fade" style={d}>{v.toFixed(1)}</text>}
            </g>
          )
        })}
        {labels.map((l, i) => i % step === 0 || (i === n - 1 && (n - 1) % step >= step / 2) ? <text key={'l' + i} x={x(i)} y={H - 4} textAnchor="middle" fontSize={10} fill={CC.sub} className="cc-num">{l}</text> : null)}
      </svg>
    </div>
  )
}

function RankTable({ rank, sel, onRank, palette }: { rank: Props['rank']; sel: Selection; onRank: (r: RankRow) => void; palette: Record<Health, string> }) {
  const max = Math.max(1, ...rank.rows.map((r) => r.count))
  const meter = rank.kind === 'meter'
  const th = 'h-8 text-[11.5px] font-normal'
  return (
    <table className="w-full text-[12px]" style={{ tableLayout: 'fixed' }}>
      <colgroup><col /><col style={{ width: meter ? 64 : 104 }} /><col style={{ width: 58 }} /></colgroup>
      <thead className="sticky top-0 bg-white z-[1]" style={{ color: CC.sub }}>
        <tr>
          <th className={th + ' text-left'}>{meter ? '電表' : rank.kind === 'city' ? '縣市' : rank.kind === 'office' ? '區處' : rank.kind === 'district' ? '行政區' : 'DCU'}</th>
          <th className={th + (meter ? ' text-center' : ' text-left')}>{meter ? '地區' : rank.kind === 'dcu' ? '電表數' : 'DCU 數'}</th>
          <th className={th + ' text-right'}>{meter ? '狀態' : '連線率'}</th>
        </tr>
      </thead>
      <tbody>
        {rank.rows.length === 0 && <tr><td colSpan={3} className="py-4 text-center" style={{ color: CC.sub }}>無資料</td></tr>}
        {rank.rows.slice(0, 300).map((r, i) => {
          const on = r.key === sel.meterId || r.key === sel.dcuId
          const col = r.health === 'none' ? CC.sub : palette[r.health]
          return (
            <tr key={r.key} onClick={() => onRank(r)} className="h-8 cursor-pointer hover:bg-slate-50 ed-row" style={{ animationDelay: `${Math.min(i, 20) * 30}ms`, ...(on ? { background: CC.fillOn } : null) }}>
              <td className="truncate whitespace-nowrap pr-2">
                <i className="inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle" style={{ background: col }} />{r.name}
              </td>
              {meter ? <td className="text-center truncate whitespace-nowrap" style={{ color: CC.sub }}>{r.sub}</td> : (
                <td>
                  <div className="flex items-center gap-1.5">
                    <div className="ed-lolli flex-1" style={{ '--w': `${(r.count / max) * 100}%`, '--c': BLUE, animationDelay: `${Math.min(i, 20) * 30}ms` } as CSSProperties} />
                    <span className="cc-num w-8 text-right">{r.count}</span>
                  </div>
                </td>
              )}
              <td className="text-right cc-num whitespace-nowrap" style={{ color: r.health === 'normal' ? CC.text : col }}>
                {meter ? meterLabel(r.health) : r.health === 'off' ? '斷線' : `${r.rate.toFixed(1)}%`}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function AlarmTable({ rows, onPick }: { rows: AlarmRow[]; onPick: (a: AlarmRow) => void }) {
  const th = 'h-8 text-[11.5px] font-normal'
  return (
    <table className="w-full text-[12px]" style={{ tableLayout: 'fixed' }}>
      <colgroup><col style={{ width: 84 }} /><col /><col style={{ width: 96 }} /></colgroup>
      <thead className="sticky top-0 bg-white z-[1]" style={{ color: CC.sub }}>
        <tr><th className={th + ' text-left'}>類型</th><th className={th + ' text-left'}>對象</th><th className={th + ' text-right'}>發生時間</th></tr>
      </thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={3} className="py-4 text-center" style={{ color: CC.sub }}>範圍內無資料</td></tr>}
        {rows.slice(0, 300).map((a) => (
          <tr key={a.id} onClick={() => onPick(a)} className="h-8 cursor-pointer hover:bg-slate-50" title={a.place}>
            <td className="whitespace-nowrap">
              {a.kind === 'dcuOffline'
                ? <span className="flex items-center gap-1.5"><Unplug size={12} color={RADIAL_COLORS.off} />DCU 斷線</span>
                : <span className="flex items-center gap-1.5"><AlertTriangle size={12} color={AMBER} />歸屬錯誤</span>}
            </td>
            <td className="truncate whitespace-nowrap">{a.kind === 'dcuOffline' ? a.dcuId : a.id.slice(4)}</td>
            <td className="text-right cc-num whitespace-nowrap" style={{ color: CC.sub }}>{a.time.replace(/-/g, '/').slice(0, 16)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function MeterDetail({ id }: { id: string }) {
  const m = meterById.get(id)
  if (!m) return null
  const h = meterHealth(m), s = dcuStat(m.expectedDcuId), d = dcuById.get(m.dcuId)
  const rows: [string, string][] = [
    ['狀態', meterLabel(h)],
    ['所在地', `${m.city}${m.district}`],
    ['收容 DCU', m.dcuId + (d && !d.online ? '（斷線）' : '')],
    ['白名單 DCU', m.expectedDcuId],
    ['最後連線', m.last.replace(/-/g, '/')],
    ['最後 LP', m.lastLp.replace(/-/g, '/')],
    ['所屬 DCU 連線率', `${s.connectRate.toFixed(1)}%`],
  ]
  return (
    <div className="pt-3 shrink-0">
      <div className="text-[12.5px] font-semibold mb-1.5">電表明細</div>
      <div className="grid grid-cols-[92px_1fr] gap-y-1 text-[12px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <span style={{ color: CC.sub }}>{k}</span>
            <span className="cc-num truncate whitespace-nowrap" style={k === '狀態' ? { color: h === 'none' ? CC.sub : STATUS_TEXT[h], fontWeight: 600 } : undefined}>{v}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
