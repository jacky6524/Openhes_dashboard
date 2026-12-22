/** AI Agent 的圖表：目前選用的那一種，加上「換圖表」挑選畫面 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { AI_CHARTS, H, W, type ChartDef } from './aiCharts'
import { Ctx, T, type ChartProps } from './aiChartKit'

const SAVE = 'openhes.ai.chart'
const saved = () => { try { return localStorage.getItem(SAVE) } catch { return null } }

function Chart({ def, ...p }: ChartProps & { def: ChartDef }) {
  const [tip, setTip] = useState<string | null>(null)
  const ctx = useMemo(() => ({ focus: p.focus, onFocus: p.onFocus, tip: setTip }), [p.focus, p.onFocus])
  if (def.raw) return <>{def.draw(p)}</>
  return (
    <Ctx.Provider value={ctx}>
      <svg viewBox={`0 0 ${W} ${H}`} className="ops-ai-chart" data-tip={!!tip} role="group" aria-label={def.name}>
        {def.draw(p)}
        {tip && <T x={W} y={9} textAnchor="end" fontWeight={700}>{tip}</T>}
      </svg>
    </Ctx.Provider>
  )
}

export function OpsAIChart(p: ChartProps) {
  const list = AI_CHARTS.filter((c) => !c.ok || c.ok(p.d))
  const [id, setId] = useState(() => saved() ?? 'bubble')
  const [open, setOpen] = useState(() => location.hash === '#charts')
  const bar = useRef<HTMLDivElement>(null)
  const k = Math.max(0, list.findIndex((c) => c.id === id)), def = list[k]
  const close = () => { setOpen(false); if (location.hash === '#charts') history.replaceState(null, '', location.pathname + location.search) }
  const use = (c: ChartDef) => { setId(c.id); p.onFocus(null); try { localStorage.setItem(SAVE, c.id) } catch { /* 私密視窗：只在這次有效 */ } }
  const go = (n: number) => use(list[(k + n + list.length) % list.length])
  const no = (c: ChartDef) => AI_CHARTS.indexOf(c) + 1
  return (
    <>
      <div ref={bar} className="ops-ai-switch">
        <button type="button" onClick={() => go(-1)} aria-label="上一種圖表"><ChevronLeft size={14} /></button>
        <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog">{no(def)}　{def.name}</button>
        <button type="button" onClick={() => go(1)} aria-label="下一種圖表"><ChevronRight size={14} /></button>
      </div>
      <Chart key={def.id} def={def} {...p} />
      {open && createPortal(<Picker {...p} list={list} no={no} now={def.id} onUse={(c) => { use(c); close() }} onClose={close} />, bar.current?.closest('.cc-tree-theme') ?? document.body)}
    </>
  )
}

function Picker({ d, list, no, now, onUse, onClose }: ChartProps & { list: ChartDef[]; no: (c: ChartDef) => number; now: string; onUse: (c: ChartDef) => void; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    close.current?.focus()
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', esc, true)
    return () => { window.removeEventListener('keydown', esc, true); back?.focus?.() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const kinds = [...new Set(list.map((c) => c.kind))]
  return (
    <div className="ops-ai-picker" role="dialog" aria-modal="true" aria-label="挑選 AI Agent 圖表">
      <div className="ops-ai-picker-head"><h2 className="ops-sec-title">挑選圖表　{d.center}</h2><button ref={close} type="button" onClick={onClose} aria-label="關閉"><X size={18} /></button></div>
      {kinds.map((kind) => (
        <section key={kind}>
          <h3 className="ops-sec-title">{kind}</h3>
          <div className="ops-ai-picker-grid">
            {list.filter((c) => c.kind === kind).map((c) => (
              <div key={c.id} className="ops-ai-card-pick" role="button" tabIndex={0} aria-pressed={c.id === now} aria-label={`${no(c)} ${c.name}`} onClick={() => onUse(c)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onUse(c) } }}>
                <b>{no(c)}　{c.name}</b>
                <div className="ops-ai-card-art" aria-hidden="true"><Chart def={c} d={d} focus={null} onFocus={() => {}} /></div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
