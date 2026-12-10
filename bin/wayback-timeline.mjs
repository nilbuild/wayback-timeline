#!/usr/bin/env node
import fs from "node:fs"
import { spawn } from "node:child_process"
import path from "node:path"
import { parseArgs } from "node:util"
import { captures, periods } from "../src/cdx.mjs"
import { openPool, shootPeriod } from "../src/shoot.mjs"
import { dedupe, distance, signature } from "../src/dedupe.mjs"
import { render } from "../src/render.mjs"

const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"))

function fail(msg) {
  console.error(`wayback-timeline: ${msg}`)
  process.exit(1)
}

process.on("unhandledRejection", e => fail(e && e.message ? e.message : String(e)))

const HELP = `wayback-timeline ${pkg.version}

Usage: wayback-timeline <site> [options]

Builds a page of every distinct homepage design of <site>
from the Wayback Machine.

Options
  --from <yyyy[mm]>     first capture to consider
  --to <yyyy[mm]>       last capture to consider
  --every <period>      month (default), quarter, year or week
  --thorough            screenshot every period instead of skipping
                        stretches whose ends look the same
  --per <n>             captures to try per period when one is broken (4)
  --width <px>          browser viewport width (1440)
  --scale <n>           device pixel ratio, 2 for retina-sharp images (1)
  --max-height <px>     cut long pages at this height in CSS px (6000)
  --image-width <px>    max width of output images (2880)
  --quality <n>         WebP quality 1-100 (85)
  --threshold <n>       how different a frame must be to count as a new design (8)
  --single              inline every image so the page is one HTML file
  --concurrency <n>     parallel browser pages (4)
  --out <dir>           output folder (./<site>)
  --cache <dir>         screenshot cache, reused on re-runs (./.wayback-cache)
  --fresh               ignore cached screenshots for this site and settings
  --no-open             don't open the page in your browser when done
  -v, --version         print the version
  -h, --help            show this help

Example
  wayback-timeline stripe.com --from 2015 --scale 2`

let parsed
try {
  parsed = parseArgs({
  allowPositionals: true,
  options: {
    from: { type: "string" },
    to: { type: "string" },
    every: { type: "string", default: "month" },
    thorough: { type: "boolean", default: false },
    per: { type: "string", default: "4" },
    width: { type: "string", default: "1440" },
    scale: { type: "string", default: "1" },
    "max-height": { type: "string", default: "6000" },
    "image-width": { type: "string", default: "2880" },
    quality: { type: "string", default: "85" },
    threshold: { type: "string", default: "8" },
    single: { type: "boolean", default: false },
    concurrency: { type: "string", default: "4" },
    out: { type: "string" },
    cache: { type: "string", default: ".wayback-cache" },
    fresh: { type: "boolean", default: false },
    "no-open": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
    version: { type: "boolean", short: "v", default: false },
  },
})
} catch (e) {
  fail(`${e.message}\nRun wayback-timeline --help for options.`)
}
const { values: a, positionals } = parsed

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

const num = (name, min, max) => {
  const v = Number(a[name])
  if (!Number.isFinite(v) || v < min || v > max) {
    fail(`--${name} must be a number from ${min} to ${max}`)
  }
  return v
}
for (const k of ["from", "to"]) {
  if (a[k] && !/^\d{4,14}$/.test(a[k])) {
    fail(`--${k} must look like 2015, 201506 or 20150601`)
  }
}

const o = {
  per: Math.round(num("per", 1, 20)),
  width: Math.round(num("width", 320, 3840)),
  scale: num("scale", 1, 3),
  maxHeight: Math.round(num("max-height", 900, 16000)),
  imageWidth: Math.round(num("image-width", 200, 8000)),
  quality: Math.round(num("quality", 1, 100)),
  threshold: num("threshold", 0, 255),
  single: a.single,
  concurrency: Math.round(num("concurrency", 1, 8)),
  tries: 4,
}
const slug = site.replace(/[^\w.-]+/g, "_")
const cacheDir = path.resolve(a.cache, slug, `${o.width}x${o.scale}-${o.maxHeight}`)
const outDir = path.resolve(a.out || slug)
const statePath = path.join(cacheDir, "state.json")
if (a.fresh) {
  fs.rmSync(cacheDir, { recursive: true, force: true })
}
fs.mkdirSync(cacheDir, { recursive: true })
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {}
const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 1))
const stamp = () => new Date().toTimeString().slice(0, 8)
const fileOf = ts => path.join(cacheDir, `${ts}.png`)
const t0 = Date.now()
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`

console.log(`${stamp()} looking up captures of ${site}`)
const caps = await captures(site, a.from, a.to, `wayback-timeline/${pkg.version}`)
if (!caps.length) {
  fail("the Wayback Machine has no captures of that page in this range")
}
const list = periods(caps, a.every, o.per)
console.log(`${stamp()} ${plural(caps.length, "capture")} in ${plural(list.length, a.every)}`)

let pool = null
let shot = 0
const inflight = new Map()
const sigs = new Map()

const done = p => state[p.key] && (!state[p.key].ts || fs.existsSync(fileOf(state[p.key].ts)))

function take(i) {
  const p = list[i]
  if (done(p)) {
    return Promise.resolve(state[p.key])
  }
  if (!inflight.has(i)) {
    inflight.set(i, (async () => {
      if (!pool) {
        pool = openPool(o)
      }
      const best = await shootPeriod(await pool, p, cacheDir, o, (key, ts, msg) => console.log(`${stamp()} ${key} ${ts} ${msg}`))
      state[p.key] = best ? { ts: best.ts, original: best.original, broken: best.broken } : { ts: null }
      save()
      shot++
      console.log(`${stamp()} ${p.key} ${best ? `kept ${best.ts}` : "no clean capture, skipped"} (${plural(shot, "period")} shot)`)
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
  if (pool) {
    await (await pool).close().catch(() => {})
  }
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
if (pool) {
  await (await pool).close()
}

const shots = list
  .map(p => state[p.key])
  .filter(s => s && s.ts && fs.existsSync(fileOf(s.ts)))
  .map(s => ({ ...s, file: fileOf(s.ts) }))
const skipped = list.length - list.filter(done).length
console.log(`${stamp()} ${plural(shot, "period")} shot this run, ${skipped} skipped as unchanged, comparing ${plural(shots.length, "screenshot")}`)
if (!shots.length) {
  fail("no usable screenshots: every capture was broken or unreachable")
}
const designs = await dedupe(shots, o.threshold, sigs)
console.log(`${stamp()} ${plural(designs.length, "distinct design")}, encoding images`)
const file = await render(designs, site, outDir, o)
const mb = fs.statSync(file).size / 1e6
const secs = Math.round((Date.now() - t0) / 1000)
console.log(`${stamp()} done in ${secs >= 120 ? `${Math.round(secs / 60)} min` : `${secs}s`}: ${path.relative(process.cwd(), file)}${o.single ? ` (${mb.toFixed(1)} MB)` : ""}`)

if (!a["no-open"] && process.stdout.isTTY) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [file]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", file]] : ["xdg-open", [file]]
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" })
  child.on("error", () => {})
  child.unref()
}
