import fs from "node:fs"
import { chromium } from "playwright"
import { sleep } from "./cdx.mjs"

const HIDE = `#wm-ipp-base,#wm-ipp,#donato,#onetrust-banner-sdk,#onetrust-consent-sdk,#CybotCookiebotDialog,.cc-window,.cookie-banner,.cookie-consent,#cookie-banner,#cookie-consent,#cookie-notice,.cookie-notice,#intercom-container,.intercom-lightweight-app,#drift-widget-container,#hubspot-messages-iframe-container{display:none!important}*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important}`
const SKIP_CSS = /fonts\.googleapis|typekit|fontawesome|cloud\.typography|[-_.]ie\d*\.css|print\.css/i
const BLOCK = /google-analytics\.com|googletagmanager\.com|googleadservices\.com|googlesyndication\.com|doubleclick\.net|connect\.facebook\.net|facebook\.com\/tr|platform\.twitter\.com|\/analytics\.js|quantserve\.com|scorecardresearch\.com|mixpanel\.com|cdn\.segment\.(com|io)|api\.segment\.io|hotjar\.com|bat\.bing\.com|adservice\.google|optimizely\.com|newrelic\.com|nr-data\.net|widget\.intercom\.io|intercomcdn\.com|js\.driftt\.com|hs-scripts\.com|hs-analytics\.net|zdassets\.com|static\.olark\.com|crazyegg\.com|fullstory\.com|clarity\.ms|youtube\.com\/embed|player\.vimeo\.com|fast\.wistia\.(com|net)|disqus\.com|addthis\.com|sharethis\.com|\/b\/ss\//i
const BLOCK_TYPES = new Set(["media", "websocket", "eventsource", "manifest", "texttrack", "ping"])
const BUSY = /Too Many Requests|Couldn't reach web\.archive\.org/i
const MISSING = /Wayback Machine has not archived|This snapshot cannot be displayed|Hrm\.\s/i

let pauseUntil = 0

async function waitTurn() {
  while (Date.now() < pauseUntil) {
    await sleep(pauseUntil - Date.now())
  }
}

function backoff(ms) {
  pauseUntil = Math.max(pauseUntil, Date.now() + ms)
}

export async function openPool(o) {
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" })).catch(() => {
    throw Object.assign(new Error("no browser found. Install Chrome, or run: npx playwright install chromium"), { exitCode: 5 })
  })
  const free = []
  for (let i = 0; i < o.concurrency; i++) {
    const ctx = await browser.newContext({ viewport: { width: o.width, height: 900 }, deviceScaleFactor: o.scale })
    await ctx.route("**/*", route => {
      const req = route.request()
      if (BLOCK_TYPES.has(req.resourceType()) || BLOCK.test(req.url())) {
        return route.abort()
      }
      return route.continue()
    })
    free.push(ctx)
  }
  const waiters = []
  return {
    async use(fn) {
      const ctx = free.length ? free.pop() : await new Promise(r => waiters.push(r))
      try {
        return await fn(ctx)
      } finally {
        const next = waiters.shift()
        if (next) {
          next(ctx)
        } else {
          free.push(ctx)
        }
      }
    },
    close: () => browser.close(),
  }
}

async function attempt(ctx, cap, file, o) {
  await waitTurn()
  const page = await ctx.newPage()
  let badCss = 0
  let badImg = 0
  const onFail = (type, url) => {
    if (BLOCK.test(url)) {
      return
    }
    if (type === "stylesheet" && !SKIP_CSS.test(url)) {
      badCss++
    }
    if (type === "image") {
      badImg++
    }
  }
  page.on("response", r => {
    if (r.status() >= 400) {
      onFail(r.request().resourceType(), r.url())
    }
  })
  page.on("requestfailed", r => onFail(r.resourceType(), r.url()))
  try {
    const res = await page.goto(`https://web.archive.org/web/${cap.ts}if_/${cap.original}`, { waitUntil: "domcontentloaded", timeout: 45000 })
    const st = res ? res.status() : 0
    if (st === 429 || st >= 500) {
      return { status: "busy" }
    }
    if (st >= 400) {
      return { status: "missing" }
    }
    await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {})
    const text = await page.evaluate(() => (document.body ? document.body.innerText.slice(0, 3000) : "")).catch(() => "")
    if (BUSY.test(text)) {
      return { status: "busy" }
    }
    if (MISSING.test(text)) {
      return { status: "missing" }
    }
    const loaded = await page.waitForFunction(() => [...document.querySelectorAll('link[rel~="stylesheet"]')]
      .filter(l => !/print/.test(l.media || ""))
      .every(l => l.sheet), null, { timeout: 20000, polling: 250 }).then(() => true, () => false)
    if (badCss) {
      return { status: "unstyled" }
    }
    if (!loaded) {
      return { status: "slow" }
    }
    await page.addStyleTag({ content: HIDE }).catch(() => {})
    await page.evaluate(async max => {
      document.querySelectorAll("img[loading=lazy]").forEach(i => { i.loading = "eager" })
      const end = Math.min(document.documentElement.scrollHeight, max)
      for (let y = 0; y < end; y += 900) {
        window.scrollTo(0, y)
        await new Promise(r => setTimeout(r, 60))
      }
      window.scrollTo(0, 0)
      for (const el of document.querySelectorAll("body *")) {
        const cs = getComputedStyle(el)
        if (cs.opacity === "0" && cs.position !== "fixed" && el.getBoundingClientRect().height > 20) {
          el.style.setProperty("opacity", "1", "important")
        }
      }
    }, o.maxHeight).catch(() => {})
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {})
    const info = await page.evaluate(max => {
      const imgs = [...document.images].filter(i => {
        const r = i.getBoundingClientRect()
        return r.width > 24 && r.height > 24 && r.top < max
      })
      const broken = imgs.filter(i => i.complete && i.naturalWidth === 0).length
      const words = (document.body ? document.body.innerText : "").trim().split(/\s+/).filter(Boolean).length
      const h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)
      return { broken, imgs: imgs.length, words, h }
    }, o.maxHeight)
    if (info.words < 3 && info.imgs === 0) {
      return { status: "blank" }
    }
    const h = Math.min(Math.max(info.h, 900), o.maxHeight)
    await page.screenshot({ path: file, fullPage: true, clip: { x: 0, y: 0, width: o.width, height: h }, animations: "disabled" })
    return { status: "ok", broken: info.broken + Math.min(badImg, 20) * 0.5 }
  } catch (e) {
    return { status: "error", error: e.message.split("\n")[0] }
  } finally {
    await page.close().catch(() => {})
  }
}

export async function shootPeriod(pool, period, dir, o, log) {
  let best = null
  for (const cap of period.candidates) {
    const file = `${dir}/${cap.ts}.png`
    let r = { status: "busy" }
    for (let i = 0; i < o.tries && ["busy", "slow", "error"].includes(r.status); i++) {
      if (r.status === "busy" && i > 0) {
        backoff(20000 * i)
      }
      r = await pool.use(ctx => attempt(ctx, cap, file, o))
    }
    log(period.key, cap.ts, r.status === "ok" ? (r.broken ? `ok, ${r.broken} broken images` : "ok") : r.status)
    if (r.status !== "ok") {
      continue
    }
    if (!best || r.broken < best.broken) {
      if (best) {
        fs.rmSync(best.file, { force: true })
      }
      best = { ts: cap.ts, original: cap.original, broken: r.broken, file }
    } else {
      fs.rmSync(file, { force: true })
    }
    if (best.broken < 1) {
      break
    }
  }
  return best
}
