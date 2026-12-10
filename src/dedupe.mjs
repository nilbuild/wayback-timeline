import sharp from "sharp"

const SW = 72
const SH = 135

export async function signature(file) {
  const { width, height } = await sharp(file).metadata()
  const want = Math.round(width * SH / SW)
  const top = await sharp(file).extract({ left: 0, top: 0, width, height: Math.min(height, want) }).png().toBuffer()
  const padded = height < want ? await sharp(top).extend({ bottom: want - height, background: "#ffffff" }).png().toBuffer() : top
  const raw = await sharp(padded).resize(SW, SH, { fit: "fill" }).greyscale().raw().toBuffer()
  let sum = 0
  for (const v of raw) {
    sum += v
  }
  const mean = sum / raw.length
  let dev = 0
  for (const v of raw) {
    dev += (v - mean) ** 2
  }
  return { raw, std: Math.sqrt(dev / raw.length), width, height }
}

export function distance(a, b) {
  let d = 0
  for (let i = 0; i < a.length; i++) {
    d += Math.abs(a[i] - b[i])
  }
  return d / a.length
}

export async function dedupe(shots, threshold, cache = new Map()) {
  const groups = []
  for (const s of shots) {
    const sig = cache.get(s.file) || await signature(s.file)
    if (sig.std < 2) {
      continue
    }
    const item = { ...s, sig }
    const g = groups[groups.length - 1]
    if (g && distance(g.anchor.raw, sig.raw) < threshold) {
      g.members.push(item)
      continue
    }
    groups.push({ anchor: sig, members: [item] })
  }
  return groups.map(g => {
    const pick = g.members.reduce((a, b) => (b.broken < a.broken ? b : a))
    return {
      ts: g.members[0].ts,
      shot: pick.ts,
      until: g.members[g.members.length - 1].ts,
      original: pick.original,
      file: pick.file,
      width: pick.sig.width,
      height: pick.sig.height,
      merged: g.members.length,
    }
  })
}
