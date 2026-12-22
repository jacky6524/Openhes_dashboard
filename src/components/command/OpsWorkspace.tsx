import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Gauge, HelpCircle, Map as MapIcon, SlidersHorizontal, X, ListOrdered } from 'lucide-react'
import type { Selection } from '@/data/commandCenter'
import { SearchBox } from './Galaxy3D'

export interface OpsWorkspaceTools {
  mapDetails: ReactNode
  onCloseMap: () => void
  scopeSummary: ReactNode
  levelPath: ReactNode
  /** 縣市以下：地圖與排行固定在右側，不能關，主畫面讓出位置 */
  pinMap?: boolean
  /** 地圖固定時：地圖單獨放右上角，原位置換成範圍指標 */
  cornerMap?: ReactNode
}

export interface OpsCrumb {
  key: string
  label: string
  pick: Partial<Selection>
}

interface Props extends OpsWorkspaceTools {
  label: string
  onPick: (patch: Partial<Selection>) => void
  crumbs: OpsCrumb[]
  help: ReactNode
  camera?: ReactNode
  resetCamera?: ReactNode
  pagers?: ReactNode
  /** 放在麵包屑最前面的返回鈕（不在最上層時才給） */
  back?: ReactNode
  children: ReactNode
}

type Pop = 'help' | 'map' | 'details' | 'filters'

export function OpsSideInfo({ side, summary, children }: { side: 'left' | 'right'; summary: ReactNode; children: ReactNode }) {
  return (
    <div className="cone-side-info" data-side={side}>
      <div className="cone-side-body">{children}</div>
      {summary && <div className="cone-side-summary cone-plain">{summary}</div>}
    </div>
  )
}

export function OpsWorkspace({ label, onPick, crumbs, help, camera, resetCamera, pagers, back, mapDetails, onCloseMap, scopeSummary, levelPath, pinMap, children }: Props) {
  // 右下角的按鈕一次只展開一個：說明、地圖與排行、範圍指標、篩選
  const [panel, setPanel] = useState<Pop | null>(null)
  const triggers = useRef<Partial<Record<Pop, HTMLButtonElement | null>>>({})
  const panelId = useId()
  const switchPanel = (next: Pop | null) => {
    if (panel === 'map' && next !== 'map') onCloseMap()
    setPanel(next)
  }
  const closePanel = () => {
    const was = panel
    switchPanel(null)
    if (was) triggers.current[was]?.focus()
  }
  const hasDetails = !!scopeSummary
  // 地圖與排行放在旁欄資訊（大標、跨台連線卡）的另一側，兩者不打結：旁欄在右，地圖就換到左邊，反之亦然
  const stageRef = useRef<HTMLDivElement>(null)
  const [dockSide, setDockSide] = useState<'left' | 'right'>('right')
  // 旁欄裡已經放了指標時，右下的「指標」按鈕就不用了
  const [summaryInline, setSummaryInline] = useState(false)
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const check = () => {
      const side = stage.querySelector<HTMLElement>('.cone-side-info')?.dataset.side
      setDockSide(side === 'right' ? 'left' : 'right')
      setSummaryInline(!!stage.querySelector('.cone-side-summary'))
    }
    check()
    const mo = new MutationObserver(check)
    mo.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-side'] })
    return () => mo.disconnect()
  }, [])
  // 地圖與排行面板：面板內容＋篩選當成一整塊，緊湊排列後在畫面上下置中
  const wsRef = useRef<HTMLElement>(null)
  const toolsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const ws = wsRef.current, tools = toolsRef.current
    if (!ws || !tools) return
    const measure = () => { ws.style.setProperty('--ops-tools-height', `${tools.offsetHeight}px`) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(tools)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const ws = wsRef.current
    if (!ws || !pinMap) return
    const fit = () => {
      const panel = ws.querySelector<HTMLElement>('.cone-map-dock > .cc-ops-panel')
      const filters = ws.querySelector<HTMLElement>('.cone-filters')
      if (!panel) return
      const H = ws.clientHeight, h = panel.scrollHeight, f = filters && getComputedStyle(filters).display !== 'none' ? filters.offsetHeight : 0
      const tools = toolsRef.current
      const toolClearance = tools && ws.querySelector('.ops-meter-summary') ? H - tools.offsetTop + 12 : 58
      const pad = Math.max(58, toolClearance, (H - h - f - 16) / 2)
      ws.style.setProperty('--stack-pad', `${Math.round(pad)}px`)
      ws.style.setProperty('--stack-filters', `${f}px`)
      // 讓另一側的地圖／資訊欄頂端和玻璃直帶的第一個內容精確齊高。
      const panelTop = panel.getBoundingClientRect().top - ws.getBoundingClientRect().top
      ws.style.setProperty('--stack-content-top', `${Math.round(Math.max(12, panelTop))}px`)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(ws)
    const mo = new MutationObserver(() => requestAnimationFrame(fit))
    mo.observe(ws, { subtree: true, childList: true })
    const t = setInterval(fit, 800)
    return () => { ro.disconnect(); mo.disconnect(); clearInterval(t) }
  }, [pinMap])
  // 電表層：滾輪就是電表，移到層級路徑最右端取代「電表」那一格，橫線一路接進滾輪
  useEffect(() => {
    const ws = wsRef.current
    if (!ws) return
    const place = () => {
      const dock = ws.querySelector<HTMLElement>('.cone-level-dock'), dial = ws.querySelector<HTMLElement>('.cone-meter-dial')
      if (!dock) return
      if (!dial) { delete dock.dataset.dialEnd; return }
      const parent = (dial.offsetParent as HTMLElement | null) ?? ws
      const d = dock.getBoundingClientRect(), p = parent.getBoundingClientRect(), w = dial.offsetWidth
      if (d.width - w < 320) { delete dock.dataset.dialEnd; dial.style.removeProperty('--dial-x'); delete dial.dataset.atEnd; return }
      dial.style.setProperty('--dial-x', `${Math.round(d.right - p.left - w)}px`)
      dial.dataset.atEnd = 'true'
      dock.dataset.dialEnd = 'true'
      dock.style.setProperty('--dial-w', `${w}px`)
    }
    place()
    const t = setInterval(place, 400)
    return () => clearInterval(t)
  }, [])
  const tool = (id: Pop, icon: ReactNode, text: string) => (
    <button ref={(el) => { triggers.current[id] = el }} type="button" className="cone-tool" onClick={() => switchPanel(panel === id ? null : id)}
      aria-expanded={panel === id} aria-controls={panel === id ? panelId : undefined}>{icon} {text}</button>
  )

  return (
    <section ref={wsRef} data-search-stage data-filters-open={panel === 'filters'} data-map-docked={pinMap ? dockSide : undefined} className="cone-workspace absolute inset-0 overflow-hidden" aria-label={label}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && panel && !event.defaultPrevented) {
          event.stopPropagation()
          closePanel()
        }
      }}>
      {/* 主畫面：地圖固定在右側時往左縮，圖面跟著重新置中 */}
      <div ref={stageRef} className="cone-stage">{children}</div>
      {pinMap && (
        <aside className="cone-map-dock" aria-label="地圖與排行">
          <div className="cone-drawer-heading"><h2 className="ops-sec-title">地圖與排行</h2></div>
          {scopeSummary && <div className="cone-dock-summary cone-side-summary cone-plain">{scopeSummary}</div>}
          {mapDetails}
        </aside>
      )}
      {/* 右下：說明、地圖與排行、範圍指標｜搜尋、視角、置中、篩選 */}
      <div ref={toolsRef} className="cone-bottom-tools">
        {tool('help', <HelpCircle size={14} />, '說明')}
        {!pinMap && tool('map', <MapIcon size={14} />, '地圖與排行')}
        {hasDetails && !summaryInline && !pinMap && tool('details', <Gauge size={14} />, '指標')}
        <span className="cone-bottom-sep" aria-hidden="true" />
        <SearchBox onPick={onPick} className="cone-search" />
        {camera}
        {resetCamera}
        {pinMap ? tool('filters', <ListOrdered size={14} />, '排行') : tool('filters', <SlidersHorizontal size={14} />, '篩選')}
      </div>
      {(panel === 'help' || (panel === 'map' && !pinMap)) && (
        <aside id={panelId} className={panel === 'map' ? 'cone-map-drawer' : 'cone-help-drawer'} aria-label={panel === 'map' ? '地圖與排行' : '操作說明'}>
          <div className="cone-drawer-heading">
            <h2 className="ops-sec-title">{panel === 'map' ? '地圖與排行' : '操作說明'}</h2>
            <button type="button" onClick={closePanel} aria-label={panel === 'map' ? '關閉地圖與排行' : '關閉操作說明'}
              className="grid h-8 w-8 place-items-center rounded-md hover:bg-black/5"><X size={15} /></button>
          </div>
          {panel === 'map' ? mapDetails : <div className="cone-help-content">{help}</div>}
        </aside>
      )}
      {panel === 'details' && hasDetails && !summaryInline && (
        <div id={panelId} className="cone-details-pop" role="region" aria-label="範圍指標">
          <div className="cone-camera-details">{scopeSummary}</div>
        </div>
      )}
      {/* 層級路徑常駐在主畫面左下角（電表轉盤在它右邊，互不重疊） */}
      {levelPath && <div className="cone-level-dock">{levelPath}</div>}
      {/* 麵包屑不顯示，只留返回鈕；層級看左下角的層級路徑 */}
      {back && <nav className="cone-crumbs" aria-label="返回上一層">{back}</nav>}
      <span className="sr-only" aria-live="polite">{crumbs.map((c) => c.label).join(' › ')}</span>
      {pagers && <div className="cone-pagers-overlay absolute right-3">{pagers}</div>}
    </section>
  )
}
