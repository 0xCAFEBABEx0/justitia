# AGENTS.md — justitia

Instructions for AI coding agents in this repository. `CLAUDE.md` imports this file. It only holds what the code does
not show you; the design is in [README.md](README.md) (data format, pages, publishing, architecture) and
[infra/README.md](infra/README.md) (who manages what, running Terraform). When the docs and the existing code disagree,
follow how the code is written, and list every discrepancy you found in your final reply.

## What this project is

justitia builds **Anisotropics** (`https://anisotro.pics`), a site for browsing Japanese laws and their amendment
history, built from [houritsu](https://github.com/Kohei-Wada/houritsu) (one commit = one amending law coming into force).
The extractor (`scripts/extract/`) turns houritsu's git history into JSON on R2 (`data.anisotro.pics`), Astro builds
static pages served as Workers static assets with no Worker script, Pagefind provides search, and the Publish workflow
rebuilds daily. Everything runs on Cloudflare's free tier.

## Commands (repository root, npm, Node.js >= 22.23.4)

Node 22.18 runs TypeScript directly; the data compression step refuses releases without the Brotli CVE-2026-111497 fix.

```bash
npm install
npm test                 # node:test over scripts/**/*.test.ts and src/**/*.test.ts (the only check CI runs)
npm run typecheck        # tsc -p . (run it too; CI does not)
npm run fetch-houritsu   # clone/fetch houritsu into ./houritsu
npm run extract          # houritsu -> ./data; `-- --only <law ID>,...` for a partial run
npm run build            # ./data + ./houritsu -> dist/; JUSTITIA_ONLY_LAWS=<ID>,... limits law pages
npm run preview          # serve dist/ + data/ at http://localhost:4321/
node scripts/changelog.ts  # check CHANGELOG.md (npm test runs it too)
```

`npm run upload-data`, `npm run deploy` and `npm run deploy:preview` publish; they belong to the Publish and Preview
workflows, not to an agent. `terraform init -backend=false && terraform validate` in `infra/terraform/envs/prod/` is
safe anywhere; `plan` and `apply` need the owner's machine.

**Avoid full local builds.** A full extract + build + search index takes over half an hour (extract alone ~15 min and
~1.5 GB heap) and leaves gigabytes behind. A quick check takes about 15 seconds:

1. blobless clone of houritsu (`git clone --filter=blob:none ...`, sparse if only a few laws are needed);
2. `npm run extract -- --only <law ID>,...`;
3. `npx astro build --outDir <scratch>/dist` with `JUSTITIA_ONLY_LAWS` set;
4. from `<scratch>`, run `JUSTITIA_DATA=<repo>/data node <repo>/scripts/preview.ts` and look at the pages with Playwright.

For pages that need the full data (amendment, versions, graph, search), load the live page and swap in the changed CSS
or bundled script with Playwright `context.route` / `page.route` (rewrite `</head>` before parsing; an init script at
DOMContentLoaded is too late for the first layout). Delete `houritsu/`, `data/`, `dist/` and scratch builds afterwards.

## Rules

1. **No secrets in the repository.** The repository is public and holds infrastructure code. Before every commit and
   PR, check that no token, key, account credential, Terraform state or plan output, or log containing them is in the
   diff, the commit message or the PR text. Credentials live in 1Password and GitHub Actions secrets only;
   `infra/terraform/envs/prod/1password.env` holds `op://` references, never values. `.gitignore` already excludes
   `*.tfstate*`, `*.tfvars*`, `*.tfplan` and `.terraform/`; do not weaken it.
2. **English in the repository, Japanese with the owner.** Code comments, docs, commit messages, issues, PR titles and
   bodies, and review replies are in English. The site UI and all law content are in Japanese on purpose; do not
   translate them. When you talk to the owner (chat), use Japanese.
3. **Read the official docs before fixing.** Before changing anything that touches an external tool or service
   (Cloudflare, Wrangler, R2, rclone, Pagefind, Astro, daisyUI, Terraform provider, GitHub Actions), read its current
   documentation and check the whole pipeline the change touches. Do not fix CI or publish failures one run at a time
   by trial and error: a publish run with new data takes close to an hour.
4. **Stay on Cloudflare's free tier.** No paid services. Keep `dist/` well under Workers static assets' **20,000 files**
   (about 10,000 now) and **25 MiB per file**. No Worker script in the request path (Worker requests count even on
   cache hits). Keep R2 Class B reads cached: data URLs carry `?v=<data version>`; anything new the browser fetches
   from R2 must be cacheable. R2 storage (10 GB) and Class A writes (1 million a month) bound what the daily upload may
   rewrite.
5. **Incremental publishing.** The Publish workflow rebuilds and uploads only what changed (data cache key,
   `_publish/*.txt` markers, Pagefind input hash, Wrangler's changed-file upload). Keep it that way: a change to the
   site alone must not re-extract or re-upload the data. If you add a package that the extractor imports, update the
   cache key list (`scripts/extract/cache-key.test.ts` checks it).
6. **Branding.** The public name is **Anisotropics** (`SITE_NAME` in `src/lib/site-name.ts`). "justitia" is the internal
   project name and must not appear anywhere on the site (titles, logo, OGP, about page, link text). Internal
   identifiers (`JUSTITIA_*` env vars, the localStorage key, the package and Worker names) may keep it.
7. **Disclaimer stays visible.** Law text and diffs are generated by a program and may be wrong. Keep the three
   disclaimer placements: the short note under the heading of the law, amendment and versions pages
   (`DISCLAIMER_NOTE_HTML` in `src/lib/disclaimer.ts`, outside `data-law-text`), the footer of every page, and the full
   text at `/about/#disclaimer`. Keep the data attribution and license links (houritsu CC BY 4.0, e-Gov PDL1.0, the
   AGPL source link) in the footer and on the about page.
8. **Tailwind CSS + daisyUI.** Use daisyUI 5 components first, Tailwind utilities next, and `src/styles/global.css` only
   for what neither covers. daisyUI 4 class names (`input-bordered` and the like) do nothing in v5. One font for the
   whole site, law text included: Noto Sans JP 400/700 from `@fontsource/noto-sans-jp`, served from the site itself.
   Colors come from the adjusted daisyUI `light`/`dark` themes; both themes must work.
9. **Accessibility.** Keep PageSpeed Insights accessibility at 100:
   - muted text is `text-base-content/65`, never `/60` (fails contrast on white); daisyUI's 50% defaults (stat titles,
     inactive tabs) need an explicit `/65`;
   - never put `aria-label` on a `<label>`;
   - links in running text are underlined; small targets get 24 px or enough spacing;
   - heading levels never skip (`AmendmentList` has a `headingLevel` prop);
   - decorative SVGs get `aria-hidden="true"`.

   [ACCESSIBILITY.md](ACCESSIBILITY.md) is the public accessibility statement (goals, known limitations, how to report
   a barrier). When a change fixes or adds a known limitation, update it in the same PR.
10. **Data contracts.** Keys and URLs never depend on houritsu commit SHAs (its history may be rewritten); amendment
    keys are `<amending law ID>_<YYYYMMDD | undetermined>`. Dates come from the `Enforced` trailer, not the commit date.
    The extractor runs over ~23,000 commits: watch memory, repeated git calls and quadratic work. Do not rename public
    URLs, JSON fields or R2 keys for style alone.
11. **Escape law text.** Text from houritsu or the data reaches the DOM only through `escapeHtml` / `sanitize`
    (`src/lib/render.ts`). The search indexer scrapes the law pages by `data-law-text`, `data-page-title` and
    `data-law-num`; keep those attributes.
12. **Terraform owns existence, Wrangler and the workflow own deploys.** Worker settings that Wrangler sends (including
    `observability`) stay in `wrangler.jsonc`; zone rules, the bucket and the custom domain stay in Terraform.
    `wrangler.jsonc` has no `routes` on purpose. Terraform runs only on the owner's machine under
    `op run --env-file=1password.env` (see `infra/README.md`); `terraform apply` is the owner's step, from an up-to-date
    `main`, never from a feature branch and never without the owner's approval.
13. **TypeScript runs without a build step.** Node's type stripping only accepts erasable syntax (`erasableSyntaxOnly`):
    no enums, namespaces or parameter properties. Tests use `node:test` and `node:assert`; do not add a test framework.
14. **Code shipped to the browser must be AGPL-3.0-compatible.** The repository is `AGPL-3.0-only`.
15. **Ask the owner before naming things.** Before a PR introduces a new name or naming convention (a Worker, bucket,
    route, R2 key prefix, environment variable, workflow, file family and the like), propose the name to the owner and
    wait for an answer. Renaming a Cloudflare resource later means a new resource, a Terraform apply and deleting the
    old one. The owner prefers short names tied to the project (`justitia-amendments-1`), not descriptive ones.
16. **Worker Previews only on their own hostname.** A push to `preview` deploys a Preview of the Worker `justitia` at
    `https://preview.www.anisotro.pics/` behind Cloudflare Access (`infra/README.md`, "Previews"). Never turn
    `previews_enabled` on for the apex or any hostname with others below it: Cloudflare then adds a wildcard
    `*.<hostname>` that takes over every sibling, `data.anisotro.pics` included. The provider replaces a Workers Custom
    Domain when `enabled` or `previews_enabled` changes, so switch a live domain with the API `PUT` first and keep
    `prevent_destroy` on every Workers Custom Domain; never apply a plan with a destroy. Access uses public hostname
    destinations only, never `all_preview_workers` or `preview_worker`. The allowed emails come from 1Password, never
    the repository. The Preview workflow must never deploy to production or hold R2 credentials, and the `previews`
    block in `wrangler.jsonc` must never get a binding that writes production data.

## Gotchas

- Cloudflare Bot Fight Mode challenges GitHub runners on non-static extensions such as `.json`; any CI request to
  `data.anisotro.pics` must use a static extension (the check object is `_publish/check-br.txt`).
- To check caching, use GET (`curl -s -D - -o /dev/null <url>`); HEAD reports `cf-cache-status: DYNAMIC` even for
  cached files. Right after a deploy Cloudflare may still serve the old HTML; check the CSS hash before trusting a
  measurement. `wrangler tail` cannot follow a Preview; use the dashboard's Observability tab.
- Astro's `compressHTML` turns a newline between Japanese text lines into a stray space and drops one between text and
  an element. Keep a Japanese sentence on one source line and write explicit spaces before Latin links.
- The page background is daisyUI `base-200` and boxes are `base-100`, so daisyUI defaults that use `base-200` (card
  border, btn, tabs-box) need overrides in `global.css`.
- Lists without date headings have no top margin, so the section heading above needs `mb-3`. `AmendmentList` /
  `NewLawList` with `groupByDate={false}` render one `<ul>`.
- Law pages can be huge (租税特別措置法 ~11.7 MB of HTML, ~1,600 blocks in 民法); `.law-text .blk` uses
  `content-visibility: auto`. Measure layout cost before adding per-block markup.
- Lighthouse runs here with `CHROME_PATH=/opt/pw-browsers/chromium` and
  `--chrome-flags="--headless=new --no-sandbox --proxy-server=$HTTPS_PROXY"`.

## Pull requests

- `main` is protected: changes go through a pull request, review threads must be resolved, and the `CodeRabbit` check
  is required. Do not push to `main`. Repository admins (the owner) may bypass the ruleset on pull requests only
  (`.github/rulesets/main.json`).
- CodeRabbit runs on the open-source plan, whose review allowance is small and shared by every PR opened under the
  owner's account (each push to an open PR spends another review). When a PR changes only Markdown documentation,
  a `Release YYYY.M.N` PR included, put `@coderabbitai ignore` on its own line in the PR description when you open
  it, and say in your report that the owner merges it with the bypass. CodeRabbit then spends nothing, but it also
  posts no `CodeRabbit` check at all, so the PR stays blocked until the owner merges it with "Merge without waiting
  for requirements to be met". Write the keyword in the description, not in a comment (as a comment it pauses
  reviews instead). A PR that touches anything else, `infra/` and workflow files included, is reviewed as usual; if
  a skipped PR turns out to need a review, remove the keyword and comment `@coderabbitai full review`.
- Other work may be in progress on other branches at the same time; keep each PR to one topic.
- Update README.md (and `infra/README.md` for infrastructure) in the same PR when behavior, pages, commands or
  publishing change.
- Pushes to `main` that change only Markdown, repository settings, `infra/`, the release workflow and its changelog
  check, or the Preview workflow and its test do not trigger the Publish workflow.

## Versions and releases

Calendar versions `YYYY.M.N` (year and month of the release in Japan time, `N` from 0 within the month), tagged
`vYYYY.M.N`; the full policy is in README.md, "Versioning and releases".

- Do not edit `CHANGELOG.md` in a feature PR. Entries are written by a release PR from the PRs merged since the last
  tag, so write PR titles and descriptions that say what changed for users. When a PR changes a public contract
  (a page URL, a JSON file, field or key under `data.anisotro.pics`, a calendar or feed URL), say so in its
  description; its changelog entry will start with **Breaking:**.
- Cutting a release is the owner's decision. When asked, open a PR titled `Release YYYY.M.N` that changes only
  `CHANGELOG.md` and passes `node scripts/changelog.ts`; before it merges, ask the owner to hold other merges, check
  for PRs merged in the meantime and add their entries. The Release workflow creates the tag and the GitHub Release
  when it merges; never create, move or delete tags or releases by hand.
- `package.json`'s `version` is not the site's version; do not bump it.
