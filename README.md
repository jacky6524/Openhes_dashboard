# HES · AMI 戰情室（獨立專案）

從 OpenHES Demo（`C:\dev\OpenhesDemo - 副本`，2026/12/07）拆出的戰情室提案頁：縣市 → 區處 → DCU → 電表 四層分層瀏覽，
2026/12/07 依「戰情室參考」（值與關聯資料視覺化星系提案）改為 3D 球體（three.js）。資料全為 mock，與 Demo 同一套產生邏輯。

## 戰情室版本

- **操作版**（預設）：立體鑽取、立體樹、平面樹與拓撲樹共用淺色工作區。左上可開啟「說明」與「地圖與排行」，右上有搜尋，直式範圍指標與層級路徑並排在下方。點選已走過的層級可返回。
  - **立體鑽取**：點節點飛入下一層，點中心回上層。右上「探索／俯視」切換視角。右下可篩選連線分級。
  - **立體樹**：探索與俯視使用同一棵放射樹。左鍵橫向拖曳平移，垂直拖曳切換視角，滾輪縮放。線色表示連線分級、線寬表示涵蓋電表數，並標記斷線與跨台連線。右下可調整上下游層數，或只看斷線和它台連入。
  - **電表轉盤**：在立體鑽取與立體樹，可用方向鍵、按鈕、滾輪或點刻度切換電表。長按方向鍵或轉盤按鈕可連續切換。
  - **平面樹**：由上往下逐層展開，同層節點較多時分頁。點已選節點可收合。
  - **拓撲樹**：從左到右查看縣市、區處、DCU 與電表的隸屬關係。
- **展示版**：深色 3D 星系，提供全景、探索、俯視、預警與拓撲樹。
- **展示版 2.0**：白底發光球體。「緊急排序」用 3D 螺旋呈現緊急程度，紅色節點在上方。按住左鍵向下拖到俯視、向上拖回平視，左右拖曳可旋轉。

## 展示版視角
- **全景**：全台為中心恆星，縣市依地理方位排在三圈軌道上，區處與 DCU 圍繞縣市呈星爆；選取後與路徑無關的節點淡出（參考稿的查詢視角）
- **探索**：風鈴圖。縣市為中心恆星、每個區處一圈軌道、行政區排在軌道上，DCU 往下垂；選 DCU 後電表再往下垂，每頁 15 顆（參考稿的逐頁顯示）
- **俯視**：探索場景由正上方看
- **預警**：正常節點退成暗藍，「異常／斷線」加紅框閃爍，上方列出問題節點可直接點
- **拓撲樹**：保留原本由左而右的 SVG 隸屬關係圖
- 畫面左上角可查詢縣市、區處、行政區、DCU、電表；右上角可切換自轉、回到預設視角
- 球體本身維持星系藍，「注意／異常」用外框環表示，只有斷線轉紅（參考稿：紅色只用來點出問題）

## 指令
- `npm install`
- `npm run dev` — 開在 http://localhost:5180
- `npm run build:single` — 產出 `dist-single/index.html`，單檔雙擊即開、可離線

## 結構
- `src/pages/CommandCenter.tsx` — 戰情室頁面、版本與視角切換
- `src/components/command/OpsWorkspace.tsx` — 操作版共用工作區
- `src/components/command/Galaxy3D.tsx` — three.js 渲染、螢幕空間點選、鏡頭、查詢框、預警列、電表分頁
- `src/components/command/galaxyLayout.ts` — 3D 版面（節點位置、連線、軌道、淡出程度），不碰 three.js
- `src/components/command/OpsTree.tsx` — 操作版探索樹（SVG）
- `src/components/command/ConeLevelTimeline.tsx` — 操作版層級路徑
- `src/components/command/LevelGauge.tsx` — 原展示版層級溫度計
- `src/components/command/OpsDrill3D.tsx` — 操作版立體鑽取
- `src/components/command/OpsPanel.tsx` — 操作版直式指標與地圖排行
- `src/components/command/OpsCone3D.tsx` — 立體樹與共用的電表轉盤、跨台連線
- `src/components/command/TopologyView.tsx`、`ccTheme.ts` — 拓撲樹、深淺兩套配色
- `src/components/CaseDropdown.tsx` — 案別／區處篩選（取自 Demo 頂欄，改深色按鈕）
- `src/data/commandCenter.ts` — 四層彙整；`dcuFleet.ts`／`dcuMetrics.ts`／`offices.ts`／`geo/` 由 Demo 複製
- `src/data/dcuMetrics.ts` 是 API 替換接縫：每台 DCU 的電表統計一律走這裡

## 注意
資料檔（dcuFleet、offices、useCaseFilter 等）是從 Demo 複製的副本，兩邊不會自動同步；Demo 的案別區處若更新，要手動帶過來。
