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
```

| Option | Default | |
| --- | --- | --- |
| `--from <yyyy[mm]>` | first capture | Start date |
| `--to <yyyy[mm]>` | latest capture | End date |
| `--every <period>` | `month` | `month`, `quarter`, `year` or `week` |
| `--scale <n>` | `1` | `2` for retina images |
| `--single` | off | Output one self-contained HTML file |
| `--thorough` | off | Check every period, slower |
| `--threshold <n>` | `8` | Raise to merge similar designs |
| `--per <n>` | `4` | Captures to try when one is broken |
| `--width <px>` | `1440` | Browser width |
| `--max-height <px>` | `6000` | Cut long pages at this height |
| `--image-width <px>` | `2880` | Max image width |
| `--quality <n>` | `85` | Image quality, 1–100 |
| `--concurrency <n>` | `4` | Pages loaded in parallel |
| `--out <dir>` | `./<site>` | Output folder |
| `--cache <dir>` | `./.wayback-cache` | Screenshot cache |
| `--fresh` | off | Ignore the cache |
| `--no-open` | off | Don't open the page when done |

The output folder is a static site you can zip or upload anywhere. Re-runs reuse cached screenshots.

## License

MIT
