/**
 * 戰情室（分層視角）—— 縣市 → 區處 → DCU → 電表 四層的資料彙整。
 *
 * 全部建立在 dcuFleet 的「篩選後」資料上（DCUS / METERS 會跟著頂欄案別區處重建），
 * DCU 的電表統計一律走 dcuMetrics（API 替換接縫），這裡不自己遍歷電表算讀表率。
 *
 * 層級語意：
 *   L1 縣市   全台 22 縣市，依 DCU 連線率分級（無 DCU＝無資料）
 *   L2 區處   選定縣市內的台電區處（依 DCU 的 officeCode；台北、新北、新竹、嘉義一縣市有兩個區處），
 *             平面上畫該縣市行政區，可再點區處或行政區縮小範圍
 *   L3 DCU    區處（或行政區）內的 DCU
 *   L4 電表   選定 DCU 白名單應屬的電表；未選 DCU 時顯示範圍內全部電表分布
 */
import {
  DCUS, aggStat, cityStats, classifySeverity, dcusInScope, metersInScope,
  metersExpectedAll, misassignedInCity, type Dcu, type Meter, type Severity,
} from './dcuFleet'
import { dcuStat } from './dcuMetrics'
import { OFFICE_BY_CODE } from './offices'

export type Level = 0 | 1 | 2 | 3
export const LEVEL_NAMES = ['縣市', '區處', 'DCU', '電表'] as const

export interface Selection {
  city: string | null
  /** 區處代碼；null＝縣市內全部區處 */
  office: string | null
  district: string | null
  dcuId: string | null
  meterId: string | null
}

/** 節點健康分級；none＝範圍內沒有裝置（被篩掉或不在任何案別） */
export type Health = Severity | 'none' | 'off'

export interface ScopeKpi {
  dcuTotal: number
  dcuOnline: number
  dcuOffline: number
  dcuRate: number // %
  meterTotal: number
  meterOnline: number
  meterOffline: number
  meterRate: number // %
  lpRate: number // %
  misassigned: number
}

export const officeName = (code: string) => OFFICE_BY_CODE[code]?.name ?? DCUS.find((d) => d.officeCode === code)?.office.split(' ')[1] ?? code
export const officeLabel = (code: string) => `${officeName(code)}區處(${code})`

/** 縣市內的區處（依該縣市 DCU 的 officeCode 分組，跟著頂欄篩選） */
export interface OfficeGroup { code: string; label: string; dcus: Dcu[] }
export function officesOfCity(city: string): OfficeGroup[] {
  const m = new Map<string, Dcu[]>()
  for (const d of dcusInScope('city', city, '')) { let a = m.get(d.officeCode); if (!a) m.set(d.officeCode, (a = [])); a.push(d) }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, dcus]) => ({ code, label: officeLabel(code), dcus }))
}

/** L3 範圍內的 DCU：縣市（可再限行政區）× 區處 */
export function scopeDcus(sel: Selection): Dcu[] {
  if (!sel.city) return DCUS
  const base = dcusInScope('city', sel.city, sel.district ?? '')
  return sel.office ? base.filter((d) => d.officeCode === sel.office) : base
}

/** L4 範圍內的電表：選了 DCU＝其白名單電表；否則範圍內電表（區處依電表 slot 的區處碼） */
export function scopeMeters(sel: Selection): Meter[] {
  if (sel.dcuId) return metersExpectedAll(sel.dcuId)
  if (!sel.city) return []
  const base = metersInScope('city', sel.city, sel.district ?? '')
  return sel.office ? base.filter((m) => m.slot?.endsWith(':' + sel.office)) : base
}

/** 一組 DCU 的 KPI（電表統計基準同 DCU 總覽：白名單、排除停用） */
export function kpiOf(dcus: Dcu[], misassigned?: number): ScopeKpi {
  const a = aggStat(dcus)
  let meterTotal = 0, meterOnline = 0
  for (const d of dcus) { const s = dcuStat(d.id); meterTotal += s.total; meterOnline += s.online }
  return {
    dcuTotal: a.dcuTotal,
    dcuOnline: a.dcuOnline,
    dcuOffline: a.dcuOffline,
    dcuRate: a.dcuTotal ? (a.dcuOnline / a.dcuTotal) * 100 : 0,
    meterTotal,
    meterOnline,
    meterOffline: meterTotal - meterOnline,
    meterRate: meterTotal ? (meterOnline / meterTotal) * 100 : 0,
    lpRate: a.lpRate,
    misassigned: misassigned ?? a.misassigned,
  }
}

/** DCU 的健康：斷線＝off；停用＝none；其餘依白名單電表連線率分級 */
export function dcuHealth(d: Dcu): Health {
  if (!d.online) return 'off'
  if (d.state === 'disabled') return 'none'
  return classifySeverity(dcuStat(d.id).connectRate / 100)
}

export function meterHealth(m: Meter): Health {
  if (m.disabled) return 'none'
  if (!m.online) return 'off'
  if (m.dcuId !== m.expectedDcuId) return 'warn'
  return 'normal'
}

/* ---------- 各層排行（右側清單用）—— 由差到好 ---------- */
export interface RankRow { key: string; name: string; sub: string; rate: number; health: Health; count: number }

export function cityRows(): RankRow[] {
  return cityStats().map((c) => ({
    key: c.name, name: c.name, sub: officesOfCity(c.name).map((o) => officeName(o.code)).join('・'), rate: c.onlineRate * 100,
    health: c.dcuTotal ? c.severity : 'none', count: c.dcuTotal,
  }))
}

/** 一組 DCU 依行政區分組的連線率排行 */
export function districtRows(dcus: Dcu[]): RankRow[] {
  const m = new Map<string, Dcu[]>()
  for (const d of dcus) { const k = d.city + ':' + d.district; let a = m.get(k); if (!a) m.set(k, (a = [])); a.push(d) }
  return [...m.entries()].map(([key, ds]) => {
    const rate = ds.filter((d) => d.online).length / ds.length
    return { key, name: ds[0].district, sub: ds[0].city, rate: rate * 100, health: classifySeverity(rate) as Health, count: ds.length }
  })
}

export function officeRows(city: string): RankRow[] {
  return officesOfCity(city).map((o) => {
    const rate = o.dcus.filter((d) => d.online).length / o.dcus.length
    return { key: o.code, name: o.label, sub: `${o.dcus.length} 台`, rate: rate * 100, health: classifySeverity(rate) as Health, count: o.dcus.length }
  })
}

export function dcuRows(dcus: Dcu[]): RankRow[] {
  return dcus.map((d) => {
    const s = dcuStat(d.id)
    return { key: d.id, name: d.id, sub: d.district, rate: d.online ? s.connectRate : 0, health: dcuHealth(d), count: s.total }
  })
}

const HEALTH_RANK: Record<Health, number> = { off: 0, alert: 1, warn: 2, normal: 3, none: 4 }
export const byWorst = (a: RankRow, b: RankRow) => HEALTH_RANK[a.health] - HEALTH_RANK[b.health] || a.rate - b.rate

/** 範圍內的告警事件（斷線 DCU＋歸屬錯誤），依發生時間新到舊 */
export interface AlarmRow { id: string; kind: 'dcuOffline' | 'misassigned'; title: string; place: string; mins: number; time: string; dcuId: string; city: string; district: string }
export function alarmsOf(sel: Selection, dcus: Dcu[]): AlarmRow[] {
  const out: AlarmRow[] = dcus.filter((d) => !d.online).map((d) => ({
    id: 'off:' + d.id, kind: 'dcuOffline', title: `${d.id} 斷線`, place: `${d.city}${d.district}`,
    mins: d.lastSeenMins, time: d.lastSeen, dcuId: d.id, city: d.city, district: d.district,
  }))
  if (sel.city) {
    const ids = new Set(dcus.map((d) => d.id))
    for (const m of misassignedInCity(sel.city, sel.district ?? '')) {
      if (!ids.has(m.dcuId) && !ids.has(m.expectedDcuId)) continue
      out.push({
        id: 'mis:' + m.id, kind: 'misassigned', title: `${m.id} 歸屬錯誤`, place: `應屬 ${m.expectedDcuId} → 實際 ${m.dcuId}`,
        mins: m.lastMins, time: m.last, dcuId: m.dcuId, city: m.city, district: m.district,
      })
    }
  }
  return out.sort((a, b) => a.mins - b.mins)
}
