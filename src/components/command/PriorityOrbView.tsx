import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { RotateCw } from 'lucide-react'
import type { Health, RankRow, Selection } from '@/data/commandCenter'
import { dcuById, meterById } from '@/data/dcuFleet'
import { HEALTH_LABEL, PRIORITY_COLORS } from './ccTheme'
import { SearchBox } from './Galaxy3D'
import { layoutPrioritySpiral, SIDE_ELEVATION, spiralProjection, TOP_ELEVATION, visibleSpiralLabels, type ProjectedSpiralPoint, type SpiralView } from './prioritySpiralLayout'
import { SlidingMenu } from './SlidingMenu'
import type { HoverInfo } from './types'
import './priorityOrbView.css'

const PRIORITY: Health[] = ['off', 'alert', 'warn', 'normal', 'none']
const LAYER_NAMES = { city: '縣市', office: '區處', district: '行政區', dcu: 'DCU', meter: '電表' }
export type PriorityLayer = keyof typeof LAYER_NAMES

interface Props {
  rows: RankRow[]
  layer: PriorityLayer
  selectedId: string | null
  hoverCity: string | null
  onRank: (row: RankRow) => void
  onPick: (patch: Partial<Selection>) => void
  onHover: (hover: HoverInfo | null) => void
  path: ReactNode
  scopeKey: string
}

function statusLabel(health: Health, layer: PriorityLayer) {
  if (layer === 'meter' && health === 'warn') return '歸屬錯誤'
  if ((layer === 'meter' || layer === 'dcu') && health === 'none') return '停用'
  return HEALTH_LABEL[health]
}

function nodeFrequency(row: RankRow, layer: PriorityLayer) {
  if (layer === 'dcu') return dcuById.get(row.key)?.freq
  if (layer === 'meter') {
    const meter = meterById.get(row.key)
    return meter ? dcuById.get(meter.dcuId)?.freq : undefined
  }
}

function paintGuide(ctx: CanvasRenderingContext2D, points: ProjectedSpiralPoint[], color: string, top: number, bottom: number, tilt: number) {
  ctx.strokeStyle = color
  for (const front of [false, true]) {
    ctx.globalAlpha = (front ? 0.54 : 0.19) * (1 - tilt) + 0.44 * tilt
    ctx.beginPath()
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      if (Math.max(a.y, b.y) < top || Math.min(a.y, b.y) > bottom || ((a.depth + b.depth >= 0) !== front)) continue
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
    }
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

function paintAxis(ctx: CanvasRenderingContext2D, start: ProjectedSpiralPoint, end: ProjectedSpiralPoint) {
  ctx.strokeStyle = '#d8cbd5'
  ctx.beginPath()
  if (end.y - start.y < 11) {
    ctx.arc(start.x, (start.y + end.y) / 2, 4.5, 0, Math.PI * 2)
  } else {
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    ctx.moveTo(end.x - 4, end.y - 4)
    ctx.lineTo(end.x, end.y)
    ctx.lineTo(end.x + 4, end.y - 4)
  }
  ctx.stroke()
}

export function PriorityOrbView({ rows, layer, selectedId, hoverCity, onRank, onPick, onHover, path, scopeKey }: Props) {
  const chart = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const guide = useRef<HTMLCanvasElement>(null)
  const yaw = useRef(0)
  const elevation = useRef(SIDE_ELEVATION)
  const tween = useRef<{ from: number; to: number; start: number } | null>(null)
  const redraw = useRef<() => void>(() => {})
  const inspecting = useRef(false)
  const dragging = useRef<{ id: number; x: number; y: number; yaw: number; elevation: number; moved: boolean } | null>(null)
  const [width, setWidth] = useState(520)
  const [spin, setSpin] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [view, setView] = useState<SpiralView | 'orbit'>('side')
  const [outlineMode, setOutlineMode] = useState<'status' | 'frequency'>('status')
  const [hoveredFrequency, setHoveredFrequency] = useState<number>()
  const [focusedFrequency, setFocusedFrequency] = useState<number>()
  // Reuse the ranking's established order within each health band.
  const bands = useMemo(() => {
    const groups = new Map(PRIORITY.map((health) => [health, [] as RankRow[]]))
    for (const row of rows) groups.get(row.health)!.push(row)
    return [...groups].filter(([, group]) => group.length > 0)
  }, [rows])
  const scene = useMemo(() => layoutPrioritySpiral(bands.map(([, group]) => group.length), width), [bands, width])
  const shownFrequency = hoveredFrequency ?? focusedFrequency
  const hasFrequencies = layer === 'dcu' || layer === 'meter'
  const layerName = LAYER_NAMES[layer]

  useLayoutEffect(() => {
    const el = chart.current!
    const measure = () => {
      const size = Math.round(el.getBoundingClientRect().width)
      if (size > 0) setWidth(size)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    inspecting.current = false
    setHoveredFrequency(undefined)
    setFocusedFrequency(undefined)
  }, [scopeKey])

  useLayoutEffect(() => {
    const el = chart.current!
    const viewport = scroll.current!
    const canvas = guide.current
    if (!canvas) { el.style.height = ''; return }
    const ctx = canvas.getContext('2d')
    const items = Array.from(el.querySelectorAll<HTMLElement>('.priority-nodes li'))
    const worldNodes = scene.turns.flatMap((turn) => turn.nodes)
    const orbFit = Math.max(0.62, Math.min(1, Math.sqrt(width / Math.max(1, worldNodes.length * 30))))
    const scale = Math.min(1.6, window.devicePixelRatio || 1)
    let displayedView: SpiralView | 'orbit' | undefined

    const draw = () => {
      const camera = spiralProjection(width, scene, yaw.current, elevation.current)
      const height = `${camera.height}px`
      if (el.style.height !== height) el.style.height = height
      el.style.setProperty('--priority-orb-scale', String(1 + (orbFit - 1) * camera.tilt))
      const nextView = elevation.current === TOP_ELEVATION ? 'top' : elevation.current === SIDE_ELEVATION ? 'side' : 'orbit'
      if (nextView !== displayedView) { displayedView = nextView; setView(nextView) }

      const nodes = worldNodes.map(camera.project)
      const labels = visibleSpiralLabels(nodes)
      items.forEach((item, index) => {
        const point = nodes[index]
        item.style.transform = `translate3d(${point.x.toFixed(2)}px, ${point.y.toFixed(2)}px, 0) translate(-50%, -26px)`
        item.style.zIndex = String(Math.round((point.depth + 1) * 24) + 1)
        item.style.setProperty('--orb-depth', (0.94 + point.depth * 0.13).toFixed(3))
        item.toggleAttribute('data-label-obscured', !labels.has(point))
      })
      if (!ctx) return

      // Keep the canvas at viewport size even when a scope has many spiral turns.
      const top = Math.max(0, Math.floor(viewport.getBoundingClientRect().top - el.getBoundingClientRect().top) - 12)
      const brushHeight = viewport.clientHeight + 24
      const pxWidth = Math.ceil(width * scale), pxHeight = Math.ceil(brushHeight * scale)
      if (canvas.width !== pxWidth) canvas.width = pxWidth
      if (canvas.height !== pxHeight) canvas.height = pxHeight
      canvas.style.top = `${top}px`
      canvas.style.height = `${brushHeight}px`
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, width, brushHeight)
      ctx.translate(0, -top)
      ctx.lineWidth = 1
      paintAxis(ctx, camera.project({ x: 0, y: 15, z: 0 }), camera.project({ x: 0, y: scene.height - 15, z: 0 }))
      ctx.lineWidth = 1.3
      scene.turns.forEach((turn, index) => {
        paintGuide(ctx, turn.guide.map(camera.project), PRIORITY_COLORS[bands[index][0]], top, top + brushHeight, camera.tilt)
      })
    }
    redraw.current = draw
    viewport.addEventListener('scroll', draw, { passive: true })
    const observer = new ResizeObserver(draw)
    observer.observe(viewport)
    draw()

    let last = performance.now()
    let frame = 0
    const animate = (now: number) => {
      const motion = tween.current
      const rotating = spin && !dragging.current && !inspecting.current
      if (motion) {
        const progress = Math.min(1, (now - motion.start) / 280)
        if (progress >= 1) {
          elevation.current = motion.to
          tween.current = null
        } else {
          elevation.current = motion.from + (motion.to - motion.from) * (1 - Math.pow(1 - progress, 3))
        }
      }
      if (rotating) yaw.current = (yaw.current + Math.min(now - last, 40) * 0.00036) % (2 * Math.PI)
      if (motion || rotating) draw()
      last = now
      frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
    return () => {
      redraw.current = () => {}
      cancelAnimationFrame(frame)
      observer.disconnect()
      viewport.removeEventListener('scroll', draw)
    }
  }, [bands, scene, width, spin])

  const moveToView = (target: SpiralView) => {
    onHover(null)
    const to = target === 'top' ? TOP_ELEVATION : SIDE_ELEVATION
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      tween.current = null
      elevation.current = to
      redraw.current()
    } else {
      tween.current = { from: elevation.current, to, start: performance.now() }
    }
  }

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return
    if (event.pointerType !== 'mouse' && (event.target as HTMLElement).closest('button')) return
    tween.current = null
    dragging.current = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: yaw.current, elevation: elevation.current, moved: false }
  }
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const start = dragging.current
    if (start?.id !== event.pointerId) return
    const dx = event.clientX - start.x, dy = event.clientY - start.y
    if (!start.moved) {
      if (Math.hypot(dx, dy) < 5) return
      start.moved = true
      event.currentTarget.setPointerCapture(event.pointerId)
      setSpin(false)
      setHoveredFrequency(undefined)
      onHover(null)
    }
    yaw.current = start.yaw + dx * 0.009
    if (event.pointerType === 'mouse') {
      const angle = start.elevation + dy * (TOP_ELEVATION - SIDE_ELEVATION) / 144
      elevation.current = Math.max(SIDE_ELEVATION, Math.min(TOP_ELEVATION, angle))
    }
    redraw.current()
  }
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current?.id === event.pointerId) dragging.current = null
  }

  return (
    <div className="priority-view" data-search-stage>
      <div className="priority-toolbar">
        {path}
        <SearchBox className="priority-search" onPick={onPick} />
      </div>
      <div ref={scroll} className="priority-scroll cc-scroll" aria-label="緊急排序光球圖">
        <div className="priority-chart">
          <header className="priority-header">
            <div>
              <h2>緊急程度</h2>
              <p>{layerName} <b className="cc-num">{rows.length.toLocaleString()}</b></p>
            </div>
            <div className="priority-outline-controls">
              <button type="button" className="priority-spin" aria-pressed={spin} aria-label={spin ? '停止自轉' : '自動旋轉'} title={spin ? '停止自轉' : '自動旋轉'}
                onClick={() => setSpin((on) => !on)}><RotateCw size={15} aria-hidden="true" /></button>
              <SlidingMenu label="螺旋視角">
                <button type="button" data-menu-item="" aria-pressed={view === 'side'} onClick={() => moveToView('side')}>平視</button>
                <button type="button" data-menu-item="" aria-pressed={view === 'top'} onClick={() => moveToView('top')}>俯視</button>
              </SlidingMenu>
              <SlidingMenu label="描邊模式">
                <button type="button" data-menu-item="" aria-pressed={outlineMode === 'status'} onClick={() => setOutlineMode('status')}>狀態</button>
                <button type="button" data-menu-item="" aria-pressed={outlineMode === 'frequency'} onClick={() => setOutlineMode('frequency')}>頻點</button>
              </SlidingMenu>
            </div>
          </header>
          {outlineMode === 'frequency' && rows.length > 0 && (
            <p className="priority-frequency-hint">{hasFrequencies ? '指向光球查看同頻節點。' : '點進 DCU 層級查看頻點。'}</p>
          )}
          {bands.length > 0 && (
            <div className="priority-status-key" aria-hidden="true">
              {bands.map(([health, group]) => <span key={health}><i style={{ background: PRIORITY_COLORS[health] }} />{statusLabel(health, layer)} <b className="cc-num">{group.length.toLocaleString()}</b></span>)}
            </div>
          )}
          <div ref={chart} className="priority-bands" data-view={view} data-outline-mode={outlineMode}
            onPointerDown={startDrag} onPointerMove={drag}
            onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
            onPointerLeave={(event) => { if (!dragging.current?.moved) endDrag(event) }}>
            {bands.length > 0 && <canvas ref={guide} className="priority-spiral-guide" aria-hidden="true" />}
            {bands.length === 0 ? <p className="priority-empty">此範圍無{layerName}資料</p> : (
              bands.map(([health, group]) => {
                return <section key={health} className="priority-band" data-priority={health} aria-labelledby={`priority-${health}`}
                  style={{ '--priority-color': PRIORITY_COLORS[health] } as CSSProperties}>
                  <h3 className="sr-only" id={`priority-${health}`}>{statusLabel(health, layer)} {group.length.toLocaleString()}</h3>
                  <ul className="priority-nodes">
                    {group.map((row) => {
                      const value = layer === 'meter' || health === 'off' || health === 'none' ? statusLabel(health, layer) : `${row.rate.toFixed(1)}%`
                      const freq = nodeFrequency(row, layer)
                      const selected = row.key === selectedId
                      const highlighted = layer === 'city' && row.key === hoverCity
                      const outline = outlineMode === 'status'
                        ? health === 'off' || health === 'alert' ? 'status' : undefined
                        : freq !== undefined && freq === shownFrequency ? 'frequency' : undefined
                      return (
                        <li key={row.key}>
                          <button type="button" className="priority-node" aria-current={selected ? 'true' : undefined}
                            data-outline={outline} data-highlighted={highlighted} onClick={() => onRank(row)}
                            onPointerEnter={(event) => {
                              if (event.pointerType === 'touch') return
                              inspecting.current = true
                              setHoveredFrequency(freq)
                              const lines = [value, row.sub].filter(Boolean)
                              if (freq !== undefined) lines.push(`${layer === 'meter' ? '收容 DCU ' : ''}頻點 ${freq}`)
                              onHover({ x: event.clientX, y: event.clientY, title: row.name, lines, color: PRIORITY_COLORS[health] })
                            }} onPointerLeave={() => { inspecting.current = false; setHoveredFrequency(undefined); onHover(null) }}
                            onFocus={(event) => {
                              if (!event.currentTarget.matches(':focus-visible')) return
                              inspecting.current = true
                              setFocusedFrequency(freq)
                            }}
                            onBlur={() => { inspecting.current = false; setFocusedFrequency(undefined) }}>
                            <span className="priority-orb-place" aria-hidden="true"><span className="priority-orb" /></span>
                            <span className="priority-node-name">{row.name}</span>
                            <span className="priority-node-value cc-num">{value}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              })
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
