/**
 * AI Agent 小視窗：用文字（逐字出現）與圖表說明目前選到的這一點有什麼狀況。
 * 內容依畫面上的資料用規則產生；之後要接模型時，只要替換 analyse()。
 */
import { useEffect, useMemo, useRef } from 'react'
import { classifySeverity, dcuById, meterById } from '@/data/dcuFleet'
import { meterHealth, officeLabel, type Health, type RankRow, type ScopeKpi, type Selection } from '@/data/commandCenter'
import { useAiFocus } from './aiFocus'
import { HEALTH_LABEL } from './ccTheme'
import { OpsAIChart } from './OpsAIChart'
import type { ChartData, Item } from './aiChartKit'

const CHAR_MS = 28
interface Analysis { text: string; chart: ChartData | null }
interface Props { sel: Selection; kpi: ScopeKpi; rank: { rows: RankRow[]; kind: string } }

const n = (v: number) => v.toLocaleString()
const plain = (s: string) => s.replace(/\(\d+\)$/, '')

/** 整段說明只在最後用一個句點 */
const say = (...parts: (string | false | 0 | null | undefined)[]) => parts.filter(Boolean).join('，') + '。'

/** 每一排的名稱：電表看連線狀態，其他看連線分級 */
const METER_ROWS: Record<Health, string> = { off: '斷線', alert: '異常', warn: '歸屬錯', normal: '連線', none: '停用' }

const span = (mins: number) => (mins < 60 ? `${mins} 分` : mins < 1440 ? `${Math.round(mins / 60)} 小時` : `${(mins / 1440).toFixed(1)} 天`)

/** 圖表資料：排行列（已由差到好）換算成各種圖共用的格式 */
function chartOf(rank: Props['rank'], current: string | null, center: string, rate: number): ChartData {
  const meter = rank.kind === 'meter', unit = rank.kind === 'dcu' ? '具電表' : '台 DCU'
  const rows = rank.rows.filter((r) => meter || r.count > 0)
  const off = (r: RankRow) => Math.round((r.count * (100 - r.rate)) / 100)
  const mins = (r: RankRow) => meterById.get(r.key)?.lastMins ?? 0, lp = (r: RankRow) => meterById.get(r.key)?.lastLpMins ?? 0
  const live = rows.filter((r) => r.health !== 'none')
  const max = (f: (r: RankRow) => number) => Math.max(1e-6, ...live.map(f))
  const mOff = max(off), mA = max(meter ? mins : (r) => 100 - r.rate), mB = max(meter ? lp : (r) => r.count)
  const items = rows.map((r): Item => ({
    key: r.key, name: r.name, label: meter ? '…' + r.name.slice(-4) : plain(r.name), health: r.health, current: r.key === current,
    count: r.count, off: off(r), rate: r.rate, weight: meter ? 0.4 : off(r) / mOff,
    a: Math.min(1, (meter ? mins(r) : 100 - r.rate) / mA), b: Math.min(1, (meter ? lp(r) : r.count) / mB),
    aT: meter ? span(mins(r)) : `${(100 - r.rate).toFixed(1)}%`, bT: meter ? span(lp(r)) : n(r.count),
    detail: meter ? `${METER_ROWS[r.health]}，${span(mins(r))}前連線` : r.health === 'off' ? '斷線' : `連線率 ${r.rate.toFixed(1)}%，斷線 ${n(off(r))} ${unit}`,
  }))
  // 同一種狀態裡，越嚴重的排越前面
  const sev: Record<Health, number> = { off: 0, alert: 1, warn: 2, normal: 3, none: 4 }
  items.sort((x, y) => sev[x.health] - sev[y.health] || y.a - x.a)
  return { items, meter, center, labels: meter ? METER_ROWS : HEALTH_LABEL, rate, dims: meter ? ['未連線', 'LP 延遲'] : ['斷線率', rank.kind === 'dcu' ? '電表數' : 'DCU 數'] }
}

function analyse(sel: Selection, kpi: ScopeKpi, rank: Props['rank']): Analysis {
  if (!kpi.dcuTotal) return { text: say('目前的案別區處篩選沒有任何 DCU', '無法分析'), chart: null }

  const meter = sel.meterId ? meterById.get(sel.meterId) : undefined
  const dcu = sel.dcuId ? dcuById.get(sel.dcuId) : undefined
  if (meter) {
    const h = meterHealth(meter)
    const others = kpi.meterOffline - (h === 'off' ? 1 : 0)
    const text = h === 'none' ? say('這具電表已停用', '不列入統計')
      : h === 'off' ? say('這具電表斷線', `最後連線 ${meter.last}`, dcu && !dcu.online ? '所屬 DCU 也斷線，建議先處理 DCU'
        : others > 0 ? `同一台 DCU 另有 ${n(others)} 具斷線，建議一併檢查` : '同一台 DCU 的其他電表都正常，建議檢查這具電表')
      : h === 'warn' ? say('這具電表連線中但歸屬錯誤', `應屬 ${meter.expectedDcuId}`, `實際連到 ${meter.dcuId}`, '建議核對白名單')
      : say('這具電表連線正常', `最後連線 ${meter.last}`, others > 0 && `同一台 DCU 有 ${n(others)} 具電表斷線`)
    return { text, chart: chartOf(rank, sel.meterId, sel.dcuId ?? '', kpi.meterRate) }
  }
  if (dcu) {
    const mis = kpi.misassigned > 0 && `另有 ${n(kpi.misassigned)} 具歸屬錯誤，建議核對白名單`
    const text = !dcu.online ? say('這台 DCU 斷線', `最後連線 ${dcu.lastSeen}`, `底下 ${n(kpi.meterOffline)} 具電表斷線`, '建議優先檢查這台 DCU', mis)
      : say(dcu.state === 'disabled' ? '這台 DCU 已停用' : '這台 DCU 本身連線中',
        kpi.meterOffline ? `底下 ${n(kpi.meterTotal)} 具電表有 ${n(kpi.meterOffline)} 具斷線，連線率 ${kpi.meterRate.toFixed(1)}%，屬於${HEALTH_LABEL[classifySeverity(kpi.meterRate / 100)]}` : '底下電表全部連線', mis)
    return { text, chart: chartOf(rank, sel.meterId, sel.dcuId ?? '', kpi.meterRate) }
  }

  const scope = [sel.city ?? '全台', sel.office && plain(officeLabel(sel.office)), sel.district].filter(Boolean).pop()
  const health = classifySeverity(kpi.dcuRate / 100)
  const worst = rank.rows.filter((r) => r.health !== 'none' && r.health !== 'normal').slice(0, 3)
  const text = say(`${scope} DCU 連線率 ${kpi.dcuRate.toFixed(1)}%`, `屬於${HEALTH_LABEL[health]}`,
    kpi.dcuOffline ? `共 ${n(kpi.dcuOffline)} 台 DCU、${n(kpi.meterOffline)} 具電表斷線` : `DCU 全部連線，${n(kpi.meterOffline)} 具電表斷線`,
    worst.length > 0 && `建議優先處理${worst.map((r) => plain(r.name)).join('、')}`)
  return { text, chart: chartOf(rank, null, scope ?? '', kpi.dcuRate) }
}

export function OpsAIAgent({ sel, kpi, rank }: Props) {
  const { text, chart } = useMemo(() => analyse(sel, kpi, rank), [sel, kpi, rank])
  const { focus, setFocus } = useAiFocus()
  // 換到別的點就取消突顯
  useEffect(() => () => setFocus(null), [text, setFocus])
  return (
    <section className="ops-ai-card">
      <h2 className="ops-sec-title">AI Agent</h2>
      <TypedText key={text} text={text} />
      {chart && chart.items.length > 0 && <OpsAIChart key={'c' + text} d={chart} focus={focus} onFocus={setFocus} />}
    </section>
  )
}

/** 逐字出現。還沒打出的字先佔位但看不見，視窗高度不會邊打邊跳 */
function TypedText({ text }: { text: string }) {
  const shown = useRef<HTMLSpanElement>(null), rest = useRef<HTMLSpanElement>(null), caret = useRef<HTMLElement>(null)
  useEffect(() => {
    const put = (i: number) => {
      if (!shown.current || !rest.current || !caret.current) return
      shown.current.textContent = text.slice(0, i)
      rest.current.textContent = text.slice(i)
      caret.current.style.visibility = i < text.length ? 'visible' : 'hidden'
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { put(text.length); return }
    const t0 = performance.now()
    put(0)
    const timer = window.setInterval(() => {
      const i = Math.min(text.length, Math.floor((performance.now() - t0) / CHAR_MS))
      put(i)
      if (i >= text.length) window.clearInterval(timer)
    }, CHAR_MS)
    return () => window.clearInterval(timer)
  }, [text])
  return (
    <p className="ops-ai-text">
      <span className="sr-only" role="status">{text}</span>
      <span aria-hidden="true"><span ref={shown} /><i ref={caret} className="ops-ai-caret" /><span ref={rest} className="ops-ai-rest" /></span>
    </p>
  )
}
