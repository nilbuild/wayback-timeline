export const sleep = ms => new Promise(r => setTimeout(r, ms))

async function getJson(url, ua, tries = 6) {
  let last
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": ua }, signal: AbortSignal.timeout(120000) })
      if (res.status === 429 || res.status >= 500) {
        last = new Error(`CDX ${res.status}`)
        await sleep(15000 * (i + 1))
        continue
      }
      if (!res.ok) {
        throw Object.assign(new Error(`the Wayback Machine lookup failed with HTTP ${res.status}`), { fatal: true, exitCode: 3 })
      }
      const text = await res.text()
      return text.trim() ? JSON.parse(text) : []
    } catch (e) {
      if (e.fatal) {
        throw e
      }
      last = e
      await sleep(10000 * (i + 1))
    }
  }
  throw Object.assign(new Error(`could not reach the Wayback Machine: ${last && last.message}`), { exitCode: 3 })
}

export async function captures(site, from, to, ua) {
  const q = new URLSearchParams({ url: site, output: "json", fl: "timestamp,original,digest", collapse: "timestamp:8" })
  q.append("filter", "statuscode:200")
  q.append("filter", "mimetype:text/html")
  if (from) {
    q.set("from", from)
  }
  if (to) {
    q.set("to", to)
  }
  const rows = await getJson(`https://web.archive.org/cdx/search/cdx?${q}`, ua)
  return rows.slice(1).map(([ts, original, digest]) => ({ ts, original, digest }))
}

export async function nearest(site, ts, per, ua) {
  const q = new URLSearchParams({ url: site, output: "json", fl: "timestamp,original,digest", closest: ts, sort: "closest", limit: String(per * 6) })
  q.append("filter", "statuscode:200")
  q.append("filter", "mimetype:text/html")
  const rows = await getJson(`https://web.archive.org/cdx/search/cdx?${q}`, ua)
  const seen = new Set()
  return rows.slice(1).map(([t, original, digest]) => ({ ts: t, original, digest })).filter(c => {
    if (seen.has(c.digest)) {
      return false
    }
    seen.add(c.digest)
    return true
  }).slice(0, per)
}

function periodKey(ts, every) {
  if (every === "year") {
    return ts.slice(0, 4)
  }
  if (every === "quarter") {
    return `${ts.slice(0, 4)}-Q${Math.ceil(+ts.slice(4, 6) / 3)}`
  }
  if (every === "week") {
    const d = new Date(Date.UTC(+ts.slice(0, 4), +ts.slice(4, 6) - 1, +ts.slice(6, 8)))
    return `${ts.slice(0, 4)}-W${String(Math.floor((d - Date.UTC(+ts.slice(0, 4), 0, 1)) / 6048e5)).padStart(2, "0")}`
  }
  return `${ts.slice(0, 4)}-${ts.slice(4, 6)}`
}

export function periods(caps, every, per) {
  const groups = new Map()
  for (const c of caps) {
    const k = periodKey(c.ts, every)
    if (!groups.has(k)) {
      groups.set(k, [])
    }
    groups.get(k).push(c)
  }
  return [...groups].map(([key, list]) => {
    const seen = new Set()
    const uniq = list.filter(c => {
      if (seen.has(c.digest)) {
        return false
      }
      seen.add(c.digest)
      return true
    })
    const n = Math.min(per, uniq.length)
    const picks = Array.from({ length: n }, (_, i) => uniq[Math.floor(i * uniq.length / n)])
    return { key, count: list.length, candidates: picks }
  })
}
