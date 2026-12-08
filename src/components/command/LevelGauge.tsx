/**
 * 層級溫度計（主畫面右側浮層，取代左欄「層級路徑」面板）。
 *
 * 跟立體樹一樣由上往下：頂端圓球＝全台，水銀往下流到目前鑽到的層級；
 * 水銀顏色＝目前焦點的連線分級，圓球內顯示焦點的讀數。
 * 每個刻度旁寫層級名稱與目前選到的值，點刻度回到那一層。
 */
import type { Health } from '@/data/commandCenter'
import { CC } from './ccTheme'

export interface GaugeLevel {
  label: string
  /** 目前選到的值；未到這層為 null */
  value: string | null
  sub?: string
  health?: Health
  onClick?: () => void
}

interface Props {
  levels: GaugeLevel[]
  /** 圓球內的讀數（焦點的連線率或狀態） */
  reading: { text: string; caption: string; health: Health }
  palette: Record<Health, string>
  light: boolean
  /** 點圓球回到全台 */
  onRoot: () => void
}

const STEP = 72 // 刻度間距
const BULB = 62
const TUBE = 14

export function LevelGauge({ levels, reading, palette, light, onRoot }: Props) {
  const depth = Math.max(0, levels.map((l) => l.value != null).lastIndexOf(true))
  const col = palette[reading.health]
  const tubeH = STEP * levels.length - STEP / 2
  const fillH = STEP * (depth + 0.5)
  const halo = light ? '0 0 3px #fff, 0 0 3px #fff, 0 0 2px #fff' : '0 0 4px #000, 0 0 2px #000'
  const glass = light ? 'rgba(255,255,255,.9)' : 'rgba(10,18,32,.75)'
  return (
    <div className="absolute right-4 top-1/2 -translate-y-1/2 z-10 select-none" style={{ width: 210, height: BULB + tubeH + 8 }}>
      {/* 圓球：讀數 */}
      <button onClick={onRoot} className="absolute rounded-full grid place-items-center text-center" title={`${reading.caption}（點一下回到全台）`}
        style={{ right: 0, top: 0, width: BULB, height: BULB, background: glass, border: `2px solid ${col}`, boxShadow: light ? `0 0 0 4px ${col}22` : `0 0 14px ${col}88` }}>
        <div className="leading-none">
          <div className="cc-num font-bold whitespace-nowrap" style={{ color: col, fontSize: reading.text.length > 3 && !/%$/.test(reading.text) ? 11.5 : 14 }}>{reading.text}</div>
          <div className="text-[9.5px] mt-1 whitespace-nowrap" style={{ color: CC.sub }}>{reading.caption}</div>
        </div>
      </button>

      {/* 玻璃管＋水銀 */}
      <div className="absolute rounded-b-full overflow-hidden"
        style={{ right: (BULB - TUBE) / 2, top: BULB - 4, width: TUBE, height: tubeH, background: glass, borderStyle: 'none solid solid', borderWidth: 1, borderColor: light ? '#cbd5e1' : 'rgba(56,189,248,.35)' }}>
        <div className="absolute left-0 right-0 top-0 rounded-b-full" style={{ height: fillH, background: `linear-gradient(${col}, ${col}cc)`, transition: 'height .55s cubic-bezier(.2,.8,.2,1), background .3s' }} />
      </div>

      {/* 刻度＋標籤 */}
      {levels.map((l, i) => {
        const y = BULB - 4 + STEP * (i + 0.5)
        const on = l.value != null, cur = i === depth
        const c = l.health ? palette[l.health] : CC.sub
        return (
          <button key={l.label} disabled={!l.onClick || !on} onClick={l.onClick} title={l.onClick && on ? `回到${l.label}層` : undefined}
            className="absolute flex items-center gap-2 text-right group" style={{ right: (BULB - TUBE) / 2 - 6, top: y - 17, height: 34 }}>
            <div className="flex flex-col items-end leading-tight" style={{ textShadow: halo }}>
              <span className="text-[10.5px]" style={{ color: CC.sub }}>L{i + 1}・{l.label}</span>
              <span className={`text-[12.5px] whitespace-nowrap max-w-[150px] truncate ${on && l.onClick ? 'group-hover:underline' : ''}`}
                style={{ color: on ? CC.text : CC.sub, fontWeight: cur ? 700 : 500 }}>
                {l.value ?? '—'}{on && l.sub && <span className="cc-num ml-1 text-[11px] font-normal" style={{ color: c }}>{l.sub}</span>}
              </span>
            </div>
            {/* 刻度線：到過的層級用水銀色、目前層級加圓點 */}
            <span className="relative block" style={{ width: TUBE + 12, height: 2, background: on ? (cur ? col : CC.lineMid) : CC.line }}>
              {cur && <i className="absolute -right-0.5 -top-[4px] w-2.5 h-2.5 rounded-full" style={{ background: col, boxShadow: `0 0 0 2px ${glass}` }} />}
            </span>
          </button>
        )
      })}
    </div>
  )
}
