/**
 * 内置离线城市回落表（仅在 /api/bazi/cities 不可达时兜底）。
 */
export interface CityOption {
  label: string
  longitude: number
  latitude: number
  timezone: string
}

export const FALLBACK_CITIES: CityOption[] = [
  { label: '浙江 · 杭州', longitude: 120.1551, latitude: 30.2741, timezone: 'Asia/Shanghai' },
  { label: '上海', longitude: 121.4737, latitude: 31.2304, timezone: 'Asia/Shanghai' },
  { label: '北京', longitude: 116.4074, latitude: 39.9042, timezone: 'Asia/Shanghai' },
  { label: '广东 · 深圳', longitude: 114.0579, latitude: 22.5431, timezone: 'Asia/Shanghai' },
  { label: '四川 · 成都', longitude: 104.0668, latitude: 30.5728, timezone: 'Asia/Shanghai' },
  { label: '江苏 · 南京', longitude: 118.7969, latitude: 32.0603, timezone: 'Asia/Shanghai' },
]
