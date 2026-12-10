import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
const TEMPLATES = new URL("../templates/", import.meta.url)

const FORMATS = {
  webp: { mime: "image/webp", encode: (s, q) => s.webp({ quality: q, effort: 5 }) },
  jpg: { mime: "image/jpeg", encode: (s, q) => s.jpeg({ quality: q, mozjpeg: true }) },
  png: { mime: "image/png", encode: s => s.png({ compressionLevel: 9 }) },
}
export const IMAGE_FORMATS = Object.keys(FORMATS)

const label = ts => `${MONTHS[+ts.slice(4, 6) - 1]} ${ts.slice(0, 4)}`
export const isoDay = ts => `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}`
const isoMonth = ts => `${ts.slice(0, 4)}-${ts.slice(4, 6)}`
const months = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + +b.slice(4, 6) - +a.slice(4, 6)
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

function life(a, b) {
  if (!b) {
    return "still live"
  }
  const m = months(a, b)
  if (m < 1) {
    return "under a month"
  }
  if (m < 24) {
    return `${m} month${m > 1 ? "s" : ""}`
  }
  return `about ${Math.round(m / 12)} years`
}

export async function encode(file, o, withThumb = true) {
  const { width, height } = await sharp(file).metadata()
  const fmt = FORMATS[o.imageFormat]
  const maxH = Math.min(16000, o.maxHeight * o.scale)
  const full = await fmt.encode(sharp(file)
    .extract({ left: 0, top: 0, width, height: Math.min(height, maxH) })
    .resize({ width: Math.min(width, o.imageWidth) }), o.quality)
    .toBuffer()
  const meta = await sharp(full).metadata()
  let thumb = null
  if (withThumb) {
    thumb = await fmt.encode(sharp(file)
      .extract({ left: 0, top: 0, width, height: Math.min(height, Math.round(width * 0.625)) })
      .resize(800, 500, { fit: "cover", position: "top" }), 78)
      .toBuffer()
  }
  return { full, thumb, width: meta.width, height: meta.height, mime: fmt.mime }
}

export async function render(designs, site, outDir, o, meta) {
  const ext = o.imageFormat
  for (const dir of ["img", "thumb"]) {
    fs.rmSync(path.join(outDir, dir), { recursive: true, force: true })
  }
  fs.rmSync(path.join(outDir, "index.html"), { force: true })
  if (!o.single) {
    fs.mkdirSync(path.join(outDir, "img"), { recursive: true })
    fs.mkdirSync(path.join(outDir, "thumb"), { recursive: true })
  }
  fs.mkdirSync(outDir, { recursive: true })
  const page = []
  const list = []
  const used = new Set()
  for (let i = 0; i < designs.length; i++) {
    const d = designs[i]
    const next = designs[i + 1]
    const enc = await encode(d.file, o)
    let name = meta.every === "week" ? isoDay(d.ts) : isoMonth(d.ts)
    if (used.has(name)) {
      name = `${name}-${d.ts}`
    }
    used.add(name)
    const wb = `https://web.archive.org/web/${d.shot}/${d.original}`
    const item = {
      ts: d.ts,
      y: +d.ts.slice(0, 4),
      m: +d.ts.slice(4, 6),
      label: label(d.ts),
      next: next ? label(next.ts) : null,
      life: life(d.ts, next && next.ts),
      ar: +(enc.height / enc.width).toFixed(4),
      wb,
    }
    let image = null
    let thumb = null
    if (o.single) {
      item.src = `data:${enc.mime};base64,${enc.full.toString("base64")}`
      item.thumb = `data:${enc.mime};base64,${enc.thumb.toString("base64")}`
    } else {
      image = `img/${name}.${ext}`
      thumb = `thumb/${name}.${ext}`
      fs.writeFileSync(path.join(outDir, image), enc.full)
      fs.writeFileSync(path.join(outDir, thumb), enc.thumb)
      item.src = image
      item.thumb = thumb
    }
    page.push(item)
    list.push({
      date: isoMonth(d.ts),
      firstSeen: isoDay(d.ts),
      lastSeen: isoDay(d.until),
      nextDesign: next ? isoMonth(next.ts) : null,
      months: next ? months(d.ts, next.ts) : null,
      latest: !next,
      capture: d.shot,
      waybackUrl: wb,
      image,
      thumb,
      width: enc.width,
      height: enc.height,
    })
  }
  let html = null
  if (o.html) {
    const range = page.length ? `${page[0].y}–${page[page.length - 1].y}` : ""
    const blob = JSON.stringify(page).replace(/</g, "\\u003c")
    const doc = fs.readFileSync(new URL("page.html", TEMPLATES), "utf8")
      .replace("/*SNAPS*/[]", () => blob)
      .replaceAll("__SITE__", escHtml(site))
      .replaceAll("__RANGE__", escHtml(range))
    html = "index.html"
    fs.writeFileSync(path.join(outDir, html), doc)
  }
  const manifest = {
    site,
    dir: outDir,
    html,
    every: meta.every,
    from: meta.from || null,
    to: meta.to || null,
    generatedAt: new Date().toISOString(),
    count: list.length,
    designs: list,
  }
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2))
  return manifest
}
