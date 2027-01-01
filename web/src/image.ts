// "Save as image": draws a received letter on paper and downloads it as a PNG.
import type { Kept } from './keep'
import { shortDate } from './util'

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    if (!paragraph.trim()) {
      lines.push('')
      continue
    }
    let line = ''
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word
      if (ctx.measureText(next).width <= width || !line) {
        line = next
      } else {
        lines.push(line)
        line = word
      }
    }
    lines.push(line)
  }
  return lines
}

export async function saveLetterImage(letter: Kept): Promise<void> {
  const scale = 2
  const width = 900
  const pad = 80
  const lineHeight = 40
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const font = '26px Georgia, "Iowan Old Style", "Times New Roman", serif'
  ctx.font = font
  const lines = wrap(ctx, letter.text, width - pad * 2)
  const height = pad * 2 + 70 + lines.length * lineHeight + 60

  canvas.width = width * scale
  canvas.height = height * scale
  ctx.scale(scale, scale)
  ctx.fillStyle = '#fffaf0'
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = 'rgba(160, 130, 90, 0.18)'
  ctx.lineWidth = 1
  for (let y = pad + 70 + 12; y < height - pad; y += lineHeight) {
    ctx.beginPath()
    ctx.moveTo(pad, y)
    ctx.lineTo(width - pad, y)
    ctx.stroke()
  }
  ctx.fillStyle = '#9d1c1f'
  ctx.beginPath()
  ctx.arc(width - pad - 24, pad + 14, 24, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#7a6652'
  ctx.font = '18px -apple-system, "Segoe UI", Helvetica, Arial, sans-serif'
  ctx.fillText(`Letter #${letter.seq} · sealed ${shortDate(letter.sealedAt)}`, pad, pad + 20)
  ctx.fillStyle = '#2b2118'
  ctx.font = font
  lines.forEach((line, i) => ctx.fillText(line, pad, pad + 70 + i * lineHeight))
  ctx.fillStyle = '#7a6652'
  ctx.font = 'italic 17px Georgia, serif'
  ctx.fillText('Left for me by a stranger, on The Sealed Letter.', pad, height - pad + 20)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) return
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `sealed-letter-${letter.seq}.png`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5_000)
}
