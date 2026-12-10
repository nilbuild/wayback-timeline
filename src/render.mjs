import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
const TEMPLATES = new URL("../templates/", import.meta.url)

const label = ts => `${MONTHS[+ts.slice(4, 6) - 1]} ${ts.slice(0, 4)}`
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c])

function life(a, b) {
  if (!b) {
    return "still live"
  }
  const m = (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + +b.slice(4, 6) - +a.slice(4, 6)
  if (m < 1) {
    return "under a month"
  }
  if (m < 24) {
    return `${m} month${m > 1 ? "s" : ""}`
  }
  return `about ${Math.round(m / 12)} years`
}

async function encode(d, o) {
  const maxH = Math.min(16000, o.maxHeight * o.scale)
  const full = await sharp(d.file)
    .extract({ left: 0, top: 0, width: d.width, height: Math.min(d.height, maxH) })
    .resize({ width: Math.min(d.width, o.imageWidth) })
    .webp({ quality: o.quality, effort: 5 })
    .toBuffer()
  const tw = Math.min(d.width, Math.round(d.width * 0.625))
  const thumb = await sharp(d.file)
    .extract({ left: 0, top: 0, width: d.width, height: Math.min(d.height, tw) })
    .resize(800, 500, { fit: "cover", position: "top" })
    .webp({ quality: 78 })
    .toBuffer()
  const meta = await sharp(full).metadata()
  return { full, thumb, ar: meta.height / meta.width }
}

export async function render(designs, site, outDir, o) {
  fs.rmSync(path.join(outDir, "img"), { recursive: true, force: true })
  fs.rmSync(path.join(outDir, "thumb"), { recursive: true, force: true })
  fs.mkdirSync(path.join(outDir, "img"), { recursive: true })
  fs.mkdirSync(path.join(outDir, "thumb"), { recursive: true })
  const data = []
  for (let i = 0; i < designs.length; i++) {
    const d = designs[i]
    const next = designs[i + 1]
    const enc = await encode(d, o)
    const base = {
      ts: d.ts,
      y: +d.ts.slice(0, 4),
      m: +d.ts.slice(4, 6),
      label: label(d.ts),
      next: next ? label(next.ts) : null,
      life: life(d.ts, next && next.ts),
      ar: +enc.ar.toFixed(4),
      wb: `https://web.archive.org/web/${d.shot}/${d.original}`,
    }
    if (o.single) {
      base.src = `data:image/webp;base64,${enc.full.toString("base64")}`
      base.thumb = `data:image/webp;base64,${enc.thumb.toString("base64")}`
    } else {
      fs.writeFileSync(path.join(outDir, "img", `${d.ts}.webp`), enc.full)
      fs.writeFileSync(path.join(outDir, "thumb", `${d.ts}.webp`), enc.thumb)
      base.src = `img/${d.ts}.webp`
      base.thumb = `thumb/${d.ts}.webp`
    }
    data.push(base)
  }
  if (o.single) {
    fs.rmSync(path.join(outDir, "img"), { recursive: true, force: true })
    fs.rmSync(path.join(outDir, "thumb"), { recursive: true, force: true })
  }
  const range = data.length ? `${data[0].y}–${data[data.length - 1].y}` : ""
  const blob = JSON.stringify(data).replace(/</g, "\\u003c")
  const html = fs.readFileSync(new URL("page.html", TEMPLATES), "utf8")
    .replace("/*SNAPS*/[]", () => blob)
    .replaceAll("__SITE__", escHtml(site))
    .replaceAll("__RANGE__", escHtml(range))
  const file = path.join(outDir, "index.html")
  fs.writeFileSync(file, html)
  return file
}
