# wayback-timeline

See how any website's homepage changed over time. `wayback-timeline` goes through a site's history in the [Wayback Machine](https://web.archive.org), screenshots every distinct design and builds a single page you can browse and share.

```sh
npx wayback-timeline stripe.com
```

When it finishes, the page opens in your browser.

The page shows every design as a grid or a list, with a year filter and a full-size viewer you can step through with the arrow keys. Each design shows when it went live, how long it lasted and a link to the capture on the Wayback Machine.

## Install

Requires Node.js 18.17 or later and a Chromium browser.

```sh
npm install -g wayback-timeline
```

Or run it without installing with `npx wayback-timeline`.

It uses Google Chrome if you have it. Otherwise install Playwright's Chromium once:

```sh
npx playwright install chromium
```

## Usage

```sh
wayback-timeline <site> [options]
```

```sh
wayback-timeline basecamp.com
wayback-timeline stripe.com --from 2015 --scale 2
wayback-timeline github.com --every quarter --single
wayback-timeline example.com/blog --from 2010 --to 2020
```

| Option | Default | What it does |
| --- | --- | --- |
| `--from <yyyy[mm]>` | first capture | Start of the range |
| `--to <yyyy[mm]>` | latest capture | End of the range |
| `--every <period>` | `month` | `month`, `quarter`, `year` or `week` |
| `--scale <n>` | `1` | Device pixel ratio; `2` gives retina-sharp images |
| `--single` | off | Inline every image so the result is one HTML file |
| `--thorough` | off | Screenshot every period instead of skipping unchanged stretches |
| `--threshold <n>` | `8` | How different a screenshot must be to count as a new design; raise it to merge more |
| `--per <n>` | `4` | Captures to try in a period when one is broken |
| `--width <px>` | `1440` | Browser viewport width |
| `--max-height <px>` | `6000` | Cut long pages at this height |
| `--image-width <px>` | `2880` | Maximum width of output images |
| `--quality <n>` | `85` | WebP quality, 1 to 100 |
| `--concurrency <n>` | `4` | Pages loaded in parallel |
| `--out <dir>` | `./<site>` | Output folder |
| `--cache <dir>` | `./.wayback-cache` | Screenshot cache |
| `--fresh` | off | Ignore cached screenshots for this site and settings |
| `--no-open` | off | Don't open the page in your browser when done |

## How it works

1. **Find captures.** It asks the Wayback Machine for every archived copy of the page and groups them by month (or the period you chose).
2. **Skip what didn't change.** It screenshots one month per year. When two of those look the same, it assumes nothing changed in between. When they differ, it halves the stretch until it finds the month the design changed. `--thorough` turns this off.
3. **Pick a clean capture.** The archive often lacks a page's stylesheets or images. For each month it tries up to four captures and keeps the best: captures with missing CSS, error pages and blank pages are rejected, and the one with the fewest broken images wins.
4. **Merge duplicates.** Consecutive months that look the same become one design, shown with the cleanest screenshot of the run.
5. **Build the page.** Screenshots are saved as WebP with thumbnails, next to an `index.html`.

To keep it fast, analytics, ads, chat widgets and video embeds are blocked, browsers are reused between pages, and it only slows down when the archive asks it to.

Screenshots are cached, so an interrupted run picks up where it stopped, and re-running with the same settings rebuilds the page in seconds.

## Sharing the result

The output folder is a static site. Zip it, or upload it to any static host such as Netlify Drop, GitHub Pages, Cloudflare Pages or S3.

`--single` puts everything in one HTML file you can send on its own. With many designs at `--scale 2` that file can pass 50 MB.

## How long it takes

The Wayback Machine serves archived pages slowly, about 15 to 30 seconds per screenshot. A site with a few years of history usually takes 5 to 15 minutes, and one with 20 or more years 20 to 40 minutes. Sites that redesign often take longer.

## Limits

- Skipping can miss a design that appeared and was reverted between two identical-looking months. Use `--thorough` if that matters.
- Rotating carousels can make one design look like several. Raise `--threshold` to merge them.
- Pages built entirely in JavaScript sometimes replay poorly in the archive.
- Cookie banners are hidden only for common consent tools.

## Be kind to the Internet Archive

The Internet Archive is a non-profit running on donations. Keep `--concurrency` low, and consider [donating](https://archive.org/donate) if you find this useful.

## License

MIT
