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
  const margin = 64
  const lineHeight = 40
  const top = 150
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  // The typed-letter face used on the page. Falls back to Courier if it hasn't loaded.
  const mono = '"Courier Prime", "Courier New", Courier, monospace'
  const serif = '"Newsreader Variable", Georgia, "Times New Roman", serif'
  await Promise.allSettled([
    document.fonts.load(`22px ${mono}`),
    document.fonts.load(`italic 24px ${serif}`),
  ])
  const font = `22px ${mono}`
  ctx.font = font
  const lines = wrap(ctx, letter.text, width - pad - margin - 40)
  const height = top + lines.length * lineHeight + 150
  canvas.width = width * scale
  canvas.height = height * scale
  ctx.scale(scale, scale)
  // Paper, rules and a margin line.
  ctx.fillStyle = '#fbf8f0'
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = '#b9c6dd'
  ctx.lineWidth = 1
  for (let y = top + 11; y < height - 70; y += lineHeight) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }
  ctx.strokeStyle = '#d9826f'
  ctx.beginPath()
  ctx.moveTo(pad + 16, 0)
  ctx.lineTo(pad + 16, height)
  ctx.stroke()
  // A red postmark.
  ctx.save()
  ctx.translate(width - 120, 82)
  ctx.rotate(-0.2)
  ctx.strokeStyle = 'rgba(193, 53, 28, 0.8)'
  ctx.fillStyle = 'rgba(193, 53, 28, 0.8)'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(0, 0, 50, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.arc(0, 0, 39, 0, Math.PI * 2)
  ctx.stroke()
  ctx.textAlign = 'center'
  ctx.font = `bold 14px ${mono}`
  ctx.fillText('OPENED', 0, -4)
  ctx.fillText(shortDate(letter.receivedAt).toUpperCase(), 0, 16)
  ctx.restore()
  ctx.textAlign = 'left'
  ctx.fillStyle = '#5b554a'
  ctx.font = `15px ${mono}`
  ctx.fillText(`LETTER #${letter.seq} \u00b7 SEALED ${shortDate(letter.sealedAt).toUpperCase()}`, pad + margin - 40, 78)
  ctx.fillStyle = '#1c1a16'
  ctx.font = font
  lines.forEach((line, i) => ctx.fillText(line, pad + margin - 40, top + i * lineHeight))
  ctx.fillStyle = '#5b554a'
  ctx.font = `italic 24px ${serif}`
  ctx.textAlign = 'right'
  ctx.fillText('\u2014 a stranger', width - pad, top + lines.length * lineHeight + 30)
  ctx.textAlign = 'left'
  ctx.font = `13px ${mono}`
  ctx.fillText('LEFT FOR ME BY A STRANGER, ON THE SEALED LETTER', pad + margin - 40, height - 36)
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
