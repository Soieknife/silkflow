import type { UserSettings } from '@shared/types'

export function defaultSettings(): UserSettings {
  return {
    reader: {
      theme: 'light',
      appTheme: 'system',
      fontSize: 18,
      lineHeight: 1.7,
      margin: 32,
      flow: 'paginated',
      bionic: false,
    },
  }
}
