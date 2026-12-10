# wayback-timeline

Screenshot every distinct homepage design of a website from the Wayback Machine into one browsable page.

```sh
npx wayback-timeline stripe.com
```

## Install

Requires Node.js 18.17+ and Chrome. Without Chrome, run `npx playwright install chromium` once.

```sh
npm install -g wayback-timeline
```

## Usage

```sh
wayback-timeline <site> [options]
```

```sh
wayback-timeline stripe.com --from 2015 --scale 2
wayback-timeline github.com --every quarter --single
wayback-timeline stripe.com --at 2015-06
wayback-timeline stripe.com --dry-run
```

| Option | Default | |
| --- | --- | --- |
| `--from <date>` | first capture | Start date: `2015`, `2015-06` or `2015-06-01` |
| `--to <date>` | latest capture | End date |
| `--every <period>` | `month` | `month`, `quarter`, `year` or `week` |
| `--at <date>` | | Screenshot only the capture closest to this date |
| `--dry-run` | off | List periods and captures, no screenshots |
| `--out <dir>` | `./<site>` | Output folder |
| `--no-html` | off | Images and `manifest.json` only |
| `--image-format <f>` | `webp` | `webp`, `png` or `jpg` |
| `--json` | off | Print the result as JSON on stdout |
| `-q, --quiet` | off | No progress output |
| `--scale <n>` | `1` | `2` for retina images |
| `--single` | off | Output one self-contained HTML file |
| `--thorough` | off | Check every period, slower |
| `--threshold <n>` | `8` | Raise to merge similar designs |
| `--per <n>` | `4` | Captures to try when one is broken |
| `--width <px>` | `1440` | Browser width |
| `--max-height <px>` | `6000` | Cut long pages at this height; `900` for above the fold |
| `--image-width <px>` | `2880` | Max image width |
| `--quality <n>` | `85` | WebP and JPEG quality, 1–100 |
| `--concurrency <n>` | `4` | Pages loaded in parallel |
| `--cache <dir>` | `./.wayback-cache` | Screenshot cache |
| `--fresh` | off | Ignore the cache |
| `--no-open` | off | Don't open the page when done |

The output folder is a static site you can zip or upload anywhere. Re-runs reuse cached screenshots.

## Use with agents

```sh
wayback-timeline stripe.com --json --no-html --image-format png -q
```

Prints the result as JSON on stdout and writes the same to `manifest.json`. Image paths are relative to `dir`:

```json
{
  "ok": true,
  "site": "stripe.com",
  "dir": "/path/to/stripe.com",
  "count": 8,
  "designs": [
    {
      "date": "2014-01",
      "firstSeen": "2014-01-02",
      "lastSeen": "2014-02-02",
      "nextDesign": "2014-03",
      "months": 2,
      "latest": false,
      "capture": "20140102172028",
      "waybackUrl": "https://web.archive.org/web/20140102172028/https://stripe.com/",
      "image": "img/2014-01.png",
      "thumb": "thumb/2014-01.png",
      "width": 1440,
      "height": 3120
    }
  ]
}
```

On failure it prints `{"ok": false, "error": "...", "code": n}` and exits with that code:

| Code | Meaning |
| --- | --- |
| 1 | Bad usage |
| 2 | No captures in range |
| 3 | Wayback Machine unreachable |
| 4 | No usable screenshots |
| 5 | No browser found |

Run `--dry-run --json` first to see what a range covers. `--at <date> --json` returns a single image for questions like "what did this look like in 2015".

## License

MIT &copy; [Kamran Ahmed](https://twitter.com/nilbuild)
