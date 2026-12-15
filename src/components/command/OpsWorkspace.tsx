import { useId, useRef, useState, type ReactNode } from 'react'
import { Gauge, HelpCircle, Map as MapIcon, SlidersHorizontal, X } from 'lucide-react'
import type { Selection } from '@/data/commandCenter'
import { SearchBox } from './Galaxy3D'

export interface OpsWorkspaceTools {
  mapDetails: ReactNode
  onCloseMap: () => void
  scopeSummary: ReactNode
  levelPath: ReactNode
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

export function OpsWorkspace({ label, onPick, crumbs, help, camera, resetCamera, pagers, back, mapDetails, onCloseMap, scopeSummary, levelPath, children }: Props) {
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
  const tool = (id: Pop, icon: ReactNode, text: string) => (
    <button ref={(el) => { triggers.current[id] = el }} type="button" className="cone-tool" onClick={() => switchPanel(panel === id ? null : id)}
      aria-expanded={panel === id} aria-controls={panel === id ? panelId : undefined}>{icon} {text}</button>
  )

  return (
    <section data-search-stage data-filters-open={panel === 'filters'} className="cone-workspace absolute inset-0 overflow-hidden" aria-label={label}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && panel && !event.defaultPrevented) {
          event.stopPropagation()
          closePanel()
        }
      }}>
      {children}
      {/* 右下：說明、地圖與排行、範圍指標｜搜尋、視角、置中、篩選 */}
      <div className="cone-bottom-tools">
        {tool('help', <HelpCircle size={14} />, '說明')}
        {tool('map', <MapIcon size={14} />, '地圖與排行')}
        {hasDetails && tool('details', <Gauge size={14} />, '指標')}
        <span className="cone-bottom-sep" aria-hidden="true" />
        <SearchBox onPick={onPick} className="cone-search" />
        {camera}
        {resetCamera}
        {tool('filters', <SlidersHorizontal size={14} />, '篩選')}
      </div>
      {(panel === 'help' || panel === 'map') && (
        <aside id={panelId} className={panel === 'map' ? 'cone-map-drawer' : 'cone-help-drawer'} aria-label={panel === 'map' ? '地圖與排行' : '操作說明'}>
          <div className="cone-drawer-heading">
            <h2 className="text-[13px] font-bold">{panel === 'map' ? '地圖與排行' : '操作說明'}</h2>
            <button type="button" onClick={closePanel} aria-label={panel === 'map' ? '關閉地圖與排行' : '關閉操作說明'}
              className="grid h-8 w-8 place-items-center rounded-md hover:bg-black/5"><X size={15} /></button>
          </div>
          {panel === 'map' ? mapDetails : <div className="cone-help-content">{help}</div>}
        </aside>
      )}
      {panel === 'details' && hasDetails && (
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
