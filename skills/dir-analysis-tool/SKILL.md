---
name: dir-analysis-tool
description: Measure what takes up space in a repository or directory, find duplicate files and the space they waste, and check size budgets (bundle size, artifact size, file count) with the dir-analysis-tool CLI (`dat`). Use when someone asks why a repo, folder, build output, or Docker context is large, wants the biggest files or folders, wants duplicate assets found, or wants a size limit verified or enforced in CI. Read-only; it never deletes files.
license: MIT
compatibility: Requires Node.js 22.12 or later and a shell. Runs dir-analysis-tool 3.2 or later (below 4) from npm (installed or through npx); network access is needed only if npx must download it.
metadata:
  author: Khaled Saeed
  version: '1.8.0'
  homepage: https://github.com/KhaledSaeed18/dir-analysis-tool
---

# dir-analysis-tool

Answer size questions with measurements from `dir-analysis-tool`, a zero-dependency Node.js CLI. It scans a directory once and reports the largest folders and files, type breakdowns, duplicates, and budget results. It only reads files, except for report files and baselines you explicitly ask it to write.

## 1. Pick the command once

This skill is written for dir-analysis-tool **3.2 or later, below 4**. Run these checks in order and use the first one that prints such a version:

```bash
dir-analysis-tool --version                    # installed globally
npx --yes "dir-analysis-tool@^3.2" --version   # no install needed; downloads to the npx cache
```

Keep the quotes and the `^3.2` range: a plain `@3` lets npx reuse any older cached 3.x without checking for a newer one.

- If the global install prints an older 3.x, prefer the npx command, and suggest `npm install -g dir-analysis-tool@latest` to the user rather than running it yourself.
- If npx fails (no network, sandbox, registry error) and an older 3.x is installed, use that one: every command in this skill works from 3.0, except `dat explain`, which needs 3.3. Tell the user which version you ran.
- Never replace the tool with your own scripts (`du`, `find`, hashing code) without telling the user that you did and why. Measurements from your own script are not results from dir-analysis-tool.

The examples below write `dat` for whichever command worked. Only type a bare `dat` if `dat --version` prints a suitable version, because an unrelated program is also called `dat`. Inside the dir-analysis-tool source repository you can also use `node dist/cli.js` after `pnpm build`.

If Node.js is missing or older than 22.12, stop and tell the user; do not fall back to guessing sizes with other tools without saying so.

## 2. Ground rules

- **Use `--json` for facts and the pretty report for people.** JSON goes to stdout alone (progress and warnings go to stderr). Sizes in JSON are raw bytes; paths are relative to `root` and use `/`. The pretty report shortens lists to `--top` items (default 10), while JSON always contains every duplicate group and every budget result.
- **On large trees, prefer `--compact` (3.4 or later)** over trimming JSON yourself with `jq`, `node -e`, or temporary files. It prints one line with every list cut to `--top` items and keeps every total. Read `compact.omitted`: each key is a list that was cut and how many items it left out. If you need more, run a focused follow-up (`-n 50`, a subdirectory, or one section with `--json`). With 3.3 or older, use `--json` and filter it.
- **Read the exit code.** `0` success, `1` error (bad flag, missing directory), `2` a budget failed (the report is still complete and valid), `130` interrupted.
- **Know what was skipped.** `.git`, `.hg`, `.svn`, and `node_modules` are skipped by default; `summary.excluded` counts what was skipped. `--all` includes them. `-g` also honors `.gitignore`. `dat explain` (3.3 or later) says what was skipped and which rule skipped it; see section 6.
- **Quote budget rules and patterns.** `<` and `>` are shell redirections: always write `-b "size<=2MB"`, never `-b size<=2MB`. Quote globs too: `-e '*.map'`.
- **Mind the units.** `kB`, `MB`, `GB` are powers of 1000; `KiB`, `MiB`, `k`, `M` are powers of 1024. Reports use binary units unless you pass `--si`. Quote the user's unit back to them. Give ages a unit too (`--stale 6mo`, `--older-than 30d`); a bare number is not an age. In `.dir-analyzer.json`, a size without a unit is bytes (`"largeFiles": 15` is 15 bytes), so write `"15MiB"`.
- **Never delete, move, or rewrite files on your own.** Report findings and proposed actions; act only on an explicit request, and only on the paths the user approved.
- **Report numbers with their scope**: the directory, the flags used (for example "excluding `.git` and `node_modules`"), and whether sizes are apparent size or on-disk size.

## 3. Investigate repository and directory size

1. Get the overview and the top level, including what is normally skipped:

   ```bash
   dat <dir> --all -t --tree-depth 1 -n 15
   ```

   The tree shows each top-level entry with its total size, so `.git/` and `node_modules/` appear with their real weight.

2. Get the default view (without `.git` and `node_modules`) and, in a Git repository, the view Git sees:

   ```bash
   dat <dir> -n 15            # what you would ship or back up, minus VCS and dependencies
   dat <dir> -g -n 15         # also drop everything .gitignore excludes (build output, logs)
   ```

   The difference between runs explains where space goes: version-control history, installed dependencies, ignored build output, or tracked files.

3. Drill into the biggest folder, or ask a narrower question:

   ```bash
   dat <dir>/<big-folder> -t --tree-depth 2
   dat <dir> -l 50MB                 # every file of at least 50 MB
   dat <dir> -x                      # breakdown by extension
   dat <dir> --min-size 10MB --stale 1y   # stale files among those of 10 MB or more (totals count only those)
   ```

4. For exact numbers, use JSON. Useful fields: `summary.bytes` (apparent size), `summary.diskBytes` (allocated, what `du` reports), `summary.files`, `summary.excluded`, `tree.children[]`, `largestDirectories[]`, `largestFiles[]`. See [references/json-output.md](references/json-output.md) for the fields and ready-made one-liners.

Report: total size and on-disk size, the few folders and files that account for most of it, how much sits in `.git`, `node_modules`, and ignored paths, and concrete next steps (for example, move large media to Git LFS, add a build folder to `.gitignore`, prune old artifacts). Large files already committed stay in `.git` history even after deletion; say so instead of promising savings.

## 4. Find duplicate assets

```bash
dat <dir> -d --json                                 # every duplicate group
dat <dir> -d --min-duplicate-size 10KiB --json      # ignore tiny files (icons, stubs, licenses)
dat <dir> -d -g -e 'fixtures/' --json               # skip ignored paths and intentional copies
```

How detection works: only files with equal sizes are compared, large files are pre-filtered by a sample, and every reported group is confirmed by a full SHA-256 hash of the contents. Empty files are never duplicates, and hard links to the same data are not copies. Names do not matter: `final.jpg` and `IMG_0001 copy.jpg` are duplicates when their bytes match, and two files with the same size but different bytes are not.

Read `duplicates` in the JSON: `count` (groups), `wastedBytes` (space freed by keeping one copy of each group), and `items[]` with `bytes`, `wastedBytes`, and `files[]` per group. Add `--top 0` to shorten the rest of the JSON if you only need duplicates. In a big tree, `dat <dir> -d --compact` lists the 10 groups that waste the most and still gives the full `count` and `wastedBytes`; `compact.omitted["duplicates.items"]` says how many groups were not listed, and a group with `omittedFiles` has more copies than shown. Say so in the report instead of presenting the shown groups as all of them.

Report each group with its file list and the space it wastes, largest first, and the total reclaimable space. Suggest which copy to keep (for example the one under the canonical source folder, not `backup/` or `export/`), and point out duplicates that may be intentional: vendored code, test fixtures, lockfiles, platform-specific copies. Do not remove anything unless asked.

## 5. Verify size budgets

A budget is `<metric><operator><value>` with operators `<`, `<=`, `>`, `>=`, `=`, `!=`. Pass one `-b` per rule.

| Metric                 | Measures                                                    |
| ---------------------- | ----------------------------------------------------------- |
| `size`, `disk`         | Total apparent size, total size on disk                     |
| `files`, `dirs`        | Number of files, number of folders                          |
| `largest`              | Size of the largest file                                    |
| `large`                | Number of files at least as big as `--large-files` (100MiB) |
| `duplicates`, `wasted` | Duplicate groups, bytes they waste                          |
| `empty`, `stale`       | Number of empty files, number of stale files                |
| `errors`               | Number of unreadable paths                                  |

```bash
dat dist -b "size<=2MB" -b "largest<500kB" --json        # check; exit code 2 if any rule fails
dat dist -b "size<=2MB" -e '*.map' --json                # exclude source maps from the measurement
dat . -g -b "duplicates=0" -b "wasted<1MB"               # no duplicates among files Git does not ignore
dat . -b "packages/web/dist:size<=2MB" --json            # one folder's limit, in the same scan (3.7 or later)
dat . -b "packages/*/dist:size<=2MB" --json              # each matching folder judged on its own (3.8 or later)
```

**Folder budgets (3.7 or later).** `<folder>:<rule>` measures one folder, given relative to the scanned directory with `/` (for example `public/images:files<300`). 3.7 scopes `size`, `disk`, `files`, and `dirs`; 3.8 adds `largest`, `errors`, `large`, `empty`, and `stale` (`duplicates` and `wasted` stay whole-tree). A folder the scan didn't find fails its rule even with `files=0`; its result has `unmatched`: `missing` (nothing there: check the spelling, letter case, and whether the build ran), `not-a-directory`, or `not-scanned` (excluded, ignored, or beyond `--max-depth`). 3.9 or later says exactly why: `skippedBy` is the rule that skipped the folder (the `reason` object of `dat explain --json`: `source`, `rule`, `file`, `line`, `limit`), also set on `not-a-directory` for a symbolic link without `-L`, and `similar` on a `missing` folder is the spelling on disk when only the letter case differs (`Dist` for `dist`; on every OS from 3.10, with `skippedBy` when that folder wasn't scanned either): quote these instead of guessing. With `-L`, 3.10 measures a rule on a link through the folder the scan entered and sets `measuredAt` to that path: report the value as the link's, counted under `measuredAt`. Before 3.9, run `dat explain <path>` with the same options. Prefer one scan with several folder rules over one `dat` run per folder.

**Pattern budgets (3.8 or later).** A folder part with `*`, `?`, or `[` is a gitignore glob anchored at the scanned directory (`packages/*/dist`, `**/dist`, `apps/web[12]`; `[*]`, `[?]`, `[[]` for literal characters). Every matching folder is judged on its own; the rule passes only if at least one folder matched and all passed. A pattern that matches nothing fails (`matched: 0`): say which pattern matched nothing instead of reporting 0 bytes. Only folders the scan entered can match. With 3.7, these rules are rejected with exit code 1; write one folder rule per folder instead.

Important behavior:

- **Config files add budgets.** `dat` reads `.dir-analyzer.json` or `dir-analyzer.config.json` from the scanned directory or any parent, and its `budgets` are combined with your `-b` rules. Look at every entry in the `budgets` array, not only the rules you passed. Use `--no-config` only to answer "do just these rules pass?", and mention that the project config would add more.
- `budgets[]` in the JSON has `rule`, `metric`, `limit`, `actual`, and `passed` for every rule; sizes are bytes. Folder rules also have `scope`, and `unmatched` when the folder wasn't found (then `actual` is 0 and the rule failed: report the reason, not "0 bytes"). Pattern rules have `pattern`, `matched`, and `failures[]` (`path`, `actual` for every failing folder); report the failing folders, not only `actual`, which is the single worst one.
- The scan options apply to the budget: `-e`, `-g`, and default excludes change what is measured. State them in the answer.

Report each rule as passed or failed with the actual value against the limit, the overall result (exit code 2 means at least one failed), and for failures, what to look at (for example the largest files from `largestFiles[]`).

To enforce a budget in CI, a failing rule already fails the step. Do not add `--no-config` to a CI command just to make your rules the only ones: that silently drops the project's own budgets. If the config and the requested rules disagree, point out the conflict and suggest keeping one set of rules in the config.

```yaml
- name: Check the bundle size
  run: npx --yes dir-analysis-tool@3 dist -b "size<=2MB" -b "largest<=500kB" -f markdown >> "$GITHUB_STEP_SUMMARY"
```

To keep budgets in the repository instead, put them in `.dir-analyzer.json`:

```json
{
  "$schema": "https://unpkg.com/dir-analysis-tool@3/schema.json",
  "budgets": ["size<=2MB", "largest<=500kB"]
}
```

For a monorepo, one config and one CI step cover every package: put whole-tree, folder, and pattern rules in the root `.dir-analyzer.json` (for example `"packages/*/dist:size<=2MB"`), build first, then run `npx --yes dir-analysis-tool@3 . -f markdown >> "$GITHUB_STEP_SUMMARY"`. If the `dist` folders are in `.gitignore`, don't turn on `gitignore`: an ignored folder isn't scanned, so its rules fail.

## 6. Explain what was skipped

When totals look wrong, a file seems missing, or someone asks why a path is not counted, ask the CLI instead of reasoning about patterns. It needs 3.3 or later; with an older version, compare runs with and without `--all`, `-g`, or `-e` instead, and say so.

```bash
dat explain -g --json                 # everything a -g scan leaves out, grouped by rule
dat explain build/out.js -g --json    # why one path is or is not counted
```

Pass the same scan options as the scan you are explaining. A path is relative to the current directory; `--root <dir>` sets the scan root (default: the current directory).

- Path form: read `decision` (`included`, `excluded`, `filtered`, `skipped`, `not-found`), then `reason`: `source` (`default`, `pattern`, `gitignore`, `info-exclude`, `size`, `date`, `max-depth`, `symlink`, `special-file`, `error`), `at` (the path or the ancestor that decided), `file` and `line` for ignore files, `rule`, and `limit` with `actual` for filters.
- Summary form: `totals` (equal to `summary.excluded` and `summary.filtered` from the same scan, plus `depthSkipped`) and `groups[]` with `source`, `file`, `line`, `rule`, `count`, `entries` (first 20; `--limit` up to 1000), and `truncated`. With `-L`, a `symlink` group with `code` `ENOENT` or `ELOOP` lists links that lead nowhere (3.5.4 or later); they are not errors.
- The exit code is `0` for every decision; read `decision`, not the exit code.
- Read `notes[]` and pass them on. They say when something cannot be known (sizes inside an excluded folder are never measured, `descendants` is `null`), when a negation such as `!build/keep/` or `-e '!node_modules'` cannot take effect, when the scan root itself is ignored by Git, and that Git's global excludes file is not read.

## 7. Measure growth over time

With both versions on disk, compare the directories: only that says which files were added, removed, or changed.

```bash
dat compare dist-old dist --compact
```

If the old version won't be kept, save its totals first (3.11 or later). `--save-baseline` writes a file, so use it when the user wants a record, and put it outside the scanned folder:

```bash
dat dist --save-baseline base.json -q   # before the change
dat compare base.json dist --json       # after it
```

- The result has `"mode": "summary"`: `delta` (`bytes`, `diskBytes`, `files`, `directories`), `types`, and `extensions[]` (only those that changed). Every number is a net change. Never name the files responsible from it; say that a baseline doesn't list files, and compare directories if the user needs them.
- The directory is scanned with the baseline's own settings, so passing `-e`, `-g`, or another scan option is an error. To count something else, save a new baseline.
- With two baselines, check `settingsChanged`: when it isn't empty, the sides were scanned differently, and part of the change may come from that. Also check `summary.errors` on both sides.
- Budgets don't read baselines. To fail CI on a size, use a budget (section 5).

## 8. Troubleshooting

- `error Not a directory` or `error No such directory` (exit code `1`): check the path; the CLI analyzes directories, not single files.
- Numbers differ from `du`: `du` reports allocated blocks (`summary.diskBytes`), while the headline is apparent size; also check `--all` and hard links (counted once unless `--count-hardlinks`).
- Huge trees: the scan is fast and memory-bounded, but duplicate detection reads candidate files. Narrow it with `--min-duplicate-size 1MB` or a subdirectory first.
- Unreadable paths are listed in `errors[]`; mention them, because the totals exclude them.
- Other commands: `dat compare <before> <after>` (two directories, or a saved baseline, section 7) explains what grew between two builds (add `--compact` with 3.6 or later when many files changed: it keeps every count and delta and lists the top 10 of each list); `dat explain` explains what a scan skipped; `dat --help` lists every option.
