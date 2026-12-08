import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Check, Minus } from 'lucide-react'
import { useCaseFilter, caseFilterLabel, getFilterSnapshot, CASES, CASE_OFFICE_MAP } from '@/store/useCaseFilter'
import { OFFICE_BY_CODE } from '@/data/offices'
import { CC } from '@/components/command/ccTheme'

/**
 * 案別與區處 dropdown — 支援複數勾選，左右雙欄結構：
 * 左欄為案別清單（支援全選／半選／未選），右欄即時顯示該案別底下的區處（各案別區處不同）。
 * 勾選變動即時同步至 useCaseFilter 與系統總覽，不需另外點按套用。
 * TODO: 案別與區處清單及篩選邏輯需接 API；目前為前端 demo。
 */
export function CaseDropdown() {
  const [open, setOpen] = useState(false)
  const [activeCaseId, setActiveCaseId] = useState<string>(CASES[0].id)
  const selectedOfficesByCase = useCaseFilter((s) => s.selectedOfficesByCase)
  const toggle = useCaseFilter((s) => s.toggle)
  const toggleOffice = useCaseFilter((s) => s.toggleOffice)
  const setCaseOffices = useCaseFilter((s) => s.setCaseOffices)
  const selectAll = useCaseFilter((s) => s.selectAll)
  const clearAll = useCaseFilter((s) => s.clearAll)
  const ref = useRef<HTMLDivElement>(null)

  // close on outside click
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const label = caseFilterLabel(selectedOfficesByCase)
  const snapshot = getFilterSnapshot(selectedOfficesByCase)
  const activeCase = CASES.find((c) => c.id === activeCaseId) ?? CASES[0]
  const activeCaseAllOffices = CASE_OFFICE_MAP[activeCase.id] ?? []
  const activeCasePicked = selectedOfficesByCase[activeCase.id] ?? new Set<string>()
  const activeCaseAllOn = activeCaseAllOffices.length > 0 && activeCasePicked.size === activeCaseAllOffices.length

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className="h-9 flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px]"
        style={{ background: CC.chip, border: `1px solid ${CC.line}` }}
      >
        <span style={{ color: CC.sub }}>案別</span>
        <span className="font-semibold whitespace-nowrap" style={{ color: CC.text }}>{label}</span>
        <ChevronDown size={15} className={`transition-transform ${open ? 'rotate-180' : ''}`} style={{ color: CC.accent }} />
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 z-40 w-[496px] rounded-xl bg-surface border border-border shadow-card overflow-hidden">
          {/* 頂部操作列 */}
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-divider bg-inset/40">
            <span className="text-[12px] font-medium text-ink-sub">案別與區處篩選（可複選）</span>
            <div className="flex items-center gap-2.5">
              {!snapshot.isAllSelected && (
                <button
                  type="button"
                  onClick={selectAll}
                  className="text-[11.5px] font-medium text-brand hover:underline"
                >
                  全部全選
                </button>
              )}
              {!snapshot.isEmpty && (
                <button
                  type="button"
                  onClick={clearAll}
                  className="text-[11.5px] text-ink-sub hover:text-brand hover:underline"
                >
                  全部清空
                </button>
              )}
            </div>
          </div>

          {/* 雙欄主體：左欄案別 ｜ 右欄該案別涵蓋縣市 */}
          <div className="flex min-h-[230px]">
            {/* 左欄：案別 */}
            <div className="w-[236px] shrink-0 border-r border-divider flex flex-col">
              <div className="px-3 py-1.5 text-[11px] font-medium text-ink-mut border-b border-divider/60 bg-inset/20">
                案別（點擊檢視所屬區處）
              </div>
              <div className="py-1 overflow-y-auto max-h-[240px]">
              {CASES.map((c) => {
                const allOffices = CASE_OFFICE_MAP[c.id] ?? []
                const pickedCount = selectedOfficesByCase[c.id]?.size ?? 0
                const isAll = allOffices.length > 0 && pickedCount === allOffices.length
                const isPartial = pickedCount > 0 && pickedCount < allOffices.length
                const isFocused = activeCase.id === c.id

                return (
                  <div
                    key={c.id}
                    onClick={() => setActiveCaseId(c.id)}
                    className={`w-full flex items-center gap-2 px-3 py-2 text-[13px] cursor-pointer transition-colors ${
                      isFocused ? 'bg-brand-soft/80' : 'hover:bg-inset'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        toggle(c.id)
                        setActiveCaseId(c.id)
                      }}
                      title={isAll ? `取消全選${c.name}` : `全選${c.name}所有區處`}
                      aria-label={isAll ? `取消全選${c.name}` : `全選${c.name}`}
                      className={`grid place-items-center h-4 w-4 rounded border shrink-0 transition-colors ${
                        isAll || isPartial
                          ? 'bg-brand border-brand text-white'
                          : 'bg-surface border-border-strong text-transparent hover:border-brand/60'
                      }`}
                      style={isAll || isPartial ? undefined : { borderColor: '#D8C9CC' }}
                    >
                      {isAll && <Check size={12} strokeWidth={3} />}
                      {isPartial && <Minus size={12} strokeWidth={3} />}
                    </button>

                    <div className="flex-1 min-w-0 flex items-baseline gap-1.5">
                      <span className={pickedCount > 0 || isFocused ? 'text-ink font-semibold' : 'text-ink-sub'}>
                        {c.name}
                      </span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          pickedCount > 0 ? 'text-brand font-medium' : 'text-ink-mut'
                        }`}
                      >
                        {c.code}-{c.vendor}
                      </span>
                    </div>

                    <span
                      className={`text-[11px] tabular-nums px-1.5 py-0.5 rounded ${
                        isPartial
                          ? 'bg-brand/10 text-brand font-semibold'
                          : pickedCount > 0
                            ? 'text-ink-sub'
                            : 'text-ink-mut'
                      }`}
                    >
                      {pickedCount}/{allOffices.length}
                    </span>

                    <ChevronRight
                      size={14}
                      className={`shrink-0 transition-colors ${isFocused ? 'text-brand' : 'text-ink-mut/60'}`}
                    />
                  </div>
                )
              })}
              </div>
            </div>

            {/* 右欄：該案別底下的區處勾選 */}
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-divider/60 bg-inset/20">
                <span className="text-[11.5px] font-medium text-ink">
                  {activeCase.name}
                  <span className="ml-1 font-mono text-[11px] text-ink-mut">
                    ({activeCase.code}-{activeCase.vendor})
                  </span>
                  <span className="ml-1.5 text-ink-sub">區處</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setCaseOffices(activeCase.id, activeCaseAllOn ? [] : activeCaseAllOffices)
                  }
                  className="text-[11px] font-medium text-brand hover:underline shrink-0"
                >
                  {activeCaseAllOn ? '清空' : '全選'}
                </button>
              </div>

              <div className="flex-1 p-2 overflow-y-auto max-h-[220px]">
                <div className="grid grid-cols-2 gap-1">
                  {activeCaseAllOffices.map((code) => {
                    const checked = activeCasePicked.has(code)
                    const office = OFFICE_BY_CODE[code]
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => toggleOffice(activeCase.id, code)}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] text-left transition-colors ${
                          checked ? 'bg-brand-soft/60 hover:bg-brand-soft' : 'hover:bg-inset'
                        }`}
                      >
                        <span
                          className={`grid place-items-center h-4 w-4 rounded border shrink-0 transition-colors ${
                            checked
                              ? 'bg-brand border-brand text-white'
                              : 'bg-surface border-border-strong text-transparent'
                          }`}
                          style={checked ? undefined : { borderColor: '#D8C9CC' }}
                        >
                          {checked && <Check size={12} strokeWidth={3} />}
                        </span>
                        <span className={checked ? 'text-ink font-medium' : 'text-ink-sub'}>
                          {office?.name ?? code}
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-ink-mut">({code})</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* 底部即時統計 */}
          <div className="flex items-center justify-between px-3.5 py-1.5 text-[11px] text-ink-mut border-t border-divider bg-inset/30">
            <span>
              已選 <b className="text-ink-sub font-semibold">{snapshot.selectedCaseCount}</b> 案・
              <b className="text-ink-sub font-semibold">{snapshot.activeOffices.size}</b> 區處
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
