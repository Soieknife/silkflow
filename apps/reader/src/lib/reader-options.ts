export const READER_THEME_OPTIONS = [
  { value: 'light' as const, label: '浅色' },
  { value: 'sepia' as const, label: '护眼' },
  { value: 'dark' as const, label: '深色' },
]

export const APP_THEME_OPTIONS = [
  { value: 'system' as const, label: '跟随系统' },
  { value: 'light' as const, label: '浅色' },
  { value: 'dark' as const, label: '深色' },
]

export const FONT_SIZES = [14, 16, 18, 20, 22, 24, 28]
export const LINE_HEIGHTS = [1.4, 1.6, 1.7, 1.9, 2.1]
export const MARGINS = [16, 24, 32, 48, 64]

/** Snaps `current` to the nearest option and moves one step. */
export function stepOption(
  values: number[],
  current: number,
  direction: 1 | -1,
): number {
  const index = values.findIndex((value) => value >= current)
  const safeIndex = index === -1 ? values.length - 1 : index
  return values[
    Math.min(values.length - 1, Math.max(0, safeIndex + direction))
  ]!
}
