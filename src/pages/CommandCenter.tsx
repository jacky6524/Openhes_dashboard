/**
 * 戰情室 —— 縣市 → 區處 → DCU → 電表 分層瀏覽（2026-12-07 提案版，3D 星系）。
 *
 *   展示版（深色 3D 星系）：全景／探索（風鈴圖）／俯視／預警／拓撲樹
 *   展示版 2.0：用白底光球呈現目前層級與下一層資料
 *   操作版（淺色）：立體鑽取／立體樹／平面樹／拓撲樹，共用圖面工具與層級資訊。
 * 資料跟著案別區處篩選。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, X, Boxes, Orbit, Sparkles, CircleDot, Siren, Network, GitFork, MonitorPlay, Wrench, Maximize2, Minimize2, AlertTriangle, Unplug, ArrowDownWideNarrow } from 'lucide-react'
import { DCUS, cityStats, classifySeverity, dcuById, fleetVersion, meterById } from '@/data/dcuFleet'
import { dcuStat } from '@/data/dcuMetrics'
import {
  alarmsOf, byWorst, dcuHealth, cityRows, dcuRows, districtRows, kpiOf, meterHealth, officeLabel, officeRows, officesOfCity, scopeDcus, scopeMeters,
  type AlarmRow, type Health, type RankRow, type Selection,
} from '@/data/commandCenter'
import { useCaseFilter } from '@/store/useCaseFilter'
import { CaseDropdown } from '@/components/CaseDropdown'
import openhesLogo from '@/assets/openhes-logo.png'
import { Galaxy3D, type GalaxyMode } from '@/components/command/Galaxy3D'
import { PriorityOrbView, type PriorityLayer } from '@/components/command/PriorityOrbView'
import type { HoverInfo } from '@/components/command/types'
import { TopologyView } from '@/components/command/TopologyView'
import { OpsTree, OpsTreeLegend } from '@/components/command/OpsTree'
import { OpsRadialTree } from '@/components/command/OpsRadialTree'
import { OpsDrill3D, type DrillDim } from '@/components/command/OpsDrill3D'
import { OpsCone3D, coneIssueSelection, DEFAULT_CONE, type ConeOpt } from '@/components/command/OpsCone3D'
import { OpsPanel, OpsCornerMap, OpsScopeSummary, meterLabel } from '@/components/command/OpsPanel'
import { OpsWorkspace, type OpsCrumb, type OpsWorkspaceTools } from '@/components/command/OpsWorkspace'
import { OpsAIAgent } from '@/components/command/OpsAIAgent'
import { MiniTaiwanMap } from '@/components/command/MiniTaiwanMap'
import { LevelGauge, type GaugeLevel } from '@/components/command/LevelGauge'
import { ConeLevelTimeline } from '@/components/command/ConeLevelTimeline'
import { SlidingMenu } from '@/components/command/SlidingMenu'
import { CC, CC_STYLE, HC, HEALTH_LABEL, PRIORITY_COLORS, SHOWCASE_COLORS } from '@/components/command/ccTheme'
import '@/components/command/commandTree.css'

type ViewMode = GalaxyMode | 'priority' | 'topo' | 'tree' | 'drill' | 'cone' | 'tree2'
type Version = 'show' | 'showcase' | 'ops'
const SHOW_MODES: { id: ViewMode; label: string; icon: JSX.Element; hint: string }[] = [
  { id: 'panorama', label: '全景', icon: <Sparkles size={15} />, hint: '全台星系：縣市繞行全台，區處與 DCU 圍繞縣市；選取後無關節點淡出。拖曳旋轉、滾輪縮放、右鍵平移' },
  { id: 'explore', label: '探索', icon: <Orbit size={15} />, hint: '風鈴圖：縣市為中心，區處為軌道，DCU 下垂；選 DCU 後逐頁展開電表' },
  { id: 'top', label: '俯視', icon: <CircleDot size={15} />, hint: '由正上方看探索場景，層級以同心軌道與星爆呈現' },
  { id: 'alarm', label: '預警', icon: <Siren size={15} />, hint: '正常節點退入背景，問題節點加紅框；上方列出問題節點可直接點選' },
  { id: 'topo', label: '拓撲樹', icon: <Network size={15} />, hint: '由左而右的隸屬關係，依狀態由差到好排序' },
]
const OPS_MODES: typeof SHOW_MODES = [
  { id: 'drill', label: '立體鑽取', icon: <Boxes size={15} />, hint: '一次看一層：點節點鑽入、點中心回上層；右上可切換探索／俯視' },
  { id: 'cone', label: '立體樹', icon: <Orbit size={15} />, hint: '從斜角探索同一棵樹，或從正上方查看放射分支' },
  { id: 'tree2', label: '立體樹 2.0', icon: <Orbit size={15} />, hint: '放射拼布：扇形長度＝電表數、顏色＝連線率分級；探索時越高＝斷線越多（示意資料）' },
  { id: 'tree', label: '平面樹', icon: <GitFork size={15} />, hint: '由上而下逐層展開；連線顏色＝連線率分級、線寬＝電表數、紅點＝異常；再點一次已選節點可收合' },
  { id: 'topo', label: '拓撲樹', icon: <Network size={15} />, hint: '由左而右的隸屬關係，依狀態由差到好排序' },
]
const ORB_HINTS: Record<GalaxyMode, string> = {
  panorama: '點選光球展開下一層・拖曳旋轉・滾輪縮放',
  explore: '從斜角查看光球與直屬分支',
  top: '從正上方查看光球與直屬分支',
  alarm: '突出異常與斷線光球，可點選告警項目',
}
const SHOWCASE_MODES: typeof SHOW_MODES = [
  { id: 'priority', label: '緊急排序', icon: <ArrowDownWideNarrow size={15} />, hint: '向下拖曳到俯視，向上回平視，左右旋轉' },
  ...SHOW_MODES,
]
const EMPTY: Selection = { city: null, office: null, district: null, dcuId: null, meterId: null }

export function CommandCenter() {
  useCaseFilter((s) => s.selectedOfficesByCase)
  return <CommandCenterBody key={fleetVersion} />
}

function CommandCenterBody() {
  const [sel, setSel] = useState<Selection>(EMPTY)
  const [ver, setVer] = useState<Version>('ops') // 2026-12-07 起以操作版為主要展示
  const [mode, setMode] = useState<ViewMode>('drill') // 一開始先打開立體鑽取
  const [dim, setDim] = useState<DrillDim>('3d')
  const [cone, setCone] = useState<ConeOpt>(DEFAULT_CONE)
  const ops = ver === 'ops'
  const showcase = ver === 'showcase'
  const priority = showcase && mode === 'priority'
  const palette = priority ? PRIORITY_COLORS : showcase ? SHOWCASE_COLORS : HC
  const isCone = ver === 'ops' && mode === 'cone'
  const issuePoster = isCone && cone.issueOnly
  const switchVer = (v: Version) => {
    setVer(v)
    if (v === 'ops') setMode('drill')
    else if (ver === 'ops' || (v === 'show' && mode === 'priority')) setMode('panorama')
    clearHighlights()
  }
  const modes = ver === 'ops' ? OPS_MODES : showcase ? SHOWCASE_MODES : SHOW_MODES
  const [hover, setHover] = useState<HoverInfo | null>(null)
  const [mapHover, setMapHover] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const now = useClock()

  // 篩選後選取的 DCU 已不在範圍 → 退回區處層
  useEffect(() => {
    if (sel.dcuId && !DCUS.some((d) => d.id === sel.dcuId)) setSel((s) => ({ ...s, dcuId: null, meterId: null }))
  }, [sel.dcuId])

  const clearHighlights = () => { setHover(null); setMapHover(null) }
  const pick = (patch: Partial<Selection>) => {
    clearHighlights()
    setSel((s) => {
      const next = { ...s, ...patch }
      return isCone ? coneIssueSelection(next, cone) : next
    })
  }
  const changeCone = (next: ConeOpt) => {
    clearHighlights()
    setCone(next)
    setSel((s) => coneIssueSelection(s, next))
  }
  const dcus = useMemo(() => scopeDcus(sel), [sel.city, sel.office, sel.district]) // eslint-disable-line react-hooks/exhaustive-deps
  const meters = useMemo(() => scopeMeters(sel), [sel.city, sel.office, sel.district, sel.dcuId]) // eslint-disable-line react-hooks/exhaustive-deps
  const kpi = useMemo(() => {
    if (sel.dcuId) { const d = dcuById.get(sel.dcuId); return d ? kpiOf([d]) : kpiOf([]) }
    return kpiOf(dcus)
  }, [sel.dcuId, dcus])
  const alarms = useMemo(() => alarmsOf(sel, sel.dcuId ? dcus.filter((d) => d.id === sel.dcuId) : dcus), [sel, dcus])

  // 右側「下層排行」：列出目前最深層的下一層
  const rank = useMemo((): { title: string; rows: RankRow[]; kind: PriorityLayer } => {
    if (!sel.city) return { title: '縣市 DCU 連線率', rows: cityRows().filter((r) => r.count).sort(byWorst), kind: 'city' }
    if (sel.dcuId) return { title: '收容電表（斷線優先）', rows: meters.map((m): RankRow => ({ key: m.id, name: m.id, sub: m.district, rate: m.online ? 100 : 0, health: meterHealth(m), count: 1 })).sort(byWorst), kind: 'meter' }
    if (!sel.office && !sel.district && officesOfCity(sel.city).length > 1) return { title: `${sel.city}・區處`, rows: officeRows(sel.city).sort(byWorst), kind: 'office' }
    if (!sel.district) return { title: `${sel.office ? officeLabel(sel.office) : sel.city}・行政區`, rows: districtRows(dcus).sort(byWorst), kind: 'district' }
    return { title: `${sel.district}・DCU`, rows: dcuRows(dcus).sort(byWorst), kind: 'dcu' }
  }, [sel, dcus, meters])
  const onAlarm = (a: AlarmRow) => pick({ city: a.city, district: a.district, office: dcuById.get(a.dcuId)?.officeCode ?? null, dcuId: a.dcuId, meterId: a.kind === 'misassigned' ? a.id.slice(4) : null })
  const onRank = (r: RankRow) => {
    if (rank.kind === 'city') pick({ city: r.key, office: null, district: null, dcuId: null, meterId: null })
    else if (rank.kind === 'office') pick({ office: r.key, dcuId: null, meterId: null })
    else if (rank.kind === 'district') pick({ district: r.key.split(':')[1], dcuId: null, meterId: null })
    else if (rank.kind === 'dcu') pick({ dcuId: r.key, meterId: null })
    else pick({ meterId: r.key })
  }

  // 層級溫度計：縣市 → 區處 → DCU → 電表，讀數＝目前焦點
  const gauge = useMemo(() => {
    const pct = (r: number) => `${(r * 100).toFixed(1)}%`
    const cs = sel.city ? cityStats().find((c) => c.name === sel.city) : undefined
    const offs = sel.city ? officesOfCity(sel.city) : []
    const og = offs.find((o) => o.code === (sel.office ?? (offs.length === 1 ? offs[0].code : null)))
    const oRate = og ? og.dcus.filter((d) => d.online).length / og.dcus.length : 0
    const d = sel.dcuId ? dcuById.get(sel.dcuId) : undefined
    const m = sel.meterId ? meterById.get(sel.meterId) : undefined
    const ds = d ? dcuStat(d.id) : undefined
    const levels: GaugeLevel[] = [
      { label: '縣市', value: sel.city, sub: cs ? pct(cs.onlineRate) : undefined, health: cs?.severity, onClick: () => pick({ office: null, district: null, dcuId: null, meterId: null }) },
      { label: '區處', value: og || sel.district ? (og ? officeLabel(og.code) : `全部區處`) + (sel.district ? `・${sel.district}` : '') : null,
        sub: og ? pct(oRate) : undefined, health: og ? classifySeverity(oRate) : undefined, onClick: () => pick({ dcuId: null, meterId: null }) },
      { label: 'DCU', value: d ? d.id : null, sub: d ? (d.online ? `${ds!.connectRate.toFixed(1)}%` : '斷線') : undefined, health: d ? dcuHealth(d) : undefined, onClick: () => pick({ meterId: null }) },
      { label: '電表', value: m ? m.id : null, sub: m ? meterLabel(meterHealth(m)) : undefined, health: m ? meterHealth(m) : undefined },
    ]
    const all = DCUS.length, on = DCUS.filter((x) => x.online).length
    const reading: { text: string; caption: string; health: Health } =
      m ? { text: meterLabel(meterHealth(m)), caption: '電表', health: meterHealth(m) }
      : d ? { text: d.online ? `${ds!.connectRate.toFixed(1)}%` : '斷線', caption: '電表連線', health: dcuHealth(d) }
      : og ? { text: pct(oRate), caption: '區處 DCU', health: classifySeverity(oRate) }
      : cs ? { text: pct(cs.onlineRate), caption: '縣市 DCU', health: cs.severity }
      : { text: pct(all ? on / all : 0), caption: '全台 DCU', health: classifySeverity(all ? on / all : 1) }
    return { levels, reading }
  }, [sel, dcus]) // eslint-disable-line react-hooks/exhaustive-deps

  const viewHint = (m: typeof SHOW_MODES[number]) => showcase && m.id in ORB_HINTS ? ORB_HINTS[m.id as GalaxyMode] : m.hint
  const modeHint = viewHint(modes.find((m) => m.id === mode)!)
  const rootCls = full ? 'fixed inset-0 z-50' : 'h-full min-h-[640px] relative'
  // 操作版：不放標題列，改成點左側中間的 OpenHES 標誌打開全畫面選單
  const [menuOpen, setMenuOpen] = useState(false)
  const atHome = !sel.city && !sel.office && !sel.district && !sel.dcuId && !sel.meterId
  const logoRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const closeMenu = () => { setMenuOpen(false); requestAnimationFrame(() => logoRef.current?.focus()) }
  useEffect(() => {
    if (!menuOpen) return
    menuRef.current?.querySelector<HTMLElement>('[data-menu-first]')?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeMenu() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [menuOpen])
  const pickMode = (id: ViewMode) => { setMode(id); clearHighlights(); if (id === 'cone') setSel((s) => coneIssueSelection(s, cone)) }
  const workspace: OpsWorkspaceTools = {
    mapDetails: <OpsPanel sel={sel} kpi={kpi} alarms={alarms} rank={rank} onRank={onRank} onAlarm={onAlarm} view={mode === 'drill' ? dim : undefined}
      mapHover={mapHover} onMapHover={setMapHover} onMapPick={(city) => pick({ ...EMPTY, city })} />,
    onCloseMap: () => setMapHover(null),
    pinMap: !!sel.city,
    cornerMap: <OpsCornerMap sel={sel} mapHover={mapHover} onMapHover={setMapHover} onMapPick={(city) => pick({ ...EMPTY, city })} />,
    scopeSummary: !issuePoster && <OpsScopeSummary sel={sel} kpi={kpi} compactMeterChart={mode === 'drill'} />,
    agent: <OpsAIAgent sel={sel} kpi={kpi} rank={rank} />,
    levelPath: !issuePoster && <ConeLevelTimeline levels={gauge.levels} reading={gauge.reading} onRoot={() => pick(EMPTY)} />,
  }

  return (
    <div data-cc={ver === 'show' ? 'dark' : showcase ? 'showcase' : 'light'} className={`${rootCls}${ops ? ' cc-tree-theme' : ''}`} style={{ background: CC.page, color: CC.text, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <style>{CC_STYLE}</style>

      {/* ---- 標題列（展示版；操作版改用全畫面選單） ---- */}
      {!ops && (
      <div id="cc-toolbar"
        className="cc-toolbar flex items-center gap-4 px-5 h-14 shrink-0" style={{ borderBottom: `var(--cc-head-rule, 1px solid ${CC.line})`, background: CC.headBg }}>
        <div className="cc-toolbar-title flex items-baseline gap-3">
          <span className="text-[20px] font-bold tracking-[4px]" style={{ textShadow: CC.glow }}>AMI 戰情室</span>
          <span className="text-xs" style={{ color: CC.sub }}>縣市 › 區處 › DCU › 電表　分層瀏覽</span>
        </div>
        <div className="flex-1" />
        <CaseDropdown />
        <SlidingMenu label="戰情室版本">
          {([
            ['ops', '操作版', <Wrench size={15} />, '立體樹、3D 鑽取和平面樹'],
            ['show', '展示版', <MonitorPlay size={15} />, '原版深色 3D 星系'],
            ['showcase', '展示版 2.0', <MonitorPlay size={15} />, '白底 3D 資料光球'],
          ] as const).map(([v, label, icon, hint]) => (
            <button type="button" key={v} data-menu-item="" onClick={() => switchVer(v)} title={hint} aria-pressed={ver === v}
              className="h-8 px-3 flex items-center gap-1.5 text-[13px] font-medium">
              {icon}{label}
            </button>
          ))}
        </SlidingMenu>
        <SlidingMenu label="戰情室視圖" className={showcase ? 'cc-showcase-views' : undefined}>
          {modes.map((m) => (
            <button type="button" key={m.id} data-menu-item="" onClick={() => { setMode(m.id); clearHighlights(); if (m.id === 'cone') setSel((s) => coneIssueSelection(s, cone)) }} title={viewHint(m)} aria-pressed={mode === m.id}
              className="h-8 px-3 flex items-center gap-1.5 text-[13px]">
              {m.icon}{m.label}
            </button>
          ))}
        </SlidingMenu>
        <span className="cc-toolbar-time cc-num text-sm w-[150px] shrink-0 text-right" style={{ color: CC.sub }}>{now}</span>
        <button onClick={() => setFull((f) => !f)} title={full ? '離開全螢幕' : '全螢幕'} className="h-9 w-9 grid place-items-center rounded-md" style={{ border: `1px solid ${CC.line}`, color: CC.sub }}>
          {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
      )}

      {/* OpenHES 標誌：全台層在左側中間，點了開選單；縣市以下移到左上角，點了回首頁（全台層） */}
      {ops && !menuOpen && (
        <button ref={logoRef} type="button" className="cc-side-logo" data-corner={atHome ? undefined : ''}
          onClick={() => (atHome ? setMenuOpen(true) : pick(EMPTY))}
          aria-haspopup={atHome ? 'dialog' : undefined} aria-expanded={atHome ? false : undefined}
          aria-label={atHome ? 'OpenHES，打開選單' : 'OpenHES，回到首頁'} title={atHome ? '打開選單' : '回到首頁'}>
          <img src={openhesLogo} alt="OpenHES" />
        </button>
      )}
      {ops && menuOpen && (
        <div ref={menuRef} className="cc-menu" role="dialog" aria-modal="true" aria-label="選單"
          onClick={(e) => { if (!(e.target as Element).closest('button, a, input, label, .cc-menu-case')) closeMenu() }}>
          <div className="cc-menu-head">
            <img src={openhesLogo} alt="OpenHES" className="cc-menu-logo" />
            <button type="button" className="cc-menu-close" onClick={closeMenu} aria-label="關閉選單">
              MENU<X size={22} strokeWidth={1.25} />
            </button>
          </div>
          <nav className="cc-menu-list" aria-label="戰情室視圖">
            {([['drill', 'Drill'], ['cone', 'Tree'], ['tree2', 'Tree 2.0'], ['tree', 'Plan'], ['topo', 'Topology']] as const).map(([id, en], i) => {
              const m = OPS_MODES.find((x) => x.id === id)!
              return (
                <button type="button" key={id} data-menu-first={i === 0 ? '' : undefined} aria-current={mode === id ? 'page' : undefined}
                  title={m.hint} onClick={() => { pickMode(id); closeMenu() }}>
                  <span className="cc-menu-en">{en}</span><span className="cc-menu-zh">（{m.label}）</span>
                </button>
              )
            })}
          </nav>
          <div className="cc-menu-foot">
            <div className="cc-menu-case"><CaseDropdown up /></div>
            <div className="cc-menu-links" aria-label="戰情室版本">
              {([['show', 'Showcase', '展示版'], ['showcase', 'Showcase 2.0', '展示版 2.0']] as const).map(([v, en, zh]) => (
                <button type="button" key={v} onClick={() => { setMenuOpen(false); switchVer(v) }}>{en}<small>（{zh}）</small><ArrowUpRight size={14} strokeWidth={1.5} /></button>
              ))}
              <button type="button" onClick={() => setFull((f) => !f)}>{full ? 'Exit full screen' : 'Full screen'}<small>（{full ? '離開全螢幕' : '全螢幕'}）</small></button>
            </div>
            <span className="cc-menu-time cc-num">{now}</span>
          </div>
        </div>
      )}

      {ops ? (
        <div className="relative flex-1 min-h-0">
          {mode === 'tree2'
            ? <OpsRadialTree sel={sel} onPick={pick} workspace={workspace} opt={cone} onChange={changeCone} />
            : isCone
            ? <OpsCone3D sel={sel} opt={cone} onChange={changeCone} onPick={pick} onHover={setHover} hoverCity={mapHover} workspace={workspace} />
            : mode === 'drill'
            ? <OpsDrill3D sel={sel} onPick={pick} onHover={setHover} hoverCity={mapHover} dim={dim} onDim={setDim} workspace={workspace} />
            : <OpsWorkspace key={mode} {...workspace} label={mode === 'topo' ? '拓撲樹' : '平面樹'} onPick={pick}
                crumbs={opsCrumbs(sel)} help={<p>{modeHint}</p>} legend={mode === 'tree' ? <OpsTreeLegend /> : undefined}>
                <div className="ops-flat-viewport" tabIndex={0} role="region" aria-label={mode === 'topo' ? '拓撲樹圖面' : '平面樹圖面'}>
                  <div className={`ops-flat-diagram${mode === 'topo' ? ' ops-topology-diagram' : ''}`} data-expanded={!!sel.city}>
                    {mode === 'topo'
                      ? <TopologyView sel={sel} dcus={dcus} meters={meters} onPick={pick} onHover={setHover} ops hoverCity={mapHover} />
                      : <OpsTree sel={sel} onPick={pick} onHover={setHover} hoverCity={mapHover} />}
                  </div>
                </div>
              </OpsWorkspace>}
        </div>
      ) : (
      <div className="cc-show-body flex-1 flex min-h-0 gap-3 p-3">
        {/* ---- 左：KPI＋篩選／健康分布＋圖例（層級路徑改成主畫面右側的溫度計）；放不下時整欄捲動 ---- */}
        <div className="cc-show-left w-[264px] shrink-0 flex flex-col gap-3 min-h-0 overflow-y-auto cc-scroll -mr-1 pr-1">

          <Panel title={sel.dcuId ? `DCU ${sel.dcuId}` : sel.city ? `${sel.city}${sel.office ? '・' + officeLabel(sel.office) : ''}${sel.district ? '・' + sel.district : ''} 範圍` : '全台範圍'}>
            <div className="grid grid-cols-2 gap-2">
              <Kpi label="DCU 數" value={kpi.dcuTotal.toLocaleString()} sub={`斷線 ${kpi.dcuOffline}`} subColor={kpi.dcuOffline > 0 ? palette.off : undefined} />
              <Kpi label="DCU 連線率" value={kpi.dcuRate.toFixed(1)} unit="%" />
              <Kpi label="電表數" value={kpi.meterTotal.toLocaleString()} sub={`斷線 ${kpi.meterOffline.toLocaleString()}`} subColor={kpi.meterOffline > 0 ? palette.off : undefined} />
              <Kpi label="電表連線率" value={kpi.meterRate.toFixed(1)} unit="%" />
              <Kpi label="LP 讀表率" value={kpi.lpRate.toFixed(1)} unit="%" />
              <Kpi label="歸屬錯誤" value={kpi.misassigned.toLocaleString()} />
            </div>
            <div className="text-[11px] mt-2" style={{ color: CC.sub }}>電表依白名單統計、排除停用</div>
          </Panel>

          {sel.meterId ? <MeterCard id={sel.meterId} palette={palette} /> : <LayerHealth sel={sel} dcus={dcus} meters={meters} palette={palette} />}
          {/* 圖例（2026-12-07 從主畫面移到左欄） */}
          <Panel title="圖例">
            <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 text-[11.5px]">
              {(['normal', 'warn', 'alert', 'off', 'none'] as Health[]).map((h) => (
                <span key={h} className="flex items-center gap-1.5 whitespace-nowrap"><i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: palette[h] }} />{HEALTH_LABEL[h]}</span>
              ))}
            </div>
          </Panel>
        </div>

        {/* ---- 中：視角主畫面 ---- */}
        <div className="cc-show-stage flex-1 min-w-0 relative rounded-lg overflow-hidden" style={{ border: `1px solid ${CC.line}`, background: CC.panel }}>
          {priority
            ? <PriorityOrbView scopeKey={[sel.city, sel.office, sel.district, sel.dcuId].join('|')}
                rows={rank.rows} layer={rank.kind} selectedId={sel.meterId} hoverCity={mapHover} onRank={onRank} onPick={pick} onHover={setHover}
                path={<ShowcasePath levels={gauge.levels} onRoot={() => pick(EMPTY)} inline />} />
            : mode === 'topo'
            ? <TopologyView sel={sel} dcus={dcus} meters={meters} onPick={pick} onHover={setHover} showcase={showcase} />
            : <Galaxy3D key={ver} sel={sel} mode={mode as GalaxyMode} onPick={pick} onHover={setHover} hoverCity={mapHover} showcase={showcase} />}
          {!priority && (showcase
            ? <ShowcasePath levels={gauge.levels} onRoot={() => pick(EMPTY)} bottom={mode === 'topo'} />
            : <LevelGauge levels={gauge.levels} reading={gauge.reading} palette={palette} light={false} onRoot={() => setSel(EMPTY)} />)}
          {!priority && !(showcase && mode === 'topo') && <div className="absolute right-3 bottom-3 text-[11px] pointer-events-none" style={{ color: CC.sub }}>{modeHint}</div>}
        </div>

        {/* ---- 右：下層排行＋告警 ---- */}
        <div className="cc-show-right w-[284px] shrink-0 flex flex-col gap-3 min-h-0">
          {rank.kind === 'city' ? (
            <Panel title="全台縣市・DCU 連線率" grow>
              <MiniTaiwanMap selected={sel.city} hovered={mapHover} onHover={setMapHover} light={showcase} palette={palette}
                onPick={(c) => { setMapHover(null); pick({ city: c, office: null, district: null, dcuId: null, meterId: null }) }} />
            </Panel>
          ) : (
          <Panel title={rank.title} grow>
            <div className="cc-scroll overflow-y-auto flex-1 min-h-0 -mr-2 pr-2">
              {rank.rows.length === 0 && <div className="text-xs py-4 text-center" style={{ color: CC.sub }}>無資料</div>}
              {rank.rows.slice(0, 300).map((r, i) => {
                const on = r.key === sel.meterId || r.key === sel.dcuId
                return (
                  <button key={r.key} onClick={() => onRank(r)} className="w-full flex items-center gap-2 h-8 px-2 rounded text-left text-[12.5px]"
                    style={on ? { background: CC.fillOn } : undefined}>
                    <span className="cc-num w-5 text-right text-[11px]" style={{ color: CC.sub }}>{i + 1}</span>
                    <i className={`w-2 h-2 rounded-full shrink-0 ${r.health === 'off' ? 'cc-blink' : ''}`} style={{ background: palette[r.health] }} />
                    <span className="flex-1 truncate whitespace-nowrap">{r.name}<span className="ml-1.5 text-[11px]" style={{ color: CC.sub }}>{r.sub}</span></span>
                    {rank.kind !== 'meter'
                      ? <span className="cc-num text-[12px] w-14 text-right" style={{ color: palette[r.health] }}>{r.health === 'off' ? '斷線' : `${r.rate.toFixed(1)}%`}</span>
                      : <span className="text-[12px] w-14 text-right" style={{ color: palette[r.health] }}>{meterLabel(r.health)}</span>}
                  </button>
                )
              })}
            </div>
          </Panel>
          )}
          <Panel title={`即時告警（${alarms.length}）`} grow>
            <div className="cc-scroll overflow-y-auto flex-1 min-h-0 -mr-2 pr-2 flex flex-col gap-1.5">
              {alarms.length === 0 && <div className="text-xs py-4 text-center" style={{ color: CC.sub }}>範圍內無告警</div>}
              {alarms.slice(0, 200).map((a) => (
                <button key={a.id} onClick={() => onAlarm(a)}
                  className="text-left rounded px-2.5 py-1.5 text-[12px]" style={{ background: 'rgba(239,68,68,.07)', borderLeft: `3px solid ${a.kind === 'dcuOffline' ? palette.off : palette.warn}` }}>
                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                    {a.kind === 'dcuOffline' ? <Unplug size={12} color={palette.off} /> : <AlertTriangle size={12} color={palette.warn} />}
                    <span className="flex-1 truncate font-medium">{a.title}</span>
                    <span className="cc-num text-[11px]" style={{ color: CC.sub }}>{a.time.replace(/-/g, '/').slice(5)}</span>
                  </div>
                  <div className="truncate text-[11px] mt-0.5" style={{ color: CC.sub }}>{a.place}</div>
                </button>
              ))}
            </div>
          </Panel>
        </div>
      </div>
      )}
      {hover && (
        ver === 'ops' || showcase ? (
          // 參考稿的白色資訊卡：標題黑字、內容灰字、左側色條＝狀態
          <div className="fixed z-[60] pointer-events-none rounded px-3 py-2 text-[12px] bg-white" style={{ left: hover.x + 14, top: hover.y - 10, boxShadow: '0 2px 10px rgba(15,23,42,.16)', borderLeft: `3px solid ${hover.color ?? CC.accent}` }}>
            <div className="font-bold mb-1" style={{ color: CC.text }}>{hover.title}</div>
            {hover.lines.map((l, i) => <div key={i} className="leading-[1.6]" style={{ color: CC.sub }}>{l}</div>)}
          </div>
        ) : (
          <div className="fixed z-[60] pointer-events-none rounded-md px-3 py-2 text-[12px]" style={{ left: hover.x + 14, top: hover.y + 14, background: CC.tip, border: `1px solid ${hover.color ?? '#38bdf8'}`, boxShadow: `0 0 16px ${hover.color ?? '#38bdf8'}55` }}>
            <div className="font-bold mb-0.5" style={{ color: hover.color ?? CC.hi }}>{hover.title}</div>
            {hover.lines.map((l, i) => <div key={i} style={{ color: CC.text }}>{l}</div>)}
          </div>
        )
      )}
    </div>
  )
}

/* ---------------- 小元件 ---------------- */

function opsCrumbs(sel: Selection): OpsCrumb[] {
  const crumbs: OpsCrumb[] = [{ key: 'root', label: '全台', pick: EMPTY }]
  if (sel.city) crumbs.push({ key: 'city', label: sel.city, pick: { ...EMPTY, city: sel.city } })
  const office = sel.office ?? (sel.dcuId ? dcuById.get(sel.dcuId)?.officeCode : undefined)
  if (office) crumbs.push({ key: 'office', label: officeLabel(office), pick: { office, district: null, dcuId: null, meterId: null } })
  if (sel.district) crumbs.push({ key: 'district', label: sel.district, pick: { dcuId: null, meterId: null } })
  if (sel.dcuId) crumbs.push({ key: 'dcu', label: sel.dcuId, pick: { meterId: null } })
  if (sel.meterId) crumbs.push({ key: 'meter', label: sel.meterId, pick: {} })
  return crumbs
}

function ShowcasePath({ levels, onRoot, bottom, inline }: { levels: GaugeLevel[]; onRoot: () => void; bottom?: boolean; inline?: boolean }) {
  const placement = inline ? 'min-w-0' : `absolute left-3 ${bottom ? 'bottom-3' : 'top-3'} max-w-[calc(100%-82px)]`
  return (
    <nav aria-label="展示版層級" className={`${placement} flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-1.5 text-[12px]`} style={{ background: CC.tip, border: `1px solid ${CC.line}` }}>
      <button type="button" onClick={onRoot} title="回到全台" className="font-semibold hover:underline" style={{ color: CC.hi }}>全台</button>
      {levels.filter((level) => level.value).map((level) => (
        <span className="flex items-center gap-2" key={level.label}>
          <span aria-hidden="true" style={{ color: CC.sub }}>›</span>
          {level.onClick
            ? <button type="button" onClick={level.onClick} className="hover:underline" style={{ color: CC.hi }}>{level.value}</button>
            : <span>{level.value}</span>}
        </span>
      ))}
    </nav>
  )
}

function Panel({ title, children, grow }: { title: string; children: React.ReactNode; grow?: boolean }) {
  return (
    <div className={`rounded-lg p-3 flex flex-col ${grow ? 'flex-1 min-h-0' : ''}`} style={{ background: CC.panel, border: `1px solid ${CC.line}`, boxShadow: CC.panelShadow }}>
      <div className="flex items-center gap-2 mb-2.5 text-[13px] font-bold tracking-wide whitespace-nowrap">
        <i className="w-1 h-3.5 rounded-sm" style={{ background: CC.accent, boxShadow: CC.glow }} />
        <span className="truncate">{title}</span>
      </div>
      {children}
    </div>
  )
}

function Kpi({ label, value, unit, sub, subColor = CC.sub }: { label: string; value: string; unit?: string; sub?: string; subColor?: string }) {
  return (
    <div className="rounded-md px-2.5 py-2" style={{ background: CC.fill, border: `1px solid ${CC.line}` }}>
      <div className="text-[11px] whitespace-nowrap" style={{ color: CC.sub }}>{label}</div>
      <div className="cc-num text-[19px] font-semibold leading-tight" style={{ textShadow: CC.glow }}>{value}<span className="text-[11px] ml-0.5" style={{ color: CC.sub }}>{unit}</span></div>
      {sub && <div className="text-[11px] whitespace-nowrap" style={{ color: subColor }}>{sub}</div>}
    </div>
  )
}

/** 各層健康分布（堆疊條）—— 一眼看出問題落在哪一層 */
function LayerHealth({ sel, dcus, meters, palette }: { sel: Selection; dcus: ReturnType<typeof scopeDcus>; meters: ReturnType<typeof scopeMeters>; palette: Record<Health, string> }) {
  const rows = useMemo(() => {
    const count = (hs: Health[]) => { const c: Record<Health, number> = { normal: 0, warn: 0, alert: 0, off: 0, none: 0 }; hs.forEach((h) => c[h]++); return c }
    return [
      { label: '縣市', c: count(cityRows().filter((r) => r.count).map((r) => r.health)) },
      { label: '行政區', c: count(sel.city ? districtRows(dcus).map((r) => r.health) : []) },
      { label: 'DCU', c: count(dcuRows(dcus).map((r) => r.health)) },
      { label: '電表', c: count(meters.map(meterHealth)) },
    ]
  }, [sel, dcus, meters])
  return (
    <Panel title="各層健康分布" grow>
      <div className="flex flex-col gap-3">
        {rows.map(({ label, c }) => {
          const total = Object.values(c).reduce((a, b) => a + b, 0)
          return (
            <div key={label}>
              <div className="flex justify-between text-[11px] mb-1" style={{ color: CC.sub }}>
                <span>{label}</span><span className="cc-num">{total.toLocaleString()}</span>
              </div>
              <div className="flex h-2.5 rounded-sm overflow-hidden" style={{ background: CC.track }}>
                {total > 0 && (['normal', 'warn', 'alert', 'off', 'none'] as Health[]).map((h) => c[h] > 0 && (
                  <div key={h} title={`${HEALTH_LABEL[h]} ${c[h]}`} style={{ width: `${(c[h] / total) * 100}%`, background: palette[h] }} />
                ))}
              </div>
            </div>
          )
        })}
        <div className="text-[11px]" style={{ color: CC.sub }}>電表列「注意」＝歸屬錯誤</div>
      </div>
    </Panel>
  )
}

function MeterCard({ id, palette }: { id: string; palette: Record<Health, string> }) {
  const m = meterById.get(id)
  if (!m) return null
  const h = meterHealth(m)
  const s = dcuStat(m.expectedDcuId)
  const rows: [string, string][] = [
    ['狀態', m.disabled ? '停用' : m.online ? '連線' : '斷線'],
    ['所在地', `${m.city}${m.district}`],
    ['收容 DCU', m.dcuId],
    ['白名單 DCU', m.expectedDcuId],
    ['最後連線', m.last.replace(/-/g, '/')],
    ['最後 LP', m.lastLp.replace(/-/g, '/')],
    ['最後 MN', m.lastMn.replace(/-/g, '/')],
    ['所屬 DCU 連線率', `${s.connectRate.toFixed(1)}%`],
  ]
  return (
    <Panel title={`電表 ${id}`} grow>
      <div className="flex items-center gap-2 mb-2">
        <span className="px-2 h-6 rounded text-[12px] grid place-items-center" style={{ background: palette[h] + '33', color: palette[h], border: `1px solid ${palette[h]}` }}>
          {meterLabel(h)}
        </span>
      </div>
      <div className="flex flex-col gap-1.5 text-[12.5px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 whitespace-nowrap"><span style={{ color: CC.sub }}>{k}</span><span className="cc-num truncate">{v}</span></div>
        ))}
      </div>
    </Panel>
  )
}

function useClock() {
  const fmt = () => {
    const d = new Date(), p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }
  const [t, setT] = useState(fmt)
  useEffect(() => { const id = setInterval(() => setT(fmt()), 1000); return () => clearInterval(id) }, [])
  return t
}
