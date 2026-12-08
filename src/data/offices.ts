/**
 * 台電區處 —— 全站單一來源（2026-12-03 依正式機案別區處下拉 `案別區處參考資料.jpg` 更新）。
 *
 * 代碼＝電號前兩碼。正式機清單只列出下面 14 個區處；各區處對應的縣市是 demo 自行編排
 * （給系統總覽地圖連動用），正式機沒有這層資料。
 * TODO: 上線改接 API 的案別／區處清單。
 */
export interface Office {
  /** 區處代碼兩碼，例如 01 */
  code: string
  /** 正式機顯示名，例如 北南 */
  name: string
  /** 涵蓋縣市代碼（地圖連動用，demo 編排） */
  counties: string[]
}

/** 正式機的 14 個區處，依代碼排序 */
export const OFFICES: Office[] = [
  { code: '01', name: '北南', counties: ['TPE', 'NTPC'] },
  { code: '02', name: '基隆', counties: ['KEE'] },
  { code: '03', name: '宜蘭', counties: ['ILA'] },
  { code: '04', name: '桃園', counties: ['TYC'] },
  { code: '06', name: '新竹', counties: ['HSC', 'HSCC'] },
  { code: '07', name: '台中', counties: ['TCH'] },
  { code: '08', name: '彰化', counties: ['CHA'] },
  { code: '09', name: '嘉義', counties: ['CYI', 'CYC'] },
  { code: '13', name: '花蓮', counties: ['HUA'] },
  { code: '15', name: '澎湖', counties: ['PEH'] },
  { code: '16', name: '北北', counties: ['TPE', 'NTPC'] },
  { code: '19', name: '雲林', counties: ['YUN'] },
  { code: '21', name: '苗栗', counties: ['MIA'] },
  { code: '23', name: '馬祖', counties: ['LJU'] },
]

export const OFFICE_BY_CODE: Record<string, Office> = Object.fromEntries(OFFICES.map((o) => [o.code, o]))

/** 下拉與晶片用的顯示名，例如 北南(01) */
export const officeLabel = (code: string) => {
  const o = OFFICE_BY_CODE[code]
  return o ? `${o.name}(${o.code})` : code
}

/** 各案別底下的區處（正式機下拉的 [二案]／[四案]／[五案] 項目） */
export const CASE_OFFICE_MAP: Record<string, string[]> = {
  case2: ['01', '07', '08', '15', '19', '23'],
  case4: ['02', '04', '06', '13', '16', '21'],
  case5: ['02', '03', '07', '09', '16'],
}

/**
 * 縣市名 → 區處（DCU 總覽假資料用）。正式機清單有的縣市照上面對應；
 * 南投、台南、高雄、屏東、台東、金門不在正式機清單，代碼為 demo 暫定，待確認。
 */
export const CITY_OFFICE: Record<string, { code: string; name: string }> = {
  台北市: { code: '16', name: '北北' },
  新北市: { code: '01', name: '北南' },
  基隆市: { code: '02', name: '基隆' },
  宜蘭縣: { code: '03', name: '宜蘭' },
  桃園市: { code: '04', name: '桃園' },
  新竹市: { code: '06', name: '新竹' },
  新竹縣: { code: '06', name: '新竹' },
  苗栗縣: { code: '21', name: '苗栗' },
  台中市: { code: '07', name: '台中' },
  彰化縣: { code: '08', name: '彰化' },
  雲林縣: { code: '19', name: '雲林' },
  嘉義市: { code: '09', name: '嘉義' },
  嘉義縣: { code: '09', name: '嘉義' },
  花蓮縣: { code: '13', name: '花蓮' },
  澎湖縣: { code: '15', name: '澎湖' },
  連江縣: { code: '23', name: '馬祖' },
  // 以下不在正式機清單（暫定）
  南投縣: { code: '10', name: '南投' },
  台南市: { code: '11', name: '台南' },
  高雄市: { code: '12', name: '高雄' },
  屏東縣: { code: '14', name: '屏東' },
  台東縣: { code: '17', name: '台東' },
  金門縣: { code: '18', name: '金門' },
}

/** 縣市名 → 地圖縣市代碼（與 mockData 的 COUNTIES id 一致） */
const COUNTY_ID_BY_NAME: Record<string, string> = {
  台北市: 'TPE', 新北市: 'NTPC', 基隆市: 'KEE', 桃園市: 'TYC', 新竹市: 'HSC', 新竹縣: 'HSCC', 苗栗縣: 'MIA',
  台中市: 'TCH', 彰化縣: 'CHA', 南投縣: 'NTO', 雲林縣: 'YUN', 嘉義市: 'CYI', 嘉義縣: 'CYC', 台南市: 'TNN',
  高雄市: 'KHH', 屏東縣: 'PIF', 宜蘭縣: 'ILA', 花蓮縣: 'HUA', 台東縣: 'TTT', 澎湖縣: 'PEH', 金門縣: 'KMN', 連江縣: 'LJU',
}

/** 「案別×區處」組合鍵，例如 case4:16 */
export const slotKey = (caseId: string, officeCode: string) => `${caseId}:${officeCode}`

/** 涵蓋某縣市的所有「案別×區處」組合（依縣市代碼）；不在任何案別的縣市回傳空陣列 */
export function slotsOfCounty(countyId: string): { caseId: string; officeCode: string }[] {
  const out: { caseId: string; officeCode: string }[] = []
  for (const [caseId, codes] of Object.entries(CASE_OFFICE_MAP)) {
    for (const code of codes) if (OFFICE_BY_CODE[code]?.counties.includes(countyId)) out.push({ caseId, officeCode: code })
  }
  return out
}
export const slotsOfCity = (cityName: string) => slotsOfCounty(COUNTY_ID_BY_NAME[cityName] ?? '')
