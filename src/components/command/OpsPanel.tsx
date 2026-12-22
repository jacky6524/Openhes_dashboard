/**
 * 操作版的直式範圍指標與可展開的地圖、排行和告警。
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertTriangle, Unplug } from 'lucide-react'
import { dcuById, meterById } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import { meterHealth, officeLabel, type AlarmRow, type Health, type RankRow, type ScopeKpi, type Selection } from '@/data/commandCenter'
import { CC, RADIAL_COLORS, STATUS_TEXT } from './ccTheme'
import { AI_DIM, aiLit, useAiFocus } from './aiFocus'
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
  /** 立體鑽取目前的視角：排行圖跟著對齊（俯視＝正上方、探索＝斜看） */
  view?: '3d' | '2d'
}

export const meterLabel = (h: Health) => ({ normal: '連線', warn: '歸屬錯誤', alert: '異常', off: '斷線', none: '停用' })[h]

function scopeTitle(sel: Selection) {
  return sel.meterId ?? sel.dcuId ?? (sel.city ? `${sel.city}${sel.office ? '・' + officeLabel(sel.office).replace(/\(.*\)/, '') : ''}${sel.district ? '・' + sel.district : ''}` : '全台')
}

export function OpsScopeSummary({ sel, kpi, compactMeterChart = false }: Pick<Props, 'sel' | 'kpi'> & { compactMeterChart?: boolean }) {
  if (sel.meterId && !compactMeterChart) {
    return (
      <section aria-label="目前範圍指標" className="cone-inline-summary ops-meter-summary">
        <MeterChartSummary kpi={kpi} />
      </section>
    )
  }
  const level = sel.dcuId ? 'DCU' : sel.district ? '行政區' : sel.office ? '區處' : sel.city ? '縣市' : '全台'
  const title = scopeTitle(sel)
  const dcuStats = [
    { label: 'DCU', value: kpi.dcuTotal.toLocaleString() },
    { label: 'DCU 斷線', value: kpi.dcuOffline.toLocaleString(), warn: kpi.dcuOffline > 0 },
    { label: 'DCU 連線率', value: `${kpi.dcuRate.toFixed(1)}%` },
    { label: 'LP', value: `${kpi.lpRate.toFixed(1)}%` },
  ]

  return (
    <section key={title} aria-label="目前範圍指標" className="cone-inline-summary ed-stagger">
      {!compactMeterChart && <div className="cone-summary-heading">
        <h2 className="ops-sec-title truncate" title={title}>{title}</h2>
        <span className="shrink-0" style={{ color: CC.sub }}>{level}層級</span>
      </div>}
      {compactMeterChart ? (
        <div className="ops-meter-summary"><MeterChartSummary kpi={kpi} /></div>
      ) : <div className="cone-summary-meters">
        <Donut total={kpi.meterTotal} on={kpi.meterTotal - kpi.meterOffline} />
        <div className="cone-summary-meter-values">
          <Stat color={BLUE} label="電表連線" value={kpi.meterRate.toFixed(1)} unit="%" />
          <Stat color={RED} label="斷線電表" value={kpi.meterOffline.toLocaleString()} warn={kpi.meterOffline > 0} />
          <Stat color={AMBER} label="歸屬錯誤" value={kpi.misassigned.toLocaleString()} />
        </div>
      </div>}
      <dl className="cone-summary-dcus" data-inline={compactMeterChart || undefined} style={{ color: CC.sub }}>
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

function MeterChartSummary({ kpi }: { kpi: ScopeKpi }) {
  return (
    <>
      <Donut total={kpi.meterTotal} on={kpi.meterTotal - kpi.meterOffline}
        reading={{ caption: '連線率', value: kpi.meterTotal ? `${kpi.meterRate.toFixed(1)}%` : '—' }} />
      <dl className="ops-meter-counts">
        <div><dt>電表數</dt><dd className="cc-num">{kpi.meterTotal.toLocaleString()}</dd></div>
        <div>
          <dt>斷線電表</dt>
          <dd className="cc-num" style={{ color: kpi.meterOffline ? RED : CC.text }}>{kpi.meterOffline.toLocaleString()}</dd>
        </div>
        <div><dt>歸屬錯誤</dt><dd className="cc-num">{kpi.misassigned.toLocaleString()}</dd></div>
      </dl>
    </>
  )
}

export function OpsPanel(props: Props) {
  return (
    <div className="cc-ops-panel flex flex-col min-h-0 px-4" style={{ background: CC.panel, color: CC.text }}>
      <OpsPanelDetails {...props} title={scopeTitle(props.sel)} />
    </div>
  )
}

/** 地圖固定在畫面上時，地圖單獨放在右上角 */
export function OpsCornerMap({ sel, mapHover, onMapHover, onMapPick }: Pick<Props, 'sel' | 'mapHover' | 'onMapHover' | 'onMapPick'>) {
  return <MiniTaiwanMap light palette={RADIAL_COLORS} selected={sel.city} hovered={mapHover} onHover={onMapHover} onPick={onMapPick} />
}

function OpsPanelDetails({ sel, kpi, alarms, rank, onRank, onAlarm, mapHover, onMapHover, onMapPick, title, view }: Props & { title: string }) {
  const off = alarms.filter((a) => a.kind === 'dcuOffline'), mis = alarms.filter((a) => a.kind === 'misassigned')
  const [tab, setTab] = useState(0)
  const [hot, setHot] = useState<string | null>(null)
  const tabs: { label: string; badge?: number }[] = [
    { label: rank.kind === 'meter' ? '收容電表' : rank.kind === 'city' ? '縣市排行' : rank.title.split('・').pop()! + '排行' },
    { label: 'DCU 斷線', badge: off.length },
    { label: '歸屬錯誤', badge: mis.length },
  ]
  return (
    <>
      {/* 每一層都保留台灣地圖；縣市以下再加趨勢圖，電表層加明細 */}
      <div className="ops-scope-map pt-3 shrink-0 flex flex-col" data-compact={sel.city ? '' : undefined}>
        <div className="ops-scope-map-title ops-sec-title mb-1">縣市 DCU 連線率</div>
        <MiniTaiwanMap light palette={RADIAL_COLORS} selected={sel.city} hovered={mapHover} onHover={onMapHover} onPick={onMapPick} />
      </div>
      {sel.meterId ? <MeterDetail id={sel.meterId} />
        : sel.city ? <Trend seed={title} rate={sel.dcuId ? kpi.meterRate : kpi.dcuRate} caption={sel.dcuId ? '電表連線率' : 'DCU 連線率'} /> : null}

      {/* 排行圖：套用立體樹 2.0 的扇形樣式，資料就是下方的排行 */}
      <RankRose rank={rank} title={title} hot={hot} onHot={setHot} onRank={onRank} view={view} focusKey={sel.meterId ?? null} />

      {/* 頁籤表格（地圖固定在畫面上時，改由右下「排行」按鈕打開，原位置換成篩選） */}
      <div className="ops-rank-table flex-1 min-h-0 flex flex-col">
      <SlidingMenu label="戰情摘要" className="mt-3 shrink-0 ops-type-detail">
        {tabs.map((x, i) => (
          <button key={x.label} type="button" data-menu-item="" aria-pressed={i === tab} onClick={() => setTab(i)}
            className="flex h-7 flex-1 items-center justify-center gap-1 px-1.5 whitespace-nowrap">
            {x.label}
            {!!x.badge && <span className="min-w-[16px] h-4 px-1 rounded-full text-[9.5px] grid place-items-center text-white cc-num" style={{ background: RED }}>{x.badge > 99 ? '99+' : x.badge}</span>}
          </button>
        ))}
      </SlidingMenu>
      <div className="flex-1 min-h-0 overflow-y-auto cc-scroll -mr-3 pr-3 pb-3">
        {tab === 0 ? <RankTable rank={rank} sel={sel} onRank={onRank} palette={RADIAL_COLORS} hot={hot} onHot={setHot} /> : <AlarmTable rows={tab === 1 ? off : mis} onPick={onAlarm} />}
      </div>
      </div>
    </>
  )
}

function Donut({ total, on, reading }: { total: number; on: number; reading?: { caption: string; value: string } }) {
  const r = 40, c = 2 * Math.PI * r, k = total ? on / total : 0
  const size = 70
  return (
    <div className="cone-donut relative shrink-0" style={{ width: size, height: size }}>
      <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 104 104">
        <circle cx={52} cy={52} r={r} fill="none" stroke={CC.track} strokeWidth={8} />
        {(!reading || total > 0) && <circle cx={52} cy={52} r={r} fill="none" stroke={RED} strokeWidth={8} strokeDasharray={`${c} ${c}`} transform="rotate(-90 52 52)" />}
        <circle cx={52} cy={52} r={r} fill="none" stroke={BLUE} strokeWidth={8} strokeDasharray={`${c * k} ${c}`} transform="rotate(-90 52 52)" style={{ transition: 'stroke-dasharray .6s' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center leading-tight">
        <div>
          <div className="cone-donut-cap" style={{ color: CC.sub }}>{reading?.caption ?? '電表數'}</div>
          <div className="cone-donut-num cc-num font-bold">{reading?.value ?? total.toLocaleString()}</div>
        </div>
      </div>
    </div>
  )
}

function Stat({ color, label, value, unit, warn }: { color: string; label: string; value: string; unit?: string; warn?: boolean }) {
  return (
    <div className="cone-summary-meter-row leading-tight">
      <div className="cone-stat-label flex items-center gap-1 whitespace-nowrap" style={{ color: CC.sub }}><i className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />{label}</div>
      <div className="cone-stat-value cc-num font-semibold whitespace-nowrap" style={{ color: warn ? RED : CC.text }}>{value}<span className="ops-type-detail font-normal ml-0.5" style={{ color: CC.sub }}>{unit}</span></div>
    </div>
  )
}

/** 連線率趨勢（示範資料：以目前值為終點、依範圍名稱產生固定起伏） */
function Trend({ seed, rate, caption }: { seed: string; rate: number; caption: string }) {
  const [span, setSpan] = useState<'週' | '月' | '季' | '年'>('月')
  const n = { 週: 7, 月: 30, 季: 13, 年: 12 }[span]
  // 點選的紅點；換區間或換範圍後 key 對不上，自動取消
  const [picked, setPicked] = useState<string | null>(null)
  const keyOf = (i: number) => `${seed}|${span}|${i}`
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
  const sel = lows.find((i) => keyOf(i) === picked)
  const nameOf = (i: number) => span === '週' ? `週${labels[i]}` : span === '月' ? `${labels[i]} 日` : labels[i]
  const tipOf = (i: number) => {
    const d = i > 0 ? pts[i] - pts[i - 1] : null
    return `${nameOf(i)}　${pts[i].toFixed(1)}%${d === null ? '' : `　${d < 0 ? '▼' : '▲'} ${Math.abs(d).toFixed(1)}`}`
  }
  const TIP_W = 132
  return (
    <div className="pt-3 shrink-0">
      <div className="flex items-center">
        <span className="ops-sec-title">{caption}趨勢</span>
        <SlidingMenu label="趨勢區間" className="ml-auto cc-slider-numbers ops-type-detail">
          {(['週', '月', '季', '年'] as const).map((s) => (
            <button key={s} type="button" data-menu-item="" aria-pressed={span === s} onClick={() => setSpan(s)}>{s}</button>
          ))}
        </SlidingMenu>
      </div>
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
        {/* 最低點：紅色圓圈向外擴散，可點擊（或 Enter／空白鍵）看當期數字 */}
        {lows.map((i) => {
          const on = sel === i, toggle = () => setPicked(on ? null : keyOf(i))
          return (
            <g key={'low' + i} className="trend-low" role="button" tabIndex={0} aria-pressed={on} aria-label={tipOf(i)} onClick={toggle}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }}>
              <circle cx={x(i)} cy={y(pts[i])} r={12} fill="transparent" />
              <circle cx={x(i)} cy={y(pts[i])} r={8} fill="none" stroke={RED} strokeWidth={1.5} className="trend-low-pulse" style={{ animationDelay: `${600 + i * 40}ms` }} />
              <circle cx={x(i)} cy={y(pts[i])} r={8} fill={RED} fillOpacity={0.12} stroke={RED} strokeWidth={1.5} className="trend-low-ring" />
            </g>
          )
        })}
        {sel !== undefined && (
          <g className="trend-low-tip" transform={`translate(${Math.min(W - TIP_W - 1, Math.max(1, x(sel) - TIP_W / 2))} ${Math.max(1, y(pts[sel]) - 36)})`}>
            <rect width={TIP_W} height={22} rx={4} fill="#fff" stroke={RED} />
            <text x={TIP_W / 2} y={15} textAnchor="middle" fontSize={11} fontWeight={600} fill={CC.text} className="cc-num">{tipOf(sel)}</text>
          </g>
        )}
        {labels.map((l, i) => i % step === 0 || (i === n - 1 && (n - 1) % step >= step / 2) ? <text key={'l' + i} x={x(i)} y={H - 4} textAnchor="middle" fontSize={10} fill={CC.sub} className="cc-num">{l}</text> : null)}
      </svg>
    </div>
  )
}

function RankTable({ rank, sel, onRank, palette, hot, onHot }: { rank: Props['rank']; sel: Selection; onRank: (r: RankRow) => void; palette: Record<Health, string>; hot: string | null; onHot: (k: string | null) => void }) {
  const max = Math.max(1, ...rank.rows.map((r) => r.count))
  const meter = rank.kind === 'meter'
  const th = 'h-8 ops-type-detail font-normal'
  return (
    <table className="w-full ops-type-body" style={{ tableLayout: 'fixed' }}>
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
          const on = r.key === sel.meterId || r.key === sel.dcuId || r.key === hot
          const col = r.health === 'none' ? CC.sub : palette[r.health]
          return (
            <tr key={r.key} onClick={() => onRank(r)} onMouseEnter={() => onHot(r.key)} onMouseLeave={() => onHot(null)} className="h-8 cursor-pointer hover:bg-slate-50 ed-row" style={{ animationDelay: `${Math.min(i, 20) * 30}ms`, ...(on ? { background: CC.fillOn } : null) }}>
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
  const th = 'h-8 ops-type-detail font-normal'
  return (
    <table className="w-full ops-type-body" style={{ tableLayout: 'fixed' }}>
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
      <div className="ops-sec-title mb-1.5">電表明細</div>
      <div className="grid grid-cols-[92px_1fr] gap-y-1">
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

/**
 * 排行圖：立體樹 2.0 的扇形樣式縮成小視窗，而且是立體的。
 * 一瓣＝排行的一列；扇形長度＝數量（DCU 數或電表數）；顏色＝連線率分級；
 * 立起來的高度＝斷線比例（越高斷線越多）。跟著立體鑽取的方位與視角；點一下選取（大圖同步亮起），點兩下進入下一層。
 * 滑過與下方表格互相加亮，點一下＝點排行列。
 */
const ROSE_MAX = 36
interface DrillOrient { scene: string; angles: { key: string; label: string; a: number }[]; focus: string | null }
/** 排行列對應到大圖節點：同 key、key 的最後一段、名稱相同或尾碼相同 */
function matchOrient(rows: RankRow[], o: DrillOrient) {
  const out = new Map<string, { key: string; a: number }>()
  for (const r of rows) {
    const hit = o.angles.find((x) => x.key === r.key) ?? o.angles.find((x) => x.key.split('|').pop() === r.key || x.key.split(':').pop() === r.key)
      ?? o.angles.find((x) => x.label === r.name) ?? o.angles.find((x) => x.label.length >= 3 && (r.name.endsWith(x.label) || x.label.endsWith(r.name)))
    if (hit) out.set(r.key, { key: hit.key, a: hit.a })
  }
  return out.size >= Math.min(2, rows.length) ? out : null
}
function RankRose({ rank, title, hot, onHot, onRank, view, focusKey }: { rank: Props['rank']; title: string; hot: string | null; onHot: (k: string | null) => void; onRank: (r: RankRow) => void; view?: '3d' | '2d'; focusKey?: string | null }) {
  // 跟著大圖轉：立體鑽取每一幀送來各節點的方位角與目前焦點，排行圖照同樣方位擺放
  const [orient, setOrient] = useState<DrillOrient | null>(null)
  const aiFocus = useAiFocus((s) => s.focus)
  useEffect(() => {
    const on = (e: Event) => setOrient((e as CustomEvent<DrillOrient | null>).detail)
    window.addEventListener('ops-drill-orient', on)
    return () => window.removeEventListener('ops-drill-orient', on)
  }, [])
  const [rot, setRot] = useState(0)
  const [tilt, setTilt] = useState(view === '2d' ? 0 : 0.95) // 0＝俯視、1＝最斜
  const tiltRef = useRef(tilt); tiltRef.current = tilt
  // 跟大圖的視角對齊：俯視就平放、探索就斜看，平順過渡
  useEffect(() => {
    if (!view) return
    const from = tiltRef.current, to = view === '2d' ? 0 : 0.95
    if (Math.abs(from - to) < 0.001) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setTilt(to); return }
    const t0 = performance.now(), dur = 650
    let raf = 0
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur), e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2
      setTilt(from + (to - from) * e)
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [view])
  const drag = useRef<{ x: number; y: number; rot: number; tilt: number; moved: boolean } | null>(null)
  // 列太多時只畫最差的 36 列（排行本來就依最差排序），其餘看下方表格
  // 大圖有送方位時：每一列放在大圖同一個節點的方位上（找不到對應節點的列不畫，看下方表格）
  const synced = orient ? matchOrient(rank.rows, orient) : null
  const rows = synced ? rank.rows.filter((r) => synced.has(r.key)).slice(0, Math.max(ROSE_MAX, synced.size)) : rank.rows.slice(0, ROSE_MAX)
  const focus = orient?.focus ? rows.find((r) => synced?.get(r.key)?.key === orient.focus)?.key ?? null : null
  // 反過來：滑過排行圖（或下方排行表）的一列時，大圖同一個節點跟著亮起
  // 點一下＝選取（大圖同步亮起），點兩下＝進入下一層
  const [picked, setPicked] = useState<string | null>(null)
  const rankId = `${rank.kind}|${rank.title}|${rank.rows.length}|${rank.rows[0]?.key ?? ''}`
  useEffect(() => { setPicked(null) }, [rankId])
  const hotKey = hot ?? picked
  const hotNode = hotKey && synced ? synced.get(hotKey)?.key ?? null : null
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('ops-rose-hot', { detail: hotNode }))
  }, [hotNode])
  useEffect(() => () => { window.dispatchEvent(new CustomEvent('ops-rose-hot', { detail: null })) }, [])
  if (rows.length < 2) return null
  const W = 360, H = 340, cx = W / 2, cy = H / 2 + 10, R0 = 12, R = 86, HMAX = 40
  const phi = tilt * 1.05 // 傾斜角（弧度）
  const sy = Math.cos(phi), sz = Math.sin(phi)
  const n = rows.length, step = (Math.PI * 2) / n, gap = Math.min(0.05, step * 0.1)
  // 同步時每個扇形往兩側延伸到相鄰扇形的中間，整圈填滿（不因大圖節點較多而變細）
  const span = new Map<string, [number, number]>()
  if (synced) {
    const TAU = Math.PI * 2, norm = (a: number) => ((a % TAU) + TAU) % TAU
    const list = rows.map((r) => ({ k: r.key, a: norm(synced.get(r.key)!.a) })).sort((x, y) => x.a - y.a)
    list.forEach((it, i) => {
      const prev = list[(i - 1 + list.length) % list.length].a, next = list[(i + 1) % list.length].a
      const dPrev = norm(it.a - prev) || TAU, dNext = norm(next - it.a) || TAU
      const lim = Math.PI / 2 // 單邊最多 90°，列很少時不會變成半圓
      span.set(it.k, [Math.min(dPrev / 2, lim), Math.min(dNext / 2, lim)])
    })
  }
  const max = Math.max(1, ...rows.map((r) => r.count))
  const worstOff = Math.max(1, ...rows.map((r) => 100 - r.rate))
  const radius = (r: RankRow) => R0 + (R - R0) * Math.sqrt(r.count / max)
  const height = (r: RankRow) => 4 + (HMAX - 4) * (100 - r.rate) / worstOff
  const ang = (i: number) => synced ? synced.get(rows[i].key)!.a : -Math.PI / 2 + i * step + rot
  const Q = (a: number, r: number, z: number): [number, number] => [cx + Math.cos(a) * r, cy + Math.sin(a) * r * sy - z * sz]
  const pts = (list: [number, number][]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const unit = rank.kind === 'dcu' ? '電表數' : rank.kind === 'meter' ? '電表' : 'DCU 數'
  const short = (s: string) => s.replace(/區處\(\d+\)$/, '').replace(/\(\d+\)$/, '')
  // 標籤一律全部顯示（不避讓、不隱藏）；扇形多時改成單行小字沿外圈排，電表編號只取末四碼
  const dense = n > 10
  const nameOf = (r: RankRow) => rank.kind === 'meter' && dense ? '…' + r.name.slice(-4) : short(r.name)
  const valueOf = (r: RankRow) => rank.kind === 'meter' ? meterLabel(r.health) : `${r.rate.toFixed(1)}%`
  // 由後往前畫（畫面上方＝後面），前面的扇形蓋住後面的
  const order = rows.map((r, i) => ({ r, i, depth: Math.sin(ang(i)) })).sort((a, b) => a.depth - b.depth)
  const shade = (hex: string, k: number) => {
    const v = parseInt(hex.slice(1), 16), f = (c: number) => Math.round(c * k)
    return `rgb(${f(v >> 16 & 255)},${f(v >> 8 & 255)},${f(v & 255)})`
  }
  // 按下時先不抓指標，真的開始拖曳才抓：點一下、點兩下才會落在扇形上
  const onDown = (e: React.PointerEvent) => { drag.current = { x: e.clientX, y: e.clientY, rot, tilt, moved: false } }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) (e.currentTarget as Element).setPointerCapture(e.pointerId)
    d.moved = true
    setRot(d.rot + dx * 0.012); setTilt(Math.min(1, Math.max(0, d.tilt + dy * 0.006)))
  }
  const onUp = () => { setTimeout(() => { drag.current = null }, 0) }
  const lit = hot ?? picked ?? focus ?? (focusKey && rows.some((r) => r.key === focusKey) ? focusKey : null)
  const on = (r: RankRow) => r.key === lit
  // AI Agent 圖表點選時：只突顯那幾列，其他透明化（跟大圖一致）
  const ai = aiLit(aiFocus, rows.map((r) => ({ key: r.key, label: r.name })))
  const faded = (r: RankRow) => ai ? !ai.has(r.key) : !!lit && r.key !== lit
  const pickRow = (r: RankRow) => { if (!drag.current?.moved) setPicked((k) => (k === r.key ? null : r.key)) }

  return (
    <section className="mt-3 shrink-0" aria-label="排行圖">
      <div className="flex items-baseline justify-between">
        <div className="ops-sec-title">排行圖</div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full select-none touch-none" role="group" aria-label={`${title} 的下層排行圖（立體）`}
        style={{ cursor: drag.current?.moved ? 'grabbing' : 'grab' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
>
        <ellipse cx={cx} cy={cy} rx={R} ry={R * sy} fill="none" stroke={CC.line} strokeDasharray="2 4" />
        <ellipse cx={cx} cy={cy} rx={(R0 + R) / 2} ry={(R0 + R) / 2 * sy} fill="none" stroke={CC.line} strokeDasharray="2 4" />
        {order.map(({ r, i }) => {
          const col = RADIAL_COLORS[r.health], on = r.key === lit, dim = faded(r)
          const rr = radius(r) * (on ? 1.06 : 1), h = height(r) * (on ? 1.1 : 1)
          const [hL, hR] = span.get(r.key) ?? [step / 2, step / 2], g = Math.min(gap, (hL + hR) * 0.1) / 2, a0 = ang(i) - hL + g, a1 = ang(i) + hR - g, K = Math.max(3, Math.ceil((a1 - a0) / 0.12))
          const arc = (z: number) => Array.from({ length: K + 1 }, (_, k) => Q(a0 + (a1 - a0) * k / K, rr, z))
          const top = [Q(0, 0, h), ...arc(h)], wall = [...arc(0), ...arc(h).reverse()]
          const side0 = [Q(0, 0, 0), Q(a0, rr, 0), Q(a0, rr, h), Q(0, 0, h)], side1 = [Q(0, 0, 0), Q(a1, rr, 0), Q(a1, rr, h), Q(0, 0, h)]
          const op = dim ? (ai ? AI_DIM : 0.3) : on || ai ? 0.95 : 0.78
          return (
            <g key={r.key} opacity={op} className="cursor-pointer outline-none" style={{ transition: 'opacity .15s' }}
              role="button" tabIndex={0} aria-label={`${r.name}，連線率 ${r.rate.toFixed(1)}%，${unit} ${r.count}`}
              onMouseEnter={() => onHot(r.key)} onMouseLeave={() => onHot(null)} onFocus={() => onHot(r.key)} onBlur={() => onHot(null)}
              onClick={() => pickRow(r)} onDoubleClick={() => onRank(r)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRank(r) } }}>
              {sz > 0.05 && <>
                <polygon points={pts(side0)} fill={shade(col, 0.72)} />
                <polygon points={pts(side1)} fill={shade(col, 0.72)} />
                <polygon points={pts(wall)} fill={shade(col, 0.82)} />
              </>}
              <polygon points={pts(top)} fill={col} stroke={on ? shade(col, 0.6) : 'rgb(255 255 255 / 60%)'} strokeWidth={on ? 1.5 : 0.6} />
            </g>
          )
        })}
        {rows.map((r, i) => {
          const a = ang(i), c = Math.cos(a)
          // 密集時標籤沿半徑方向放射排在正圓外圈（傾斜壓扁會讓字疊在一起），再用細線連回扇形尖端；左半邊翻正，字由左往右讀
          const [x, y] = dense ? [cx + c * (R + 14), cy + Math.sin(a) * (R + 14)] : Q(a, radius(r) + 10, height(r))
          const deg = a * 180 / Math.PI + (c < 0 ? 180 : 0)
          const anchor = Math.abs(c) < 0.25 ? 'middle' : c > 0 ? 'start' : 'end'
          const bad = r.health === 'alert' || r.health === 'off'
          if (dense) return (
            <g key={r.key} pointerEvents="none">
            <line x1={Q(a, radius(r), height(r))[0]} y1={Q(a, radius(r), height(r))[1]} x2={x} y2={y} stroke={CC.line} strokeWidth={0.6} opacity={faded(r) ? (ai ? AI_DIM : 0.3) : 0.8} />
            <text x={x} y={y} dominantBaseline="middle" textAnchor={c < 0 ? 'end' : 'start'} transform={`rotate(${deg.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})`} fontSize={on(r) ? 10.5 : 9} fontWeight={on(r) || bad ? 700 : 500} pointerEvents="none"
              fill={STATUS_TEXT[r.health]} stroke="#fff" strokeWidth={2.5} paintOrder="stroke" opacity={faded(r) ? (ai ? AI_DIM : 0.45) : 1} className="cc-num">
              <tspan fill={CC.text}>{nameOf(r)}</tspan> {valueOf(r)}
            </text>
            </g>
          )
          return (
            <g key={r.key} pointerEvents="none" opacity={faded(r) ? (ai ? AI_DIM : 0.35) : 1}>
              <text x={x} y={y - 6} textAnchor={anchor} fontSize={10.5} fontWeight={600} fill={CC.text} stroke="#fff" strokeWidth={3} paintOrder="stroke">{short(r.name)}</text>
              <text x={x} y={y + 6} textAnchor={anchor} fontSize={bad ? 11 : 10} fontWeight={bad ? 700 : 400} fill={STATUS_TEXT[r.health]} stroke="#fff" strokeWidth={3} paintOrder="stroke" className="cc-num">
                {valueOf(r)}
              </text>
            </g>
          )
        })}
      </svg>
    </section>
  )
}
