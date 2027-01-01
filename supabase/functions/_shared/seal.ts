// A seal's wax colour, taken from its link's hash. The page's chain and the README envelope both
// use this, so a visitor sees the same colour in both places. No imports, so the page can use it.
export function sealHsl(hash: string): [number, number, number] {
  const n = parseInt(hash.slice(0, 6), 16) || 0
  return [n % 360, 45 + ((n >> 9) % 20), 34 + ((n >> 14) % 10)]
}

export function sealColor(hash: string): string {
  const [h, s, l] = sealHsl(hash)
  return `hsl(${h} ${s}% ${l}%)`
}

export function sealHex(hash: string): string {
  const [h, s, l] = sealHsl(hash)
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
  const channel = (k: number) => {
    const t = (k + h / 30) % 12
    const v = l / 100 - a * Math.max(-1, Math.min(t - 3, 9 - t, 1))
    return Math.round(v * 255).toString(16).padStart(2, '0')
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`
}
