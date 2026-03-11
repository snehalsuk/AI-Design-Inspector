import type { DesignSystemReport } from '../shared/messages'

function toKey(input: string): string {
  const normalized = input
    .trim()
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return normalized.length ? normalized : 'value'
}

export function generateTailwindConfig(report: DesignSystemReport): string {
  const topColors = [...report.colors].sort((a, b) => b.count - a.count).slice(0, 12)
  const topFonts = [...report.fonts].sort((a, b) => b.count - a.count).slice(0, 8)
  const topSpacing = [...report.spacing].sort((a, b) => b.count - a.count).slice(0, 16)

  const colors: Record<string, string> = {}
  topColors.forEach((c, i) => {
    colors[i === 0 ? 'primary' : `color${i + 1}`] = c.value
  })

  const fontFamily: Record<string, string[]> = {}
  topFonts.forEach((f) => {
    const key = toKey(f.value.split(',')[0] ?? f.value)
    const fonts = f.value
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
    fontFamily[key] = fonts
  })

  const spacing: Record<string, string> = {}
  topSpacing.forEach((s, i) => {
    spacing[String(i + 1)] = s.value
  })

  const config = {
    theme: {
      extend: {
        colors,
        spacing,
        fontFamily,
      },
    },
  }

  const json = JSON.stringify(config, null, 2)
  return `export default ${json}\n`
}
