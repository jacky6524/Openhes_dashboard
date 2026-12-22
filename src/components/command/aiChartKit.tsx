/** AI Agent 圖表共用：資料格式、點選突顯與進場動畫 */
import { createContext, useContext, type CSSProperties, type ReactNode, type SVGProps } from 'react'
import type { Health } from '@/data/commandCenter'
import { CC, RADIAL_COLORS } from './ccTheme'
import type { Bubble } from './OpsBubbleRows'

/** a＝嚴重程度、b＝規模（電表為 LP 延遲），都換算成 0–1；*T 是顯示文字 */
export interface Item extends Bubble { count: number; off: number; rate: number; a: number; b: number; aT: string; bT: string }
export interface Focus { id: string; rows: { key: string; name: string }[] }
export interface ChartData {
  /** 由差到好排序 */
  items: Item[]
  meter: boolean; center: string; labels: Record<Health, string>
  /** a、b 兩個維度的名稱 */
  dims: [string, string]
  /** 連線率（%） */
  rate: number
}
export interface ChartProps { d: ChartData; focus: Focus | null; onFocus: (f: Focus | null) => void }

export const W = 318, H = 150
export const ORDER: Health[] = ['off', 'alert', 'warn', 'normal', 'none']
export const color = (h: Health) => RADIAL_COLORS[h]
export const groupsOf = (d: ChartData) => ORDER.map((h) => ({ h, label: d.labels[h], list: d.items.filter((i) => i.health === h) })).filter((g) => g.list.length)
/** 有狀態的點，由差到好取前 n 個 */
export const top = (d: ChartData, n: number) => d.items.filter((i) => i.health !== 'none').slice(0, n)
/** 重要的大、不重要的小 */
export const dotR = (i: Item) => ({ off: 5, alert: 4.6, warn: 3, normal: 1.7, none: 1.4 })[i.health] + ({ off: 2, alert: 2.4, warn: 1.2, normal: 0.6, none: 0 })[i.health] * i.a
/** 把各組換算成剛好 100 份 */
export function hundred(sizes: number[]) {
  const t = sizes.reduce((s, v) => s + v, 0) || 1, raw = sizes.map((v) => (v / t) * 100), out = raw.map(Math.floor)
  let left = 100 - out.reduce((s, v) => s + v, 0)
  for (const i of raw.map((_, k) => k).sort((x, y) => raw[y] - out[y] - (raw[x] - out[x]))) if (left-- > 0) out[i]++
  return out
}
/** 進場延遲：整張圖控制在 0.45 秒內 */
export const late = (i: number, n: number): CSSProperties => ({ animationDelay: `${Math.round((i / Math.max(1, n)) * 450)}ms` })

export const Ctx = createContext<{ focus: Focus | null; onFocus: (f: Focus | null) => void; tip: (t: string | null) => void }>({ focus: null, onFocus: () => {}, tip: () => {} })

/** 可點選的圖形：點一下突顯 list 這幾個點，再點一次取消 */
export function Mark({ id, list, tip, children, ...rest }: { id: string; list: Item[]; tip?: string; children: ReactNode } & Omit<SVGProps<SVGGElement>, 'id' | 'onClick'>) {
  const c = useContext(Ctx), keys = c.focus && new Set(c.focus.rows.map((r) => r.key))
  const on = !keys || list.some((i) => keys.has(i.key))
  const text = tip ?? (list.length === 1 ? `${list[0].label} ${list[0].detail}` : `${list.length}`)
  return (
    <g {...rest} className="ax-mark" opacity={on ? 1 : 0.16} onMouseEnter={() => c.tip(text)} onMouseLeave={() => c.tip(null)}
      onClick={() => list.length && c.onFocus(c.focus?.id === id ? null : { id, rows: list.map(({ key, name }) => ({ key, name })) })}>
      <title>{list.length === 1 ? `${list[0].name}・${list[0].detail}` : text}</title>
      {children}
    </g>
  )
}
export const One = ({ i, children }: { i: Item; children: ReactNode }) => <Mark id={i.key} list={[i]}>{children}</Mark>
export const T = ({ sub, ...p }: SVGProps<SVGTextElement> & { sub?: boolean }) => <text fill={sub ? CC.sub : CC.text} pointerEvents="none" {...p} />
/** 右上角註明數字是什麼 */
export const Dim = ({ d }: { d: ChartData }) => <T x={W} y={9} textAnchor="end" fontSize={9.5} sub className="ax-dim">{d.dims[0]}</T>
/** 看不見的點擊範圍 */
export const Hit = (p: SVGProps<SVGRectElement>) => <rect fill="transparent" {...p} />
export const smooth = (p: [number, number][]) => p.map(([x, y], i) => {
  if (!i) return `M${x.toFixed(1)},${y.toFixed(1)}`
  const [px, py] = p[i - 1], m = (px + x) / 2
  return `C${m.toFixed(1)},${py.toFixed(1)} ${m.toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${y.toFixed(1)}`
}).join('')
export const range = (n: number) => Array.from({ length: Math.max(0, n) }, (_, i) => i)
