import type { CSSProperties } from 'react'
import { RADIAL_COLORS, STATUS_TEXT } from './ccTheme'
import type { GaugeLevel } from './LevelGauge'
import type { Health } from '@/data/commandCenter'

interface Props {
  levels: GaugeLevel[]
  reading: { text: string; caption: string; health: Health }
  onRoot: () => void
}

export function ConeLevelTimeline({ levels, reading, onRoot }: Props) {
  const current = levels.map((level) => level.value !== null).lastIndexOf(true)
  const color = RADIAL_COLORS[reading.health]
  const textColor = STATUS_TEXT[reading.health]

  return (
    <nav className="cone-level-timeline" aria-label="層級路徑"
      style={{ '--cone-level-color': color, '--cone-level-text': textColor, '--cone-level-current': current + 1, '--cone-level-count': levels.length + 1 } as CSSProperties}>
      <ol>
        <li aria-current={current === -1 ? 'location' : undefined} data-visited="true">
          <button type="button" className="cone-level-step" onClick={onRoot} title="回到全台" aria-label={`回到全台，${reading.caption} ${reading.text}`}>
            <span className="cone-level-detail">
              <b className="cone-level-title">層級路徑</b>
              <span className="cone-level-readout"><span>{reading.caption}</span><b className="cc-num">{reading.text}</b></span>
            </span>
            <span className="cone-level-dot" aria-hidden="true" />
          </button>
        </li>
        {levels.map((level, index) => {
          const active = index === current
          const detail = (
            <>
              <span className="cone-level-detail">
                <span className="cone-level-label">{level.label}</span>
                {level.value && (
                  <span className="cone-level-value-line">
                    <b className="cone-level-value" title={level.value}>{level.value}</b>
                    {level.sub && !(active && level.sub === reading.text) && <span className="cone-level-reading cc-num">{level.sub}</span>}
                  </span>
                )}
              </span>
              <span className="cone-level-dot" aria-hidden="true" />
            </>
          )
          return (
            <li key={level.label} aria-current={active ? 'location' : undefined} data-visited={!!level.value}>
              {level.value && level.onClick
                ? <button type="button" className="cone-level-step" onClick={level.onClick} title={`回到${level.label}層`} aria-label={`回到${level.label} ${level.value}`}>{detail}</button>
                : <span className="cone-level-step">{detail}</span>}
            </li>
          )
        })}
      </ol>
      <span className="cone-level-marker" aria-hidden="true" />
    </nav>
  )
}
