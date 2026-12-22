import { useEffect, useRef } from 'react'

/** Esc＝回上一層（立體鑽取與立體樹 1.0 共用）；在輸入框或展開中的選單裡按 Esc 不觸發 */
export function useEscUp(goUp: (() => void) | null) {
  const goUpRef = useRef(goUp); goUpRef.current = goUp
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('[aria-expanded="true"]'))) return
      goUpRef.current?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
