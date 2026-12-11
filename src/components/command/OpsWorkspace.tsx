import { useId, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, HelpCircle, Map as MapIcon, X } from 'lucide-react'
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

export function OpsWorkspace({ label, onPick, crumbs, help, camera, resetCamera, pagers, back, mapDetails, onCloseMap, scopeSummary, levelPath, children }: Props) {
  const [panel, setPanel] = useState<'help' | 'map' | null>(null)
  const mapTrigger = useRef<HTMLButtonElement>(null)
  const helpTrigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const switchPanel = (next: typeof panel) => {
    if (panel === 'map' && next !== 'map') onCloseMap()
    setPanel(next)
  }
  const closePanel = () => {
    switchPanel(null)
    if (panel === 'map') mapTrigger.current?.focus()
    else helpTrigger.current?.focus()
  }
  const hasDetails = !!(scopeSummary || levelPath)

  return (
    <section data-search-stage className="cone-workspace absolute inset-0 overflow-hidden" aria-label={label}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && panel && !event.defaultPrevented) {
          event.stopPropagation()
          closePanel()
        }
      }}>
      {children}
      <div className="cone-toolbar">
        <div className="cone-search-group">
          <button ref={helpTrigger} type="button" onClick={() => switchPanel(panel === 'help' ? null : 'help')} aria-expanded={panel === 'help'}
            aria-controls={panel === 'help' ? panelId : undefined} className="cone-tool"><HelpCircle size={14} /> 說明</button>
          <button ref={mapTrigger} type="button" onClick={() => switchPanel(panel === 'map' ? null : 'map')} aria-expanded={panel === 'map'}
            aria-controls={panel === 'map' ? panelId : undefined} className="cone-tool"><MapIcon size={14} /> 地圖與排行</button>
        </div>
        <div className="cone-camera-tools">
          <SearchBox onPick={onPick} className="cone-search" />
          <div className="cone-view-and-levels">
            {camera}
            {hasDetails && <div className="cone-camera-details">{scopeSummary}{levelPath}{pagers}</div>}
          </div>
          {resetCamera}
        </div>
      </div>
      {panel && (
        <aside id={panelId} className={panel === 'map' ? 'cone-map-drawer' : 'cone-help-drawer'} aria-label={panel === 'map' ? '地圖與排行' : '操作說明'}>
          <div className="cone-drawer-heading">
            <h2 className="text-[13px] font-bold">{panel === 'map' ? '地圖與排行' : '操作說明'}</h2>
            <button type="button" onClick={closePanel} aria-label={panel === 'map' ? '關閉地圖與排行' : '關閉操作說明'}
              className="grid h-8 w-8 place-items-center rounded-md hover:bg-black/5"><X size={15} /></button>
          </div>
          {panel === 'map' ? mapDetails : <div className="cone-help-content">{help}</div>}
        </aside>
      )}
      <nav className="cone-crumbs" aria-label="目前層級">
        {back}
        {crumbs.map((node, index) => index === crumbs.length - 1
          ? <span key={node.key} aria-current="location">{node.label}</span>
          : <button type="button" key={node.key} onClick={() => onPick(node.pick)}>{node.label}<ChevronRight size={12} /></button>)}
      </nav>
      {!hasDetails && pagers && <div className="cone-pagers-overlay absolute right-3">{pagers}</div>}
    </section>
  )
}
