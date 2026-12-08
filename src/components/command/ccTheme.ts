/** 戰情室（深色大屏）配色 —— 只用在戰情室頁，與全站淺色 token 分開 */
import type { Health } from '@/data/commandCenter'

export const HC: Record<Health, string> = {
  normal: '#4f7dff', // 藍：正常（參考稿的星系藍）
  warn: '#fbbf24', // 琥珀：注意
  alert: '#ff4fa3', // 粉紅：異常
  off: '#ff3b4e', // 紅：斷線
  none: '#475569', // 灰：無資料／停用
}
export const HEALTH_LABEL: Record<Health, string> = {
  normal: '正常', warn: '注意', alert: '異常', off: '斷線', none: '無資料',
}
/**
 * 版面配色走 CSS 變數：展示版（深色）與操作版（淺色）共用同一組面板，
 * 根元素掛 data-cc="dark" | "light" 切換。three.js 需要實色的地方另用 HC。
 */
export const CC = {
  bg: 'var(--cc-bg)',
  page: 'var(--cc-page)',
  panel: 'var(--cc-panel)',
  line: 'var(--cc-line)',
  lineMid: 'var(--cc-line-mid)',
  lineStrong: 'var(--cc-line-strong)',
  text: 'var(--cc-text)',
  sub: 'var(--cc-sub)',
  accent: 'var(--cc-accent)',
  hi: 'var(--cc-hi)',
  fill: 'var(--cc-fill)',
  fillOn: 'var(--cc-fill-on)',
  chip: 'var(--cc-chip)',
  tip: 'var(--cc-tip)',
  track: 'var(--cc-track)',
  glow: 'var(--cc-glow)',
  panelShadow: 'var(--cc-panel-shadow)',
  headBg: 'var(--cc-head-bg)',
  beam: '#7dd3fc',
}

/** 戰情室共用的動畫與字型樣式（掛一次即可） */
export const CC_STYLE = `
[data-cc="dark"] {
  --cc-bg: #000000; --cc-page: #000000;
  --cc-panel: rgba(10,18,32,.55); --cc-line: rgba(56,189,248,.28); --cc-line-mid: rgba(56,189,248,.3); --cc-line-strong: rgba(56,189,248,.7);
  --cc-text: #e2f3ff; --cc-sub: #7f9bb8; --cc-accent: #38bdf8; --cc-hi: #ffffff;
  --cc-fill: rgba(56,189,248,.06); --cc-fill-on: rgba(56,189,248,.25); --cc-chip: rgba(8,22,44,.8); --cc-tip: rgba(4,12,28,.94);
  --cc-track: rgba(71,85,105,.3); --cc-glow: 0 0 10px rgba(56,189,248,.55); --cc-panel-shadow: inset 0 0 24px rgba(56,189,248,.06);
  --cc-head-bg: #000000;
}
[data-cc="light"] {
  --cc-bg: #f4f6fa; --cc-page: #f4f6fa;
  --cc-panel: #ffffff; --cc-line: #e2e8f0; --cc-line-mid: #cbd5e1; --cc-line-strong: #93c5fd;
  --cc-text: #1e293b; --cc-sub: #64748b; --cc-accent: #2563eb; --cc-hi: #1d4ed8;
  --cc-fill: #f8fafc; --cc-fill-on: #e0ecff; --cc-chip: #f1f5f9; --cc-tip: #ffffff;
  --cc-track: #e2e8f0; --cc-glow: none; --cc-panel-shadow: 0 1px 2px rgba(15,23,42,.05);
  --cc-head-bg: #ffffff;
}
@keyframes cc-pulse { 0% { transform: scale(.6); opacity: .9 } 100% { transform: scale(2.4); opacity: 0 } }
@keyframes cc-flow { from { background-position: 0 0 } to { background-position: 0 -48px } }
@keyframes cc-dash { to { stroke-dashoffset: -24 } }
@keyframes cc-blink { 50% { opacity: .35 } }
.cc-pulse { transform-box: fill-box; transform-origin: center; animation: cc-pulse 1.8s ease-out infinite }
.cc-flow { background-image: linear-gradient(to top, rgba(125,211,252,0) 0%, rgba(125,211,252,.95) 45%, rgba(255,255,255,1) 50%, rgba(125,211,252,0) 100%); background-size: 100% 48px; animation: cc-flow .9s linear infinite }
.cc-dash { stroke-dasharray: 6 6; animation: cc-dash 1s linear infinite }
.cc-blink { animation: cc-blink 1.2s ease-in-out infinite }
.cc-num { font-family: Rubik, 'Noto Sans TC', sans-serif; font-variant-numeric: tabular-nums }
.cc-scroll::-webkit-scrollbar { width: 6px } .cc-scroll::-webkit-scrollbar-thumb { background: rgba(56,189,248,.3); border-radius: 3px }
`
