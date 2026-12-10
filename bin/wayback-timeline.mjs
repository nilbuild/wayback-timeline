#!/usr/bin/env node
import fs from "node:fs"
import { spawn } from "node:child_process"
import path from "node:path"
import { parseArgs } from "node:util"
import { captures, nearest, periods } from "../src/cdx.mjs"
import { openPool, shootPeriod } from "../src/shoot.mjs"
import { dedupe, distance, signature } from "../src/dedupe.mjs"
import { encode, IMAGE_FORMATS, isoDay, render } from "../src/render.mjs"

const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"))
const UA = `wayback-timeline/${pkg.version}`
let jsonMode = process.argv.includes("--json")

function exit(code, out) {
  if (out) {
    const buf = Buffer.from(out + "\n")
    let off = 0
    while (off < buf.length) {
      try {
        off += fs.writeSync(1, buf, off)
      } catch (e) {
        if (e.code !== "EAGAIN") {
          break
        }
      }
    }
  }
  process.exit(code)
}

function fail(msg, code = 1) {
  console.error(`wayback-timeline: ${msg}`)
  exit(code, jsonMode ? JSON.stringify({ ok: false, error: msg, code }) : null)
}

const crash = e => fail(e && e.message ? e.message : String(e), (e && e.exitCode) || 1)
process.on("unhandledRejection", crash)
process.on("uncaughtException", crash)

const HELP = `wayback-timeline ${pkg.version}

Usage: wayback-timeline <site> [options]

Builds a page of every distinct homepage design of <site>
from the Wayback Machine.

Range
  --from <date>         first capture to consider (2015, 2015-06, 2015-06-01)
  --to <date>           last capture to consider
  --every <period>      month (default), quarter, year or week
  --at <date>           screenshot only the capture closest to this date
  --dry-run             list the periods and captures, take no screenshots

Output
  --out <dir>           output folder (./<site>)
  --no-html             write images and manifest.json only
  --single              inline every image so the page is one HTML file
  --image-format <f>    webp (default), png or jpg
  --json                print the result as JSON on stdout
  -q, --quiet           no progress output
  --no-open             don't open the page in your browser when done

Screenshots
  --scale <n>           device pixel ratio, 2 for retina images (1)
  --width <px>          browser viewport width (1440)
  --max-height <px>     cut long pages at this height, 900 for above the fold (6000)
  --image-width <px>    max width of output images (2880)
  --quality <n>         webp and jpg quality 1-100 (85)

Detection
  --threshold <n>       how different a frame must be to count as a new design (8)
  --thorough            screenshot every period instead of skipping
                        stretches whose ends look the same
  --per <n>             captures to try per period when one is broken (4)

Run
  --concurrency <n>     parallel browser pages (4)
  --cache <dir>         screenshot cache, reused on re-runs (./.wayback-cache)
  --fresh               ignore cached screenshots for this site and settings
  -v, --version         print the version
  -h, --help            show this help

Exit codes
  0 done, 1 bad usage, 2 no captures in range, 3 Wayback Machine unreachable,
  4 no usable screenshots, 5 no browser found

Examples
  wayback-timeline stripe.com --from 2015 --scale 2
  wayback-timeline stripe.com --json --no-html --image-format png -q
  wayback-timeline stripe.com --at 2015-06`

let parsed
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: "string" },
      to: { type: "string" },
      every: { type: "string", default: "month" },
      at: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      out: { type: "string" },
      "no-html": { type: "boolean", default: false },
      single: { type: "boolean", default: false },
      "image-format": { type: "string", default: "webp" },
      json: { type: "boolean", default: false },
      quiet: { type: "boolean", short: "q", default: false },
      "no-open": { type: "boolean", default: false },
      scale: { type: "string", default: "1" },
      width: { type: "string", default: "1440" },
      "max-height": { type: "string", default: "6000" },
      "image-width": { type: "string", default: "2880" },
      quality: { type: "string", default: "85" },
      threshold: { type: "string", default: "8" },
      thorough: { type: "boolean", default: false },
      per: { type: "string", default: "4" },
      concurrency: { type: "string", default: "4" },
      cache: { type: "string", default: ".wayback-cache" },
      fresh: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  })
} catch (e) {
  fail(`${e.message}\nRun wayback-timeline --help for options.`)
}
const { values: a, positionals } = parsed
jsonMode = a.json

if (a.version) {
  console.log(pkg.version)
  process.exit(0)
}
if (a.help || positionals.length !== 1) {
  console.log(HELP)
  process.exit(a.help ? 0 : 1)
}

const site = positionals[0].replace(/^https?:\/\//, "").replace(/\/+$/, "")
if (!/^[a-z0-9.-]+\.[a-z]{2,}(\/[\w\-./~%]*)?$/i.test(site)) {
  fail(`"${positionals[0]}" doesn't look like a site, try something like example.com`)
}
const STEPS = { month: 12, quarter: 4, year: 1, week: 52 }
if (!STEPS[a.every]) {
  fail("--every must be month, quarter, year or week")
}
if (!IMAGE_FORMATS.includes(a["image-format"])) {
  fail(`--image-format must be ${IMAGE_FORMATS.join(", ")}`)
}
if (a.single && a["no-html"]) {
  fail("--single and --no-html can't be used together")
}
if (a.at && (a.from || a.to)) {
  fail("--at can't be combined with --from or --to")
}

const date = (name, fill) => {
  const v = a[name]
  if (!v) {
    return undefined
  }
  const d = v.replace(/-/g, "")
  if (!/^\d{4}(\d{2}){0,5}$/.test(d)) {
    fail(`--${name} must look like 2015, 2015-06 or 2015-06-01`)
  }
  return fill ? (d + fill.slice(d.length - 4)).slice(0, 14) : d
}
const num = (name, min, max) => {
  const v = Number(a[name])
  if (!Number.isFinite(v) || v < min || v > max) {
    fail(`--${name} must be a number from ${min} to ${max}`)
  }
  return v
}

const pretty = d => (d ? [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8)].filter(Boolean).join("-") : null)
const from = date("from")
const to = date("to")
const at = date("at", "0715000000000000")
const o = {
  per: Math.round(num("per", 1, 20)),
  width: Math.round(num("width", 320, 3840)),
  scale: num("scale", 1, 3),
  maxHeight: Math.round(num("max-height", 300, 16000)),
  imageWidth: Math.round(num("image-width", 200, 8000)),
  quality: Math.round(num("quality", 1, 100)),
  threshold: num("threshold", 0, 255),
  single: a.single,
  html: !a["no-html"],
  imageFormat: a["image-format"],
  concurrency: Math.round(num("concurrency", 1, 8)),
  tries: 4,
}
const slug = site.replace(/[^\w.-]+/g, "_")
const cacheDir = path.resolve(a.cache, slug, `${o.width}x${o.scale}-${o.maxHeight}`)
const outDir = path.resolve(a.out || slug)
const t0 = Date.now()
const stamp = () => new Date().toTimeString().slice(0, 8)
const log = a.quiet ? () => {} : msg => console.error(`${stamp()} ${msg}`)
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`
const elapsed = () => {
  const s = Math.round((Date.now() - t0) / 1000)
  return s >= 120 ? `${Math.round(s / 60)} min` : `${s}s`
}
const done = result => exit(0, a.json ? JSON.stringify({ ok: true, ...result }, null, 2) : null)

let pool = null
const getPool = () => {
  if (!pool) {
    pool = openPool(o)
  }
  return pool
}
const closePool = async () => {
  if (pool) {
    await (await pool).close().catch(() => {})
  }
}
const shotLog = (key, ts, msg) => log(`${key} ${ts} ${msg}`)

if (a.at) {
  log(`looking up the capture of ${site} closest to ${isoDay(at)}`)
  const cands = await nearest(site, at, o.per, UA)
  if (!cands.length) {
    fail("the Wayback Machine has no captures of that page", 2)
  }
  if (a.fresh) {
    fs.rmSync(cacheDir, { recursive: true, force: true })
  }
  fs.mkdirSync(cacheDir, { recursive: true })
  const cached = cands.find(c => fs.existsSync(path.join(cacheDir, `${c.ts}.png`)))
  const best = cached
    ? { ...cached, file: path.join(cacheDir, `${cached.ts}.png`) }
    : await shootPeriod(await getPool(), { key: isoDay(at), candidates: cands }, cacheDir, o, shotLog)
  await closePool()
  if (!best) {
    fail("no usable screenshot: every nearby capture was broken or unreachable", 4)
  }
  const enc = await encode(best.file, o, false)
  fs.mkdirSync(outDir, { recursive: true })
  const image = path.join(outDir, `${isoDay(best.ts)}.${o.imageFormat}`)
  fs.writeFileSync(image, enc.full)
  log(`done in ${elapsed()}: ${path.relative(process.cwd(), image)}`)
  done({
    site,
    requested: isoDay(at),
    date: isoDay(best.ts),
    capture: best.ts,
    waybackUrl: `https://web.archive.org/web/${best.ts}/${best.original}`,
    image,
    width: enc.width,
    height: enc.height,
  })
}

log(`looking up captures of ${site}`)
const caps = await captures(site, from, to, UA)
if (!caps.length) {
  fail("the Wayback Machine has no captures of that page in this range", 2)
}
const list = periods(caps, a.every, o.per)
log(`${plural(caps.length, "capture")} in ${plural(list.length, a.every)}`)

if (a["dry-run"]) {
  const rows = list.map(p => ({
    period: p.key,
    captures: p.count,
    candidates: p.candidates.map(c => ({ capture: c.ts, waybackUrl: `https://web.archive.org/web/${c.ts}/${c.original}` })),
  }))
  if (!a.json) {
    for (const r of rows) {
      console.log(`${r.period.padEnd(8)} ${String(r.captures).padStart(4)} captures  ${r.candidates[0].waybackUrl}`)
    }
  }
  done({ site, every: a.every, from: pretty(from), to: pretty(to), captures: caps.length, periods: rows })
}

if (a.fresh) {
  fs.rmSync(cacheDir, { recursive: true, force: true })
}
fs.mkdirSync(cacheDir, { recursive: true })
const statePath = path.join(cacheDir, "state.json")
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {}
const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 1))
const fileOf = ts => path.join(cacheDir, `${ts}.png`)

let shot = 0
const inflight = new Map()
const sigs = new Map()
const isDone = p => state[p.key] && (!state[p.key].ts || fs.existsSync(fileOf(state[p.key].ts)))

function take(i) {
  const p = list[i]
  if (isDone(p)) {
    return Promise.resolve(state[p.key])
  }
  if (!inflight.has(i)) {
    inflight.set(i, (async () => {
      const best = await shootPeriod(await getPool(), p, cacheDir, o, shotLog)
      state[p.key] = best ? { ts: best.ts, original: best.original, broken: best.broken } : { ts: null }
      save()
      shot++
      log(`${p.key} ${best ? `kept ${best.ts}` : "no clean capture, skipped"} (${plural(shot, "period")} shot)`)
      return state[p.key]
    })())
  }
  return inflight.get(i)
}

async function sigOf(i) {
  const s = state[list[i].key]
  if (!s || !s.ts) {
    return null
  }
  const f = fileOf(s.ts)
  if (!sigs.has(f)) {
    sigs.set(f, await signature(f))
  }
  return sigs.get(f)
}

async function same(i, j) {
  const [x, y] = await Promise.all([sigOf(i), sigOf(j)])
  return !!(x && y && distance(x.raw, y.raw) < o.threshold * 0.75)
}

async function refine(lo, hi) {
  if (hi - lo <= 1) {
    return
  }
  if (await same(lo, hi)) {
    return
  }
  const mid = (lo + hi) >> 1
  await take(mid)
  await Promise.all([refine(lo, mid), refine(mid, hi)])
}

process.on("SIGINT", async () => {
  save()
  await closePool()
  process.exit(130)
})

const step = a.thorough ? 1 : STEPS[a.every]
const anchors = []
for (let i = 0; i < list.length; i += step) {
  anchors.push(i)
}
if (anchors[anchors.length - 1] !== list.length - 1) {
  anchors.push(list.length - 1)
}
await Promise.all(anchors.map(take))
await Promise.all(anchors.slice(1).map((hi, k) => refine(anchors[k], hi)))
await closePool()

const shots = list
  .map(p => state[p.key])
  .filter(s => s && s.ts && fs.existsSync(fileOf(s.ts)))
  .map(s => ({ ...s, file: fileOf(s.ts) }))
const skipped = list.length - list.filter(isDone).length
log(`${plural(shot, "period")} shot this run, ${skipped} skipped as unchanged, comparing ${plural(shots.length, "screenshot")}`)
if (!shots.length) {
  fail("no usable screenshots: every capture was broken or unreachable", 4)
}
const designs = await dedupe(shots, o.threshold, sigs)
log(`${plural(designs.length, "distinct design")}, encoding images`)
const manifest = await render(designs, site, outDir, o, { every: a.every, from: pretty(from), to: pretty(to) })
const main = manifest.html ? path.join(outDir, manifest.html) : path.join(outDir, "manifest.json")
log(`done in ${elapsed()}: ${path.relative(process.cwd(), main)}`)

if (manifest.html && !a["no-open"] && !a.json && process.stdout.isTTY) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [main]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", main]] : ["xdg-open", [main]]
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" })
  child.on("error", () => {})
  child.unref()
}
done(manifest)
