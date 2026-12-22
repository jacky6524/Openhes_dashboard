/**
 * AI Agent 圖表點選的焦點：排行圖與大圖只突顯這幾個點，其他點透明化。
 */
import { create } from 'zustand'
import { dcuById } from '@/data/dcuFleet'

export interface AiFocus { id: string; rows: { key: string; name: string }[] }
export const useAiFocus = create<{ focus: AiFocus | null; setFocus: (f: AiFocus | null) => void }>((set) => ({
  focus: null,
  setFocus: (focus) => set({ focus }),
}))

/** 其他點的透明度 */
export const AI_DIM = 0.14

/** 從畫面上的節點找出焦點那幾個；沒有焦點、或這個畫面一個都對不到時回傳 null（不淡化） */
export function aiLit(focus: AiFocus | null, nodes: Iterable<{ key: string; label?: string }>): Set<string> | null {
  if (!focus) return null
  const keys = new Set(focus.rows.map((r) => r.key)), names = new Set(focus.rows.map((r) => r.name))
  const lit = new Set<string>()
  for (const n of nodes) {
    const d = dcuById.get(n.key)
    // 行政區的列：畫面上是 DCU 時，改突顯該行政區的 DCU
    if (keys.has(n.key) || keys.has(n.key.split('|').pop()!) || (n.label && names.has(n.label)) || (d && keys.has(`${d.city}:${d.district}`))) lit.add(n.key)
  }
  return lit.size ? lit : null
}
