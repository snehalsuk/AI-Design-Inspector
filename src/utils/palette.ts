import { hslToRgb, rgbToHex, rgbToHsl, type Rgb } from './color'

export type Harmony = 'analogous' | 'complementary' | 'triadic'

export function buildHarmonyHues(baseHue: number, harmony: Harmony): number[] {
  const h = ((baseHue % 360) + 360) % 360
  switch (harmony) {
    case 'analogous':
      return [h, (h + 30) % 360, (h + 330) % 360]
    case 'complementary':
      return [h, (h + 180) % 360]
    case 'triadic':
      return [h, (h + 120) % 360, (h + 240) % 360]
  }
}

export function buildScaleFromBaseRgb(base: Rgb): string[] {
  const { h, s, l } = rgbToHsl(base)
  const stops = [92, 86, 78, 70, 62, l, 48, 38, 28, 18].map((v) => Math.max(0, Math.min(100, v)))
  return stops.map((lightness) => rgbToHex(hslToRgb(h, Math.max(10, s), lightness)))
}

export function generatePalette(baseHexOrRgbCss: string, harmony: Harmony): { base: string; swatches: string[] } | null {
  const normalized = baseHexOrRgbCss.trim()
  const rgbMatch = /^#([0-9a-f]{6})$/i.exec(normalized)
  let baseRgb: Rgb | null = null
  if (rgbMatch) {
    const hex = rgbMatch[1]
    baseRgb = {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    }
  } else {
    const m = /^rgb\(\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s*\)$/i.exec(normalized)
    if (m) {
      baseRgb = { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) }
    }
  }
  if (!baseRgb) return null

  const baseHex = rgbToHex(baseRgb)
  const { h, s, l } = rgbToHsl(baseRgb)
  const hues = buildHarmonyHues(h, harmony)

  const swatches: string[] = []
  for (const hue of hues) {
    const baseForHue = hslToRgb(hue, s, l)
    swatches.push(...buildScaleFromBaseRgb(baseForHue))
  }

  const unique = Array.from(new Set(swatches.map((x) => x.toUpperCase())))
  return { base: baseHex, swatches: unique }
}

export function exportPaletteCssVariables(swatches: string[]): string {
  const lines = swatches.map((hex, i) => `  --adi-color-${String(i).padStart(2, '0')}: ${hex};`)
  return `:root {\n${lines.join('\n')}\n}`
}
