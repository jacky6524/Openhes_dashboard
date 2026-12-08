import { create } from 'zustand'
import { CASE_OFFICE_MAP, OFFICE_BY_CODE, officeLabel } from '@/data/offices'

/**
 * 案別篩選 — 共享狀態，讓頂欄的案別下拉與系統總覽／DCU總覽保持同步。
 * 支援複數勾選；未選任何區處時視為 ALL（全部）。
 *
 * 2026-12-03 依正式機案別區處下拉（`案別區處參考資料.jpg`）更新：只有二、四、五案，
 * 每案底下是台電區處（原為縣市）。區處清單見 `data/offices.ts`。
 *
 * 案別命名格式：<序數案>(<標案編號>-<得標廠商>)，例如 二案(108-FET)。
 * TODO: 案別清單與多選後的資料篩選需接 API；目前為前端 demo。
 */
export interface CaseDef {
  id: string
  /** 序數名，例如 二案 */
  name: string
  /** 標案編號，例如 108 */
  code: string
  /** 得標廠商，例如 FET */
  vendor: string
}

export const CASES: CaseDef[] = [
  { id: 'case2', name: '二案', code: '108', vendor: 'FET' },
  { id: 'case4', name: '四案', code: '112', vendor: 'TECO' },
  { id: 'case5', name: '五案', code: '113', vendor: 'FET' },
]

export { CASE_OFFICE_MAP }

/** 完整顯示名，例如 二案(108-FET) */
export const caseFullName = (c: CaseDef) => `${c.name}(${c.code}-${c.vendor})`

/** 各案別底下目前勾選的區處代碼 */
export type SelectedOfficesByCase = Record<string, Set<string>>

function createAllOfficesByCase(): SelectedOfficesByCase {
  const map: SelectedOfficesByCase = {}
  for (const c of CASES) map[c.id] = new Set(CASE_OFFICE_MAP[c.id] ?? [])
  return map
}

function createEmptyOfficesByCase(): SelectedOfficesByCase {
  const map: SelectedOfficesByCase = {}
  for (const c of CASES) map[c.id] = new Set<string>()
  return map
}

function deriveSelectedCases(byCase: SelectedOfficesByCase): Set<string> {
  const next = new Set<string>()
  for (const c of CASES) {
    if ((byCase[c.id]?.size ?? 0) > 0) next.add(c.id)
  }
  return next
}

export function getFilterSnapshot(byCase: SelectedOfficesByCase) {
  const activeOffices = new Set<string>()
  const activeCounties = new Set<string>()
  let totalSelectedSlots = 0
  let totalPossibleSlots = 0
  let selectedCaseCount = 0

  for (const c of CASES) {
    const all = CASE_OFFICE_MAP[c.id] ?? []
    const picked = byCase[c.id]
    totalPossibleSlots += all.length
    if (picked && picked.size > 0) {
      selectedCaseCount += 1
      totalSelectedSlots += picked.size
      picked.forEach((code) => {
        activeOffices.add(code)
        OFFICE_BY_CODE[code]?.counties.forEach((cid) => activeCounties.add(cid))
      })
    }
  }

  return {
    activeOffices,
    /** 勾選區處涵蓋的縣市（地圖連動用） */
    activeCounties,
    selectedCaseCount,
    totalSelectedSlots,
    totalPossibleSlots,
    isAllSelected: totalSelectedSlots === totalPossibleSlots,
    isEmpty: totalSelectedSlots === 0,
  }
}

interface CaseFilterState {
  /** 至少勾選一個區處的案別集合 */
  selected: Set<string>
  /** 各案別底下目前勾選的區處集合 */
  selectedOfficesByCase: SelectedOfficesByCase
  /** 切換整個案別：若已全選該案區處則清空，否則全選該案所有區處 */
  toggle: (id: string) => void
  /** 切換特定案別底下的單一區處 */
  toggleOffice: (caseId: string, officeCode: string) => void
  /** 設定特定案別底下的區處勾選 */
  setCaseOffices: (caseId: string, officeCodes: Iterable<string>) => void
  setSelected: (selected: Set<string>) => void
  selectAll: () => void
  clearAll: () => void
  clear: () => void
}

const withByCase = (nextByCase: SelectedOfficesByCase) => ({
  selectedOfficesByCase: nextByCase,
  selected: deriveSelectedCases(nextByCase),
})

export const useCaseFilter = create<CaseFilterState>((set) => ({
  selected: new Set<string>(CASES.map((c) => c.id)), // 預設全部案別皆勾選（全部）
  selectedOfficesByCase: createAllOfficesByCase(),
  toggle: (id) =>
    set((s) => {
      const all = CASE_OFFICE_MAP[id] ?? []
      const cur = s.selectedOfficesByCase[id] ?? new Set<string>()
      return withByCase({
        ...s.selectedOfficesByCase,
        [id]: cur.size === all.length ? new Set<string>() : new Set<string>(all),
      })
    }),
  toggleOffice: (caseId, officeCode) =>
    set((s) => {
      const cur = new Set(s.selectedOfficesByCase[caseId] ?? [])
      if (cur.has(officeCode)) cur.delete(officeCode)
      else cur.add(officeCode)
      return withByCase({ ...s.selectedOfficesByCase, [caseId]: cur })
    }),
  setCaseOffices: (caseId, officeCodes) =>
    set((s) => withByCase({ ...s.selectedOfficesByCase, [caseId]: new Set<string>(officeCodes) })),
  setSelected: (selected) => {
    const nextByCase: SelectedOfficesByCase = {}
    for (const c of CASES) {
      nextByCase[c.id] = selected.has(c.id) ? new Set(CASE_OFFICE_MAP[c.id] ?? []) : new Set<string>()
    }
    set(withByCase(nextByCase))
  },
  selectAll: () => set(withByCase(createAllOfficesByCase())),
  clearAll: () => set(withByCase(createEmptyOfficesByCase())),
  clear: () => set(withByCase(createAllOfficesByCase())),
}))

/**
 * 目前案別顯示文字；無篩選或全選 → '全部'。
 * 單選 / 複選皆顯示含編碼的完整名（二案(108-FET)、四案(112-TECO)）。
 */
export function caseLabel(selected: Set<string>): string {
  if (selected.size === 0 || selected.size === CASES.length) return '全部'
  return CASES.filter((c) => selected.has(c.id)).map(caseFullName).join('、')
}

/**
 * 含區處明細的頂欄案別精簡顯示文字（避免多案別撐爆 Header）：
 * - 全部案別與區處皆勾選（或全部清空）→ '全部'
 * - 單一案別全區處 → '二案(108-FET)'
 * - 單一案別部分區處（1～2 個）→ '二案(108-FET) · 北南(01)、台中(07)'
 * - 單一案別部分區處（3+ 個）→ '二案(108-FET) · 3/6 區處'
 * - 複選 2 案以上 → '已選 X 案 · Y 區處'
 */
export function caseFilterLabel(byCase: SelectedOfficesByCase): string {
  const { isAllSelected, isEmpty, activeOffices } = getFilterSnapshot(byCase)
  if (isAllSelected || isEmpty) return '全部'

  const activeCases = CASES.filter((c) => (byCase[c.id]?.size ?? 0) > 0)
  if (activeCases.length === 1) {
    const c = activeCases[0]
    const all = CASE_OFFICE_MAP[c.id] ?? []
    const picked = byCase[c.id] ?? new Set<string>()
    const base = caseFullName(c)
    if (picked.size === all.length) return base
    if (picked.size <= 2) return `${base} · ${all.filter((code) => picked.has(code)).map(officeLabel).join('、')}`
    return `${base} · ${picked.size}/${all.length} 區處`
  }

  return `已選 ${activeCases.length} 案 · ${activeOffices.size} 區處`
}
