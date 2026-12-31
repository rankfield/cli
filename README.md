# Rankfield

Read a web page as Markdown, investigate a site's backlinks, or run an SEO audit from a terminal or an agent. Requires Node.js 20 or newer. Basic reads work without a key.

```sh
npx rankfield scrape https://example.org > page.md
npm install -g rankfield
rankfield strength github.com --json
rankfield map example.org --limit 50 > urls.txt
rankfield endpoints backlinks
rankfield scrape --help
```

For a local checkout, run `npm ci && npm run build` and use `node dist/cli.js` in place of `rankfield`. The package exposes one binary so npx can select it unambiguously.

## Authentication and cost

The credit-based service offers 25 free credits per IP each day. Gateways on the older plan report 20 keyless calls per hour and 5 per minute. The gateway's response takes precedence. Jobs, advanced filters and subsequent pages may require a key. `rankfield endpoints` shows local credit estimates, including row-based rates. Check current terms at [Rankfield](https://rankfield.dev/pricing).

```sh
rankfield auth login
pbpaste | rankfield auth login --key-stdin --profile work
rankfield auth status --profile work
rankfield auth status --check
rankfield credits
rankfield auth logout --profile work
```

Login opens the [dashboard](https://dashboard.rankfield.dev) when possible and verifies the key with a Site Strength read. Status with `--check` and `credits` use the same read and can cost one credit. The latter reports the remaining allowance after the request. For local validation only, use `auth set --key-stdin`.

Priority is `--api-key`, RANKFIELD_API_KEY, saved profile, then keyless. Use a secret manager in CI. Avoid putting credentials in shell history. Only `auth token` deliberately prints a full key. Choose a profile with `--profile` or RANKFIELD_PROFILE (default `default`). Keys are plaintext in `~/.config/rankfield/credentials.json` with Unix permissions 0600 inside a 0700 directory. XDG_CONFIG_HOME and Windows APPDATA override the configuration root.

```sh
rankfield config list
rankfield config set maxRetries 1
rankfield config get maxRetries
rankfield config reset
```

Settings are shared across profiles. Reset removes preferences and preserves keys. Other settings are baseUrl, defaultFormat, timeout (0 in the default listing means automatic), quiet and noColor. The origin defaults to https://api.rankfield.dev. A trusted `--base-url` overrides RANKFIELD_BASE_URL and the saved setting. The selected origin receives the active key. HTTP is restricted to localhost and 127.0.0.1. Redirects and cross-origin polling are refused.

## Commands

Run `rankfield <command> --help` for options. Use `rankfield endpoints [filter] --json` to discover methods, paths and costs offline.

| Group | Commands |
| --- | --- |
| Web | scrape, map, links, bot-view, check (live-check), brand, brand search, tech |
| Site audit | audit start, list, status, summary, issues, issue, pages, links, redirects, duplicates, orphans, templates, sitemaps, structure, log, history, diff, export, cancel |
| Graph | strength, domains referring, referrers, outbound, profile, networks, export status/download/cancel/resume |
| Backlinks | backlinks summary, list, domains, linked, anchors, pages, broken, history, ips, concentration, gap, bulk, metrics |
| Internal links | internal-links list, pages, anchors |
| Technology and crawlers | sites-using, sites-using tools, ai-crawlers, ai-crawlers sites |
| Keywords | suggest bing, ddg, yahoo |
| News | news search, outlets, journalists, journalist, mentions, match |
| Newsletters | newsletters search, profile, mentions, sponsors, trending, trends, match, contacts |
| Podcasts | podcasts search, episodes, show, lookup, people, person, mentions, trending, match, contacts |
| Utilities | api, endpoints, auth, config, credits, skill |

### Pages and batches

```sh
rankfield scrape https://example.org --screenshot viewport --screenshot-out page.webp -o page.md
rankfield links https://example.org --type external --json
rankfield scrape batch urls.txt --idempotency-key report-01 --wait --out-dir pages --jsonl -o results.jsonl
rankfield map job status "$JOB_ID"
rankfield links job results "$JOB_ID" --csv -o links.csv
rankfield suggest batch bing "seo tools" "site audit" --delivery priority --wait
rankfield suggest job results ddg "$JOB_ID" --all
```

Batch inputs are separate arguments, one newline-delimited file, an explicit @file, or stdin (`-`). Map accepts up to 1,000 inputs, links 600, others 10,000. Reuse an explicit idempotency key and identical body to recover an interrupted submission. Otherwise a UUID is generated. A batch returns a receipt unless you use `--wait`. Waiting retrieves the completed batch's result pages. Limit those with `--max-pages`. Scrape `--out-dir` implies waiting and saves Markdown by item index, with JSON for errors or missing content.

Use `<group> job status|results|cancel <id>`. Suggest jobs take the engine before the ID or `--engine` (default bing). Link extraction does not support cancellation. Single-page links follows a 202 automatically unless you pass `--no-wait`. Interrupting the CLI stops local polling only.

### Audits, lists and exports

```sh
rankfield audit start example.org --max-pages 50 --wait --json
rankfield audit pages "$AUDIT_ID" --filters
rankfield audit pages "$AUDIT_ID" --filter status=404 --json
rankfield audit export "$AUDIT_ID" --all --jsonl -o pages.jsonl
rankfield backlinks list stripe.com --limit 20 --param dofollow=true --csv
rankfield domains referrers stripe.com --min-strength 50 --csv --wait -o domains.csv
rankfield news search "electric cars" --param lang=en --json
rankfield api /v1/backlinks/anchors -q target=stripe.com --paginate --max-pages 2
rankfield api POST /v1/podcasts/match -d @release.json
```

`audit <domain>` starts and waits. By default the server can crawl the whole site. Set a page budget explicitly. Audit filters accept key=value or a bare HTTP status. Lists accept repeatable `--param key=value`. Use `--all` (or `api --paginate`) to follow cursors. The cap is 10 pages. Resume with the reported `--cursor`. Setting `--max-pages 0` removes the cap and can spend substantial credits. Domain file exports can cover the entire list independently of pagination. Use `--limit` for smaller files.

### Output and failure handling

Pipes and files default to JSON, except page Markdown and map URLs. Interactive terminals show tables or cards. Select `--format auto|json|md|csv|jsonl|table|text`. Use `--json` to preserve raw JSON (including screenshot data), with credential redaction. Multiple pages produce an array of complete responses. CSV and JSONL select result rows. Prefer JSONL for large paginated outputs. Local CSV conversion buffers rows to determine columns. Native CSV/JSONL downloads stream. File writes use a temporary sibling and rename. In `api`, `-q` means query and `--quiet` suppresses notices.

Diagnostics, job progress, response headers (`api -i`), retries and credit warnings go to stderr. Use `--verbose` for billing and request IDs, `--quiet` for errors only. `--no-color` or NO_COLOR disables styling. Web `--timeout` sets the server budget (1–60 seconds) with 15 seconds of client margin. Elsewhere it sets the request timeout and, for jobs, the polling budget (default 1 hour). GET and idempotency-keyed POST requests retry transient failures twice. Busy responses require Retry-After of at most 30 seconds. Use `--no-retry` or `--max-retries`.

| Exit | Meaning |
| --- | --- |
| 0 | Success. An origin 404 or 410 is data unless scrape uses --fail-on-http-error. |
| 1 | Network, file, unexpected or server failure |
| 2 | Usage, invalid input or missing API record |
| 3 | Authentication required or invalid |
| 4 | Insufficient credits or exhausted keyless allowance |
| 5 | Rate limit, capacity or timeout |
| 6 | Target blocked, refused or failed |

Treat inGraph=false as unknown coverage and broken=null as inconclusive. Check incompleteReason before interpreting partial results. A blocked response may include useful data on stdout and still exit 6.

## Agents and verification

```sh
npx skills add rankfield/cli
rankfield skill print
rankfield skill install --target all --project --dry-run
rankfield skill install --target codex --global
npm test
RANKFIELD_LIVE_TEST=1 node --test .tests/test/live-smoke.test.js
npm pack --dry-run
```

Install defaults to the project's .agents/skills/rankfield directory. Other targets are claude, codex and cursor. The installer refuses to replace customized skills. The local suite uses isolated temporary profiles and loopback servers. The opt-in suite uses five keyless reads. Run it with a fresh minute of allowance.

**Deployment notes.** The CLI includes forward-compatible commands for tech jobs, news journalist lookup and matching, newsletter mentions and matching, and podcast matching. Availability depends on server rollout. Suggest job paths append /jobs to the engine's single-query route. For API additions, use `rankfield api` with repeatable query parameters and headers. See the [API docs](https://rankfield.dev/docs).

MIT licensed.
