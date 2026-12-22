/**
 * AI Agent 小視窗：用文字（逐字出現）與圖表說明目前選到的這一點有什麼狀況。
 * 內容依畫面上的資料用規則產生；之後要接模型時，只要替換 analyse()。
 */
import { useEffect, useMemo, useRef } from 'react'
import { classifySeverity, dcuById, meterById } from '@/data/dcuFleet'
import { meterHealth, officeLabel, type Health, type RankRow, type ScopeKpi, type Selection } from '@/data/commandCenter'
import { useAiFocus } from './aiFocus'
import { HEALTH_LABEL } from './ccTheme'
import { OpsForceGraph, type GraphNode } from './OpsForceGraph'

const CHAR_MS = 28
interface Analysis { text: string; center: string; nodes: GraphNode[] }
interface Props { sel: Selection; kpi: ScopeKpi; rank: { rows: RankRow[]; kind: string } }

const n = (v: number) => v.toLocaleString()
const plain = (s: string) => s.replace(/\(\d+\)$/, '')

/** 整段說明只在最後用一個句點 */
const say = (...parts: (string | false | 0 | null | undefined)[]) => parts.filter(Boolean).join('，') + '。'

const pickRows = (rows: RankRow[]) => rows.map(({ key, name }) => ({ key, name }))
/** 一張圖最多畫幾個點；其餘看排行表 */
const MAX_NODES = 10, MAX_METERS = 7

/** DCU：電表分成連線／斷線／停用三組，斷線的再逐具接出來 */
function meterGraph(rows: RankRow[], current: string | null): GraphNode[] {
  const group = (id: string, label: string, health: Health, hit: (r: RankRow) => boolean) => {
    const list = rows.filter(hit)
    return { id, label: `${label} ${n(list.length)} 具`, detail: `${n(list.length)} 具電表`, health, size: list.length / Math.max(1, rows.length), rows: pickRows(list), list }
  }
  const groups = [
    group('off', '斷線', 'off', (r) => r.health === 'off'),
    group('on', '連線', 'normal', (r) => r.health !== 'off' && r.health !== 'none'),
    group('none', '停用', 'none', (r) => r.health === 'none'),
  ].filter((g) => g.list.length)
  return groups.flatMap(({ list, ...g }) => {
    const one = list.filter((r) => r.key === current)
    const kids = g.id === 'off' ? [...one, ...list.filter((r) => r.key !== current)].slice(0, MAX_METERS) : one
    return [g, ...kids.map((r): GraphNode => ({ id: r.key, label: '…' + r.name.slice(-4), detail: `${r.name} ${HEALTH_LABEL[r.health]}`, health: r.health, size: 0, parent: g.id, current: r.key === current, rows: pickRows([r]) }))]
  })
}

/** 縣市／區處／行政區／DCU：最差的幾個，圓點越大斷線越多 */
function rankGraph(rows: RankRow[], kind: string): GraphNode[] {
  const list = rows.filter((r) => r.health !== 'none').slice(0, MAX_NODES)
  const off = (r: RankRow) => Math.round((r.count * (100 - r.rate)) / 100), max = Math.max(1, ...list.map(off))
  return list.map((r) => ({
    id: r.key, label: plain(r.name), health: r.health, size: off(r) / max, rows: pickRows([r]),
    detail: r.health === 'off' ? '斷線' : `連線率 ${r.rate.toFixed(1)}%，斷線 ${n(off(r))} ${kind === 'dcu' ? '具電表' : '台 DCU'}`,
  }))
}

function analyse(sel: Selection, kpi: ScopeKpi, rank: Props['rank']): Analysis {
  if (!kpi.dcuTotal) return { text: say('目前的案別區處篩選沒有任何 DCU', '無法分析'), center: '', nodes: [] }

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
    return { text, center: sel.dcuId ?? '', nodes: meterGraph(rank.rows, sel.meterId) }
  }
  if (dcu) {
    const mis = kpi.misassigned > 0 && `另有 ${n(kpi.misassigned)} 具歸屬錯誤，建議核對白名單`
    const text = !dcu.online ? say('這台 DCU 斷線', `最後連線 ${dcu.lastSeen}`, `底下 ${n(kpi.meterOffline)} 具電表斷線`, '建議優先檢查這台 DCU', mis)
      : say(dcu.state === 'disabled' ? '這台 DCU 已停用' : '這台 DCU 本身連線中',
        kpi.meterOffline ? `底下 ${n(kpi.meterTotal)} 具電表有 ${n(kpi.meterOffline)} 具斷線，連線率 ${kpi.meterRate.toFixed(1)}%，屬於${HEALTH_LABEL[classifySeverity(kpi.meterRate / 100)]}` : '底下電表全部連線', mis)
    return { text, center: sel.dcuId ?? '', nodes: meterGraph(rank.rows, sel.meterId) }
  }

  const scope = [sel.city ?? '全台', sel.office && plain(officeLabel(sel.office)), sel.district].filter(Boolean).pop()
  const health = classifySeverity(kpi.dcuRate / 100)
  const worst = rank.rows.filter((r) => r.health !== 'none' && r.health !== 'normal').slice(0, 3)
  const text = say(`${scope} DCU 連線率 ${kpi.dcuRate.toFixed(1)}%`, `屬於${HEALTH_LABEL[health]}`,
    kpi.dcuOffline ? `共 ${n(kpi.dcuOffline)} 台 DCU、${n(kpi.meterOffline)} 具電表斷線` : `DCU 全部連線，${n(kpi.meterOffline)} 具電表斷線`,
    worst.length > 0 && `建議優先處理${worst.map((r) => plain(r.name)).join('、')}`)
  return { text, center: scope ?? '', nodes: rankGraph(rank.rows, rank.kind) }
}

export function OpsAIAgent({ sel, kpi, rank }: Props) {
  const { text, center, nodes } = useMemo(() => analyse(sel, kpi, rank), [sel, kpi, rank])
  const { focus, setFocus } = useAiFocus()
  // 換到別的點就取消突顯
  useEffect(() => () => setFocus(null), [text, setFocus])
  return (
    <section className="ops-ai-card">
      <h2 className="ops-sec-title">AI Agent</h2>
      <TypedText key={text} text={text} />
      {nodes.length > 0 && <OpsForceGraph center={center} nodes={nodes} focus={focus} onFocus={(g) => setFocus(g && { id: g.id, rows: g.rows })} />}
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
