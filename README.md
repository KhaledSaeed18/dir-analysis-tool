<div align="center">

<a href="https://www.npmjs.com/package/dir-analysis-tool">
  <img src="https://raw.githubusercontent.com/KhaledSaeed18/dir-analysis-tool/main/.github/assets/dir-analysis-tool-banner.png" alt="dir-analysis-tool: fast, memory-bounded directory analysis for your terminal and CI" width="100%" />
</a>

<h1>dir-analysis-tool</h1>

<p><strong>Find out what is taking up space, fast.</strong> Largest folders and files, type and extension breakdowns, duplicate detection, size budgets for CI, directory diffs, and self-contained reports.</p>

<p>
  <a href="https://www.npmjs.com/package/dir-analysis-tool"><img src="https://img.shields.io/npm/v/dir-analysis-tool?logo=npm" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/dir-analysis-tool"><img src="https://img.shields.io/npm/dw/dir-analysis-tool" alt="npm downloads" /></a>
  <a href="https://github.com/KhaledSaeed18/dir-analysis-tool/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/KhaledSaeed18/dir-analysis-tool/release.yml?branch=main&amp;label=CI" alt="CI status" /></a>
  <a href="https://www.npmjs.com/package/dir-analysis-tool"><img src="https://img.shields.io/npm/types/dir-analysis-tool" alt="TypeScript types" /></a>
  <a href="https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/LICENSE"><img src="https://img.shields.io/npm/l/dir-analysis-tool" alt="License: MIT" /></a>
</p>

<p>
  <a href="https://github.com/KhaledSaeed18/dir-analysis-tool/stargazers"><img src="https://img.shields.io/github/stars/KhaledSaeed18/dir-analysis-tool?style=flat" alt="GitHub stars" /></a>
  <a href="https://github.com/KhaledSaeed18/dir-analysis-tool/issues"><img src="https://img.shields.io/github/issues/KhaledSaeed18/dir-analysis-tool" alt="GitHub issues" /></a>
  <a href="https://github.com/KhaledSaeed18/dir-analysis-tool/releases"><img src="https://img.shields.io/github/v/release/KhaledSaeed18/dir-analysis-tool" alt="Latest release" /></a>
</p>

</div>

---

```bash
npx dir-analysis-tool
```

## Why dir-analysis-tool?

- **Fast.** A concurrent, bounded scanner `stat`s every file exactly once and runs at the speed of the filesystem: the Linux kernel source tree (96,000 files) scans in about 0.3 s, close to `du` in the benchmark below.
- **Light.** The default scan keeps only top-N files and folder aggregates, and the process starts in about 20 ms.
- **Zero dependencies.** The CLI and the library are pure Node.js: no third-party runtime packages are installed. Development tools are only needed when working on the source.
- **Answers the real question.** _Which folders and files take the space?_ Then types, extensions, duplicates, stale files, and empty ones.
- **Correct.** Hard-linked data is counted once, symlinks can be followed without looping, unreadable paths are reported instead of silently skipped, and output is deterministic.
- **Built for CI.** Size budgets fail the build with exit code 2, Markdown output drops straight into a pull request or job summary, and `--json` stays clean when piped.
- **Shareable.** A single-file HTML report that works offline, plus CSV export.
- **A library too.** Every feature is available as a typed API.

## Contents

- [Installation](#installation)
- [Quick start](#quick-start)
- [What it shows](#what-it-shows)
- [Commands](#commands): [`analyze`](#dat-analyze), [`compare`](#dat-compare), [`explain`](#dat-explain), [`watch`](#dat-watch), [`init`](#dat-init)
- [Sizes, ages, and patterns](#sizes-ages-and-patterns)
- [Budgets in CI](#budgets-in-ci)
- [Output formats](#output-formats)
- [Configuration](#configuration)
- [Library API](#library-api)
- [Agent skill](#agent-skill)
- [How it works](#how-it-works)
- [Exit codes](#exit-codes)
- [Stability](#stability)
- [Migrating from v2](#migrating-from-v2)
- [FAQ](#faq)

## Installation

Requires Node.js 22.12 or later. The published CLI and library have **zero runtime dependencies**; all imports use Node.js built-ins or code shipped in this package.

```bash
npm install -g dir-analysis-tool    # or: pnpm add -g dir-analysis-tool
```

Two equivalent commands are installed: `dat` (short) and `dir-analysis-tool`. To run without installing:

```bash
npx dir-analysis-tool ~/Downloads
```

To use it from code:

```bash
npm install dir-analysis-tool
```

## Quick start

```bash
dat                                   # analyze the current directory
dat ~/Downloads -l 500MB              # files of 500 MB or more
dat . -d                              # duplicate files and reclaimable space
dat . --stale 2y                      # files untouched for two years
dat . -t --tree-depth 2               # a size tree, two levels deep
dat . -g -x                           # honor .gitignore, show extensions
dat compare dist-old dist-new         # what changed between two builds
dat dist --save-baseline base.json    # save the totals of a build...
dat compare base.json dist            # ...and see what it gained since
dat explain -g                        # what a scan skips, and which rule skipped it
dat . -b "size<=200MB" -b "duplicates=0"   # fail CI when a budget is exceeded
dat . -b "dist:size<=2MB"                  # a budget for one folder
dat . -b "packages/*/dist:size<=2MB"       # the same limit for every package
dat . --html report.html              # a self-contained HTML report
dat . --json | jq '.largestFiles[0]'  # machine-readable output
dat . -d --compact                    # bounded one-line JSON for scripts and agents
```

## What it shows

`dat . -g -d -n 5` on this repository (sizes and timing vary by checkout):

```text
 dat  ~/code/dir-analysis-tool  4ms

   Size      806 KiB  (1 MiB on disk)
   Files     93
   Folders   19
   Skipped   23 excluded  (--all includes .git and node_modules)

 File types
   Code       ███████████▏        559 KiB   69%  82 files
   Images     ███▉                195 KiB   24%  1 file
   Documents  █                  51.7 KiB    6%  7 files
   Other                            113 B   <1%  3 files

 Largest folders
      261 KiB  src/  41 files
      195 KiB  .github/assets/  1 file
      109 KiB  test/  18 files
     94.4 KiB  src/core/  12 files
     82.9 KiB  src/cli/  14 files

 Largest files
      195 KiB  .github/assets/dir-analysis-tool-banner.png
      146 KiB  pnpm-lock.yaml
     33.1 KiB  README.md
     24.8 KiB  src/cli/command.ts
       21 KiB  src/core/analyze.ts

 Duplicates  none found
```

Colors are used in interactive terminals and turned off when output is piped, when `NO_COLOR` is set, or with `--no-color`.

A size tree (`dat src -t --tree-depth 2`):

```text
 Tree
      261 KiB  .
     94.4 KiB  ├─ core/
       21 KiB  │  ├─ analyze.ts
       14 KiB  │  ├─ scanner.ts
     12.6 KiB  │  ├─ gitignore.ts
     10.2 KiB  │  ├─ compare.ts
     8.17 KiB  │  ├─ duplicates.ts
          …
```

## Commands

### `dat analyze`

`dat [directory] [options]`. `analyze` is the default command, so `dat .` and `dat analyze .` are the same.

**Scan options** decide which files are counted. They also apply to `compare`, `explain`, and `watch`.

| Option                                       | Description                                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `-e, --exclude <pattern>`                    | Skip paths matching a gitignore-style pattern. Repeatable: `-e '*.log' -e build/`.                                |
| `-a, --all`                                  | Include `.git`, `.hg`, `.svn`, and `node_modules`, which are skipped by default.                                  |
| `-g, --gitignore`                            | Honor `.gitignore` files, including those above the directory and `.git/info/exclude`.                            |
| `--max-depth <n>`                            | Descend at most `n` levels. `0` scans only the top-level files.                                                   |
| `-L, --follow-symlinks`                      | Follow symbolic links. Cycles are detected and every file is counted once.                                        |
| `--count-hardlinks`                          | Count every hard link separately. By default, shared data is counted once.                                        |
| `--min-size <size>`, `--max-size <size>`     | Only include files in a size range, such as `--min-size 1MB`.                                                     |
| `--newer-than <when>`, `--older-than <when>` | Only include files modified after or before an age (`30d`) or a date (`2024-01-31`). Dates include the whole day. |
| `-c, --config <file>`                        | Use this config file instead of discovering one.                                                                  |
| `--no-config`                                | Ignore config files.                                                                                              |

**Report options** turn reports on or off. Largest folders, largest files, and the type breakdown are always shown.

| Option                        | Description                                                                                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `-n, --top <n>`               | Length of the largest folders and files lists. Default `10`; `0` hides them.                                                                                                         |
| `-l, --large-files [size]`    | List files at least this large. Default `100MiB`.                                                                                                                                    |
| `-d, --duplicates`            | Find files with identical contents and the space they waste.                                                                                                                         |
| `--min-duplicate-size <size>` | Ignore smaller files when looking for duplicates.                                                                                                                                    |
| `--empty`                     | List empty files and empty folders.                                                                                                                                                  |
| `--stale [when]`              | List files not modified since an age or date. Default `1y`.                                                                                                                          |
| `-x, --extensions`            | Show the breakdown by file extension.                                                                                                                                                |
| `--no-types`                  | Hide the breakdown by file type.                                                                                                                                                     |
| `-t, --tree`                  | Show a size tree.                                                                                                                                                                    |
| `--tree-depth <n>`            | Levels shown by `--tree`. Default `3`.                                                                                                                                               |
| `-b, --budget <rule>`         | Fail with exit code 2 unless the rule holds; `<folder>:<rule>` checks one folder, `<pattern>:<rule>` each folder a pattern matches. Repeatable. See [Budgets in CI](#budgets-in-ci). |

**Output options:**

| Option                   | Description                                                                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-f, --format <format>`  | `pretty` (default), `json`, `markdown`, `csv`, or `html`.                                                                                                                                                  |
| `-j, --json`             | Same as `--format json`.                                                                                                                                                                                   |
| `--compact`              | One-line JSON with every list cut to `--top` items. See [Compact JSON](#compact-json).                                                                                                                     |
| `-o, --output <file>`    | Write the report to a file instead of stdout. Missing folders are created. A path that can't be written (a directory, a read-only folder) is an error before the scan starts, as for `--html` and `--csv`. |
| `--html [file.html]`     | Also write an HTML report. Default name `directory-analysis-<date>.html`.                                                                                                                                  |
| `--csv [file.csv]`       | Also write a CSV export. Default name `directory-analysis.csv`.                                                                                                                                            |
| `--save-baseline <file>` | Also save the totals, to compare with later (3.11 or later). See [Saved baselines](#saved-baselines).                                                                                                      |
| `--si`                   | Decimal units (kB, MB, powers of 1000) instead of binary (KiB, MiB, powers of 1024).                                                                                                                       |
| `--color`, `--no-color`  | Force colors on or off. `NO_COLOR` and `FORCE_COLOR` are honored.                                                                                                                                          |
| `--no-progress`          | Hide the progress line. It is only ever drawn on an interactive stderr.                                                                                                                                    |
| `-q, --quiet`            | Print only the report and errors.                                                                                                                                                                          |

### `dat compare`

`dat compare <left> <right> [options]` shows what changed between two directories: files added, removed, and changed, size changes per type, and the folders that changed most. Both sides use the same scan options.

```text
 dat compare  2ms

   left   ~/build/before
   right  ~/build/after

 Overview
                     left       right  change
   Size           164 KiB     189 KiB  +24.6 KiB (+15.0%)
   On disk        172 KiB     200 KiB  +28 KiB
   Files                4           4  ±0
   Folders              0           0  ±0

 Added  1 file · 39.1 KiB
   +   39.1 KiB  chunk-new.js

 Removed  1 file · 18.8 KiB
   -   18.8 KiB  index.d.ts

 Changed  1 file · +4.39 KiB net
   ~  +4.39 KiB  cli.js  35.9 KiB → 40.3 KiB

 2 files unchanged (compared by size)
```

| Option                  | Description                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--content`             | Also compare same-sized files by content, byte by byte, stopping at the first difference. By default, files are compared by size.                                                         |
| `-n, --top <n>`         | Items per list. Default `10`; `0` lists no files and keeps the counts. JSON and CSV list every added, removed and changed file; the changed-folders list follows `--top` in every format. |
| `-f, --format <format>` | `pretty`, `json`, `markdown`, or `csv`.                                                                                                                                                   |
| `--compact`             | One-line JSON with the added, removed and changed lists cut to `--top` items (3.6 or later). See [Compact JSON](#compact-json).                                                           |

All scan options and shared output options above are accepted too; `--html`, `--csv`, and HTML format are analyze-only. Use `--format csv` to export a comparison.

#### Saved baselines

Comparing two directories needs both of them. When the old build is gone, save its totals in a small file first (3.11 or later):

```bash
dat dist --save-baseline base.json   # with any report, or -q
# build again
dat compare base.json dist
```

```text
 dat compare  totals only

   left   dist  2026-12-18 09:12 UTC, dat 3.11.0
   right  dist  2026-12-18 09:40 UTC, dat 3.11.0

 Overview
                     left       right  change
   Size           164 KiB     189 KiB  +24.6 KiB (+15.0%)
   On disk        172 KiB     200 KiB  +28 KiB
   Files                4           4  ±0
   Folders              0           0  ±0

 By type
   Code           164 KiB     189 KiB  +24.6 KiB  ±0 files

 By extension  2 extensions changed
   .js             145 KiB     189 KiB  +43.4 KiB  +1 file
   .ts            18.8 KiB         0 B  -18.8 KiB  -1 file

 Net changes. A baseline doesn't list files, so which ones changed isn't known.
```

- **Totals, not files.** A baseline holds the summary and the sizes per file type and extension. The comparison is a net one: a file that grew by 1 MB and another that shrank by 1 MB cancel out. To see which files changed, compare the two directories.
- **The same files are counted.** The directory is scanned with the settings the baseline was saved with: excludes, `.gitignore`, depth, size and date filters (an age such as `30d` stays the date it meant when saved). Config files don't change them, and scan options and `--content` are refused. To count something else, save a new baseline.
- **Either side, or both.** `dat compare dist base.json` and `dat compare old.json new.json` work too. Two baselines saved with different settings are compared, with a warning that names the settings.
- **Moved folders are fine.** Nothing depends on the path, so you can save on one machine and compare on another. `On disk` depends on the file system, so expect it to differ between machines.
- **What's in the file.** The folder's own name, the time, the dat version, the scan settings including exclude patterns as you wrote them, the totals, and the extensions. No absolute path and no other file or folder name. Read it before you commit one, since a pattern or an unusual extension can say something too.
- **Where to keep it.** Anywhere outside the scanned folder; inside it, later scans count the file itself, and dat warns you. An existing file is replaced.

A damaged, edited or unrelated file is refused with the reason and exit code `1`.

### `dat explain`

`dat explain [path] [options]` says why a scan counts or skips something, using the same scan options and config file as `analyze`. It never changes what `analyze` reports.

With a path, it explains that one entry without a full scan: it walks down from the root as the scanner does and names the rule or limit that decided, with its file and line.

```text
$ dat explain build/keep/k.txt -g
build/keep/k.txt: excluded

  Decided at  build (parent directory)
  Rule        .gitignore:1  build/
  Inside it   not measured; dat never enters a directory it skips
  Note        .gitignore:2 !build/keep/ cannot re-include this: its parent directory build is excluded.
  Note        Git's global excludes file (core.excludesFile, usually ~/.config/git/ignore) is not read; Git may ignore more than dat does.
```

Without a path, it runs one scan and groups everything left out by the rule that skipped it: default excludes, each exclude pattern, each `.gitignore` line, size and date filters, `--max-depth`, and symbolic links that were not followed. With `-L`, links that can't be followed are grouped by why: `ENOENT` (the target is missing) or `ELOOP` (the link loops); they count in `summary.symlinks`, not in `errors`, and the group's `code` field says which. Counts are complete and equal `summary.excluded` and `summary.filtered` from `analyze`; each group lists its first 20 entries in path order.

```text
$ dat explain -g
Skipped: 5 entries excluded

  .gitignore:3  *.log            2
      a.log
      b.log
  default exclude  .git          1
      .git
  default exclude  node_modules  1
      node_modules
  .gitignore:1  build/           1
      build

Sizes inside skipped directories are unknown. Measure one with: dat <dir> --all
```

| Option         | Description                                                                             |
| -------------- | --------------------------------------------------------------------------------------- |
| `--root <dir>` | The scan root to evaluate. Default: the current directory. Patterns are relative to it. |
| `--limit <n>`  | Entries listed per group, from `0` to `1000`. Default `20`. Counts are never truncated. |
| `-j, --json`   | Print JSON (`explainVersion: 1`), versioned separately from the `analyze` report.       |

All scan options are accepted, as are `--si`, `--color`, `--no-color`, `--no-progress`, and `-q`. The path is relative to the current directory and must be inside the root.

- **Decisions:** `included`, `excluded` (a default, a pattern, `.gitignore`, or `.git/info/exclude`), `filtered` (size or date), `skipped` (beyond `--max-depth`, a symbolic link that is not followed or, with `-L`, leads nowhere, a socket or device, or an unreadable folder), and `not-found`. The exit code is `0` for all of them, so read `decision`; `1` means an error, such as a path outside the root.
- **What it cannot know** is said, not guessed. dat never enters an excluded directory, so the size and count below one stay unknown (`descendants` is always `null`). Notes flag a negation that cannot work (`!build/keep/` under an ignored `build/`, `-e '!node_modules'`, or `-e '!x.log'` against a `.gitignore` rule), a scan root that Git ignores, nested repositories, matches that depend on the platform's case-insensitivity, and data reached by several paths (hard links, followed symlinks), which is counted once under a fixed path: the real path first, then the path that sorts first. The codes `hardlink-order-dependent` and `symlink-order-dependent` keep their names from before 3.6, when that choice depended on scan order.
- **Not read:** Git's global excludes file (`core.excludesFile`, usually `~/.config/git/ignore`). Every `-g` explanation inside a repository says so. A `.git` file, which links a worktree or submodule to its repository, is counted as an ordinary file, because default excludes only skip directories.
- `--max-depth` skips are reported only here (`totals.depthSkipped`); `analyze` does not count them.

`dat explain` analyzes nothing; to analyze a directory that is literally named `explain`, run `dat ./explain`.

### `dat watch`

`dat watch [directory] [options]` re-analyzes whenever something changes. It uses the operating system's native file watching: recursive on macOS and Windows; on Linux, one watcher per scanned folder, so skipped folders like `node_modules` are never watched. If watching fails, it falls back to polling every 5 seconds.

```bash
dat watch . -l 1GB                        # keep an eye on large files
dat watch . --json | jq -c .summary       # one JSON document per line (NDJSON)
dat watch . -j -o report.json             # keep report.json up to date
```

- **Output.** Without `-o`, each report goes to stdout: pretty reports replace the previous one on a terminal (`--no-clear` keeps them), and JSON reports are printed one per line (NDJSON). With `-o`, the file is rewritten with the latest report on each change, in either format. The report file counts in the analysis like any other file, but writing it never starts a new scan, even inside the watched folder.
- **Only what changed is read again.** After the first scan, `watch` keeps what each folder contributes (its totals, file types and extensions, its largest files, and its entries in the reports you asked for) and re-reads only the folders a change touched, so a saved file shows up in milliseconds however large the tree is. Every report is still exactly what a full scan would print. With `-d`, only files that changed are hashed again. A full scan happens anyway when a change touches more than 1,000 paths or a tenth of the folders, when a `.gitignore` changes with `-g`, after the watched directory comes back, and at least every 10 minutes while changes keep coming, because file watching can miss events without saying so. With `-L` or a relative date (`--stale 1y`, `--newer-than 30d`), every report is a full scan.
- **Memory.** The per-folder state takes about 2 KiB per folder, more for folders with many large files in view, and `-d` keeps one record per candidate file. A full scan of the same tree needs neither between reports.
- **`--poll`.** Polling has no events to go on, so each poll is a full scan, and a new report is printed only when it would differ from the previous one, for any reason: a size, a date, a stale or empty file, a duplicate.
- **A missing root.** A directory that doesn't exist (or isn't a directory) when `watch` starts is an error: one message, exit code `1`. If the watched directory is deleted later, `watch` says so once and waits; when it comes back, it reports again and resumes watching, on every platform and with `--poll`.
- **Stopping.** Ctrl+C stops `watch` with exit code `130`, as for every command. It also stops on its own, with exit code `0`, when the reader of its output goes away (`dat watch --json | head -1`).

| Option             | Description                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `--debounce <ms>`  | Wait this long after the last change. Default `300`.                                                                 |
| `--poll <seconds>` | Re-scan this many seconds after each scan ends, instead of using filesystem events, so scans never run back to back. |
| `--no-clear`       | Keep earlier reports instead of clearing the screen.                                                                 |

All scan, report, and output options are accepted too (`pretty` and `json` formats).

### `dat init`

`dat init [directory]` asks a few questions and writes a `.dir-analyzer.json`. Use `--yes` to write a starter file without questions, and `--force` to overwrite an existing one.

## Sizes, ages, and patterns

**Sizes** are bytes or a number with a unit, case-insensitive:

| Input                  | Meaning                                               |
| ---------------------- | ----------------------------------------------------- |
| `4096`                 | 4,096 bytes                                           |
| `10k`, `10KiB`         | 10 × 1,024 bytes                                      |
| `1.5M`, `1.5MiB`       | 1.5 × 1,024² bytes                                    |
| `10kB`, `500MB`, `1GB` | Decimal: 10,000, 500,000,000, and 1,000,000,000 bytes |

**Ages and dates:** an age counts back from now (`45s`, `30min`, `12h`, `90d`, `2w`, `6mo`, `1y`) and always needs a unit: `--stale 12` is an error, not 12 months. A date is `YYYY-MM-DD` in local time, or an ISO 8601 timestamp such as `2024-01-31T10:00:00Z` (local time without an offset). Nothing else is read as a date.

**Patterns** use [gitignore syntax](https://git-scm.com/docs/gitignore#_pattern_format) relative to the analyzed directory: `*.log` matches at any depth, `build/` matches only directories, `/out` matches only at the top, `docs/**/*.pdf` matches nested files, and `!keep.log` re-includes a file that an earlier pattern in the same list excluded. A negation cannot re-include a file inside an excluded folder, a default exclude such as `node_modules` (use `--all`), or a file that `.gitignore` excludes, because exclude patterns are checked first. `dat explain <path>` shows which rule decided.

## Budgets in CI

A budget is a rule that must hold. When any budget fails, `dat` exits with code 2 and says which one failed, so the CI step fails.

```bash
dat dist -b "size<=2MB" -b "largest<500kB" -b "files<200"
dat . -g -b "duplicates=0" -b "wasted<1MB"
```

Rules are `<metric><operator><value>`, with operators `<`, `<=`, `>`, `>=`, `=`, and `!=`.

| Metric                 | Meaning                                                              |
| ---------------------- | -------------------------------------------------------------------- |
| `size`, `disk`         | Total apparent size, total size on disk                              |
| `files`, `dirs`        | Number of files, number of folders                                   |
| `largest`              | Size of the largest file                                             |
| `large`                | Number of large files (turns on `--large-files`)                     |
| `duplicates`, `wasted` | Duplicate groups, and the space they waste (turns on `--duplicates`) |
| `empty`                | Number of empty files (turns on `--empty`)                           |
| `stale`                | Number of stale files (turns on `--stale`)                           |
| `errors`               | Number of unreadable paths                                           |

### Folder budgets

Put a folder before a rule to measure only that folder (3.7 or later). One scan checks every folder, so a monorepo can give each package its own allowance:

```bash
dat . -b "packages/web/dist:size<=2MB" -b "packages/api/dist:size<=500kB" -b "public/images:files<300"
```

```json
{ "budgets": ["size<=200MB", "packages/web/dist:size<=2MB", "public/images:disk<20MB"] }
```

- **The folder** is a path relative to the analyzed directory, with `/` separators (`\` also works on Windows), matched exactly, letter case included. `./dist/` is the same as `dist`; `.` is the whole tree.
- **Metrics:** every metric but `duplicates` and `wasted` (3.8 or later; 3.7 has `size`, `disk`, `files`, and `dirs`). `largest`, `errors`, `large`, `empty`, and `stale` count the folder's whole subtree, and `large` and `stale` use the `--large-files` and `--stale` settings, as whole-tree rules do.
- **What counts** is what the scan counts: excludes, `.gitignore` with `-g`, size and date filters, and `--max-depth` apply as they do to the totals. Hard-linked data is counted once, in the folder of the link whose path sorts first; `--count-hardlinks` counts it in every folder. With `-L`, a folder reached through several paths is scanned once, through its real path when the scan has one, otherwise through the link that sorts first; a rule naming another of those paths reads that folder's totals and says so (3.10 or later): `actual 12 (counted as packages/web)`, and `measuredAt` in JSON.
- **A folder that isn't found fails its rule**, whatever the operator, so a typo or a build step that didn't run fails the check instead of passing with 0 bytes. The report says why: the folder doesn't exist (when only the letter case differs, 3.9 or later suggests the spelling on disk: `folder not found (did you mean dist?)`; 3.10 does so on every OS, and adds why that folder wasn't scanned either: `(did you mean packages/web/dist? not scanned either: beyond --max-depth 2)`), the path is not a folder, or the scan didn't enter it, with the rule that skipped it (3.9 or later): `folder not scanned: exclude pattern 1 logs/`, `.gitignore:3 build/`, `beyond --max-depth 2`, `default exclude node_modules (--all includes it)`. A symbolic link without `-L` is `not a folder: symbolic link not followed (-L follows it)`.
- **Rules are independent.** `dist` and `dist/assets` can each have a limit; a file in `dist/assets` counts toward both.

In JSON, a folder rule's result also has `scope`, the folder it measured, and, when the folder wasn't found, `unmatched` (`missing`, `not-a-directory`, or `not-scanned`) with `actual` 0 and `passed` false. 3.9 adds `skippedBy`, the rule that skipped the folder in the shape `dat explain --json` gives its `reason`, and `similar`, the folder on disk a `missing` one differs from only in letter case (with `skippedBy` when that folder wasn't scanned either). 3.10 adds `measuredAt` on a rule measured under another path with `-L`:

```json
{
  "rule": "dist:size<=2MB",
  "scope": "dist",
  "metric": "size",
  "operator": "<=",
  "limit": 2000000,
  "actual": 2310455,
  "passed": false
}
```

```json
{
  "rule": "logs:size<1MB",
  "scope": "logs",
  "metric": "size",
  "operator": "<",
  "limit": 1000000,
  "actual": 0,
  "passed": false,
  "unmatched": "not-scanned",
  "skippedBy": {
    "source": "pattern",
    "at": "logs",
    "ancestor": false,
    "file": null,
    "line": null,
    "rule": "logs/",
    "index": 0,
    "limit": null,
    "actual": null,
    "code": null
  }
}
```

### Pattern budgets

With `*`, `?`, or `[` in the folder part, a rule checks every folder the pattern matches, each on its own (3.8 or later):

```bash
dat . -b "packages/*/dist:size<=2MB"      # every package's dist, not all of them together
dat . -b "**/__snapshots__:size<1MB"      # every snapshot folder, at any depth
dat . -b "apps/*/public:largest<500kB"
```

- **Syntax:** gitignore globs, anchored at the analyzed directory and case-sensitive. `*` and `?` match within one folder name, `[a-c]` one character from a set, and `**` any number of folders (`**/dist` is every `dist`; `packages/**/dist` includes `packages/dist`). For a literal `*`, `?`, or `[` in a name, write `[*]`, `[?]`, or `[[]`. A pattern can't start with `!`.
- **Matches** are the folders the scan entered, below the root: an excluded, ignored, or too-deep folder never matches.
- **The rule passes** when at least one folder matches and every match passes. **A pattern that matches no folder fails**, so a renamed or unbuilt package fails the check.
- **Output** names the folders that failed: `2 of 12 folders failed`, then each folder and its value. JSON lists every one; the terminal report lists up to `--top`, and the stderr message the first five.

In JSON, a pattern rule's result has `pattern`, `matched` (how many folders matched), and `failures` (each failing folder's `path` and `actual`, sorted by path). `actual` is the value of the folder furthest past the limit, or of the one closest to it when all pass:

```json
{
  "rule": "packages/*/dist:size<=2MB",
  "pattern": "packages/*/dist",
  "metric": "size",
  "operator": "<=",
  "limit": 2000000,
  "actual": 2310455,
  "passed": false,
  "matched": 12,
  "failures": [
    { "path": "packages/api/dist", "actual": 2050000 },
    { "path": "packages/web/dist", "actual": 2310455 }
  ]
}
```

A GitHub Actions step that posts a report to the job summary and enforces a budget:

```yaml
- name: Check the bundle size
  run: npx dir-analysis-tool@3 dist -b "size<=2MB" -f markdown >> "$GITHUB_STEP_SUMMARY"
```

### A monorepo in CI

Keep the rules in `.dir-analyzer.json` at the repository root, so local runs and CI check the same limits. Whole-tree, folder, and pattern rules mix freely:

```json
{
  "$schema": "https://unpkg.com/dir-analysis-tool@3/schema.json",
  "gitignore": false,
  "budgets": [
    "packages/*/dist:size<=2MB",
    "packages/*/dist:largest<500kB",
    "apps/web/public/images:files<300",
    "errors=0"
  ]
}
```

Build first, then one step checks every package and writes the Markdown report to the job summary. Any failing rule exits with code 2 and fails the step; the summary and the step log name each folder that failed and why:

```yaml
- run: pnpm build
- name: Check package sizes
  run: npx dir-analysis-tool@3 . -f markdown >> "$GITHUB_STEP_SUMMARY"
```

`"gitignore": false` matters when `dist` folders are in `.gitignore`: an ignored folder is not scanned, so its rules fail with `folder not scanned: .gitignore:1 dist/` (the default is already off; the line keeps a later change from hiding the build output).

## Output formats

| Format     | Use it for                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pretty`   | Reading in a terminal.                                                                                                                                          |
| `json`     | Scripts and tools. The library returns exactly this shape.                                                                                                      |
| `markdown` | Pull request comments and CI job summaries (GitHub-flavored tables).                                                                                            |
| `csv`      | Spreadsheets. One row per item, with a `section` column. UTF-8 with BOM. Cells that could run as formulas are neutralized.                                      |
| `html`     | Sharing. One self-contained file with inline SVG charts, light and dark themes, a path filter, and a Content-Security-Policy that blocks every network request. |

Only the report goes to stdout. Progress, warnings, and status messages go to stderr, so `dat . --json > out.json` and pipes always get clean data.

JSON is versioned (`"schemaVersion": 3`). Sizes are raw bytes, dates are ISO 8601, and paths are relative to `root` with `/` separators on every platform. Every field is described by a JSON Schema that ships in the package as `dir-analysis-tool/report.schema.json` ([view it](https://unpkg.com/dir-analysis-tool@3/report.schema.json)), covering `analyze`, `compare`, `explain`, compact output, and saved baselines, and by the [types](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/src/types.ts). In short:

```jsonc
{
  "schemaVersion": 3,
  "tool": { "name": "dir-analysis-tool", "version": "3.0.0" },
  "root": "/home/me/project",
  "durationMs": 42,
  "summary": {
    "bytes": 1468006,
    "diskBytes": 1656832,
    "files": 83,
    "directories": 19,
    "largestFileBytes": 959488,
    "symlinks": 0,
    "hardlinks": 0,
    "excluded": 22,
    "filtered": 0,
    "errors": 0,
  },
  "types": {
    "code": { "files": 71, "bytes": 469000 },
    "images": { "files": 1, "bytes": 959488 } /* every category */,
  },
  "extensions": [{ "extension": ".png", "files": 1, "bytes": 959488 }],
  "largestDirectories": [{ "path": ".github/assets", "bytes": 959488, "files": 1 }],
  "largestFiles": [
    {
      "path": ".github/assets/banner.png",
      "bytes": 959488,
      "modified": "2026-07-03T17:40:00.000Z",
    },
  ],
  "duplicates": { "count": 0, "files": 0, "bytes": 0, "wastedBytes": 0, "items": [] }, // with --duplicates
  "errors": [],
}
```

### Compact JSON

Large trees can produce very long lists, mostly duplicate groups: 650 KB of JSON for a `node_modules` folder with `-d`. `--compact` (3.4 or later) prints the same document on one line with every list cut to the `--top` value (10 when `--top` is unset or 0), so a script or an agent gets the facts without the bulk. The example above shrinks to 11 KB.

- **Totals stay complete.** `summary`, `types`, `budgets`, and every `count`, `bytes`, `files`, and `wastedBytes` are the same as without `--compact`. Only the item lists are shorter, and they keep their order, so each list is the start of the full one.
- **Cut lists are named.** A top-level `compact` object says what was left out:

  ```jsonc
  "compact": {
    "limit": 10,
    "truncated": true,
    "omitted": { "extensions": 44, "duplicates.items": 1679, "errors": 3 }
  }
  ```

  `omitted` has an entry only for a list that was cut, with the number of items not listed. A duplicate group whose copies were cut also has `omittedFiles`, and `duplicates.items[].files` in `omitted` is the sum. A missing section means its report was off; `count: 0` with `items: []` means nothing was found.

- **Lists that are cut:** `extensions`, the `items` of `largeFiles`, `duplicates`, `emptyFiles`, `emptyDirectories`, and `staleFiles`, the `files` of each listed duplicate group, and `errors` (counted against `summary.errors`). `largestFiles` and `largestDirectories` follow `--top` as always, and the tree keeps its own `omitted`.
- **Follow up** with a focused scan when you need more: `dat . -d --compact -n 50` for more items, `dat . -d -n 0 --json | jq .duplicates` for one full section, `dat ./assets -d --compact` for a smaller scope, and `dat explain` for what was skipped.

**Comparisons** (3.6 or later). `dat compare <left> <right> --compact` does the same for a comparison: the `items` of `added`, `removed`, and `changed` are cut to the limit, while both sides' `summary` and `types`, `delta`, `unchanged`, and every `count`, `bytes`, and `delta` stay complete. `directories` already follows `--top`. Comparing an empty folder with a `node_modules` folder of 17,412 files gives 3.2 MB of JSON, or 4.5 KB with `--compact`:

```jsonc
"compact": { "limit": 10, "truncated": true, "omitted": { "added.items": 17402 } }
```

With a [saved baseline](#saved-baselines), the comparison has `"mode": "summary"` and no file lists; `--compact` cuts its `extensions`.

`--compact` implies `--json` and cannot be combined with another `--format`. Without it, JSON output is unchanged. It is a flag rather than a config key, so a config file never turns a person's report into JSON.

Optional sections appear only when their report is on: `largeFiles`, `duplicates`, `emptyFiles`, `emptyDirectories`, `staleFiles`, `tree`, and `budgets`.

## Configuration

Settings can live in `.dir-analyzer.json` (or `dir-analyzer.config.json`). `dat` looks for one in the analyzed directory and then in each parent. `watch` does the same; `compare` searches from the current directory. **Command-line flags always win.** Exclude patterns and budgets from the file and from flags are combined.

```json
{
  "$schema": "https://unpkg.com/dir-analysis-tool@3/schema.json",
  "exclude": ["coverage/", "*.log"],
  "gitignore": true,
  "top": 15,
  "largeFiles": "50MB",
  "duplicates": true,
  "budgets": ["size<=500MB", "duplicates=0"]
}
```

The `$schema` line gives you autocompletion and validation in most editors. Every key:

| Key                      | Type                    | Default   | Flag                           |
| ------------------------ | ----------------------- | --------- | ------------------------------ |
| `exclude`                | `string[]`              | `[]`      | `--exclude`                    |
| `defaultExcludes`        | `boolean`               | `true`    | `--all` sets it to `false`     |
| `gitignore`              | `boolean`               | `false`   | `--gitignore`                  |
| `maxDepth`               | `integer`               | unlimited | `--max-depth`                  |
| `followSymlinks`         | `boolean`               | `false`   | `--follow-symlinks`            |
| `countHardlinks`         | `boolean`               | `false`   | `--count-hardlinks`            |
| `minSize`, `maxSize`     | size                    | none      | `--min-size`, `--max-size`     |
| `newerThan`, `olderThan` | age or date             | none      | `--newer-than`, `--older-than` |
| `top`                    | `integer`               | `10`      | `--top`                        |
| `largeFiles`             | size or `boolean`       | off       | `--large-files`                |
| `duplicates`             | `boolean`               | `false`   | `--duplicates`                 |
| `minDuplicateSize`       | size                    | `1`       | `--min-duplicate-size`         |
| `empty`                  | `boolean`               | `false`   | `--empty`                      |
| `stale`                  | age, date, or `boolean` | off       | `--stale`                      |
| `extensions`             | `boolean`               | `false`   | `--extensions`                 |
| `tree`, `treeDepth`      | `boolean`, `integer`    | off, `3`  | `--tree`, `--tree-depth`       |
| `units`                  | `"iec"` or `"si"`       | `"iec"`   | `--si`                         |
| `budgets`                | `string[]`              | `[]`      | `--budget`                     |

A size without a unit is bytes in the config, as in the table above: `"largeFiles": 15` is 15 bytes, while `-l 15` on the command line still means 15 MiB, as it did in v2. Write the unit (`"largeFiles": "15MiB"`); dat warns about a `largeFiles` without a unit below 1 MiB, and `dat init` asks for a unit.

Invalid values stop the run with a precise message. Unknown keys produce a warning. Config files from v1 and v2 still work: their keys are translated, with a deprecation warning.

## Library API

Everything the CLI does is available from code. Results are plain JSON-serializable objects. The package ships ESM with full TypeScript types.

```ts
import { analyze, compare, formatBytes, renderAnalysisMarkdown } from 'dir-analysis-tool';

const result = await analyze('./dist', {
  exclude: ['*.map'],
  duplicates: true,
  budgets: ['size<=2MB'],
});

console.log(formatBytes(result.summary.bytes)); // "1.4 MiB"
console.log(result.largestFiles[0]?.path);
console.log(result.budgets?.every((b) => b.passed));

const diff = await compare('./dist-main', './dist', { content: true });
console.log(diff.added.count, diff.changed.count, formatBytes(diff.delta.bytes));

await writeFile('report.md', renderAnalysisMarkdown(result));
```

| Export                                                                                | Purpose                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analyze(path, options?)`                                                             | Analyze a tree. Options mirror the CLI flags: `exclude`, `gitignore`, `maxDepth`, `minSize`, `modifiedAfter`, `top`, `largeFiles`, `duplicates`, `empty`, `stale`, `tree`, `budgets`, `concurrency`, `signal`, `onProgress`, and more. |
| `compare(left, right, options?)`                                                      | Diff two trees.                                                                                                                                                                                                                        |
| `compactAnalysis(result, { limit })`                                                  | The `--compact` form of a result: lists cut to `limit`, totals kept, cuts listed in `compact`. Returns a new object.                                                                                                                   |
| `compactComparison(result, { limit })`                                                | The same for a comparison (`compare --compact`): `added`, `removed`, and `changed` items cut to `limit`, totals kept. Returns a new object.                                                                                            |
| `createBaseline(result)`, `loadBaseline(file)`, `parseBaseline(data)`                 | Make a [baseline](#saved-baselines) from an `analyze` result, and read one back with validation.                                                                                                                                       |
| `compareBaselines(left, right)`, `baselineScanSettings(baseline)`                     | Compare two baselines, and the `analyze` options that scan a folder as a baseline was scanned. `compactBaselineComparison` and `renderBaselineComparison*` work like their `compare` counterparts.                                     |
| `listDirectories(path, options?)`                                                     | The folders a scan would enter.                                                                                                                                                                                                        |
| `explainPath(root, path, options?)`, `explainSkips(root, options?)`                   | Why a scan counts or skips one path, and everything a scan skips grouped by rule (`limit` caps listed entries). Render with `renderPathExplanation` and `renderSkipsExplanation`.                                                      |
| `renderAnalysis`, `renderAnalysisMarkdown`, `renderAnalysisCsv`, `renderAnalysisHtml` | Render a result in any format. `renderComparison*` does the same for comparisons.                                                                                                                                                      |
| `formatBytes`, `parseSize`, `parseDuration`, `parsePointInTime`                       | Unit helpers.                                                                                                                                                                                                                          |
| `loadConfig`, `validateConfig`, `buildJsonSchema`                                     | Config helpers.                                                                                                                                                                                                                        |
| `parseBudget`, `evaluateBudgets`                                                      | Budget helpers. `parseBudget` reads folder and pattern rules too (`scope`, `pattern`); `evaluateBudgets` checks whole-tree rules against a result, and `analyze` checks folder and pattern rules, which need the scan's folder totals. |
| `DatError`, `AbortError`                                                              | Expected failures, and cancellation through `signal`.                                                                                                                                                                                  |

Sizes and times accept the same strings as the CLI (`minSize: '10MB'`, `modifiedAfter: '30d'`), as well as numbers and `Date`s.

## Agent skill

An official [Agent Skill](https://agentskills.io) lets coding agents such as Claude Code, Codex, Gemini CLI, and OpenCode use `dat` to explain what takes up space in a repository, find duplicate assets, and check size budgets. The agents run the CLI and read its JSON output instead of guessing.

```bash
npx skills add KhaledSaeed18/dir-analysis-tool --skill dir-analysis-tool
```

Then ask in your own words, for example "why is this repo so big?" or "fail CI if `dist` goes over 2 MB". See [skills/README.md](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/skills/README.md) for other ways to install it, tested agents, and the evals.

## How it works

- **Scanning.** Directories are read with `readdir({ withFileTypes })`, so they never need a `stat`, and each regular file is `lstat`ed once. All filesystem calls go through one concurrency limiter (32 operations in flight by default), so no tree, however wide, can exhaust file handles. Work is scheduled depth-first to keep the queue small.
- **Patterns.** Exclude patterns and `.gitignore` files are compiled by a built-in matcher: consecutive rules become a few regular expressions, and plain names and `*.ext` rules are resolved with hash lookups, reducing pattern-matching overhead without caching results per path. Rules with several wildcards use a matcher whose time grows linearly with the path length, so an unusual `.gitignore` cannot stall a scan.
- **Memory.** Totals, type and extension statistics, folder sizes, and the top-N lists are computed while scanning; the lists use bounded heaps. Reports you opt into keep only what they match. Duplicate detection keeps one small record per file that shares its size with another. A file with several hard links (and, with `-L`, one reached through a symlink) is held as a small record until the walk ends, so it can be counted under a fixed path.
- **Largest folders.** Folders are ranked by the total size below them. A folder whose size comes almost entirely (95% or more) from one subfolder is folded into that subfolder, so the list points to where the data actually lives instead of repeating every parent.
- **Duplicates,** in stages so most files are never read in full:
  1. Only sizes shared by at least two files are considered. Empty files are excluded, and hard links to the same data are not copies.
  2. Files over 256 KiB are compared by a SHA-256 sample of their first and last 64 KiB.
  3. Remaining candidates are hashed in full: small files in a single read, large files streamed through reusable buffers. A stage with 4,096 files or more is hashed by up to four worker threads (no more than the CPU cores less one), each with one reusable buffer, so SHA-256 runs in parallel; the results are the same as on the main thread. Each size group is finished as soon as its last file is hashed, so intermediate hash maps are retained only for groups in flight; candidates and results still use memory proportional to their count.
- **Comparing contents.** `dat compare --content` reads each pair of same-size files side by side, in 256 KiB chunks through a fixed set of reusable buffers, and stops at the first byte that differs. No hash is computed, and the comparison itself uses a fixed amount of memory however large the files are.
- **Watching.** `dat watch` keeps a collector per folder and builds each report by merging them with the same code a full scan uses, so the two can't drift apart. A change re-reads the folders it touched and scans any new subfolder; hard links are counted once, under the link whose path sorts first.
- **Disk usage.** Sizes are apparent sizes (file lengths). `On disk` is the space allocated in blocks, which is what `du` reports.
- **Determinism.** Results are sorted by size and then by path, so the same tree always produces the same output, whatever order the filesystem returned it in. Data that several paths lead to is counted once under a fixed path: a hard-linked file under the link whose path sorts first, and with `-L` a folder or file through its real path when there is one, otherwise through the symlink whose path sorts first (3.6 or later; before, the first path the scan reached). Equal sizes are ordered by comparing paths where they first differ, without building them, so deep trees full of same-size files rank them as fast as shallow ones.

**Benchmarks** (Apple M4, warm cache, best of three; measurements from the optimization work, not performance guarantees). On the Linux kernel source tree, 96,127 files and 1.53 GiB:

| Task                               |   v3.0 |       v3.1 | `du -s` |
| ---------------------------------- | -----: | ---------: | ------: |
| Scan                               | 0.32 s | **0.28 s** |  0.25 s |
| Scan honoring `.gitignore`         | 0.98 s | **0.33 s** |         |
| Scan and find duplicates           | 2.64 s | **1.20 s** |         |
| Peak heap while finding duplicates | 118 MB |  **45 MB** |         |

On a synthetic tree of 1,000,000 files, v3.1 scans in 8.9 s where `du -s` takes 13 s. On a 500-level chain of folders holding 2,000 files of one size, 3.5.5 scans in 44 ms where 3.5.4 took 90 ms (Linux in Docker on the same M4, median of nine), the same as with the largest-files list turned off. In a 93,000-file, 1.7 GiB project folder where 92% of the files share their size with another, 3.5.6 finds duplicates in 0.91 s where 3.5.5 took 2.2 s (Linux in Docker), and in 1.22 s where it took 1.50 s on macOS, where file-system calls are the limit; `dat compare --content` of that folder against a copy takes 3.5 s where it took 6.0 s (Linux). In 300,000 files, `dat watch` prints the report for a saved file 11–20 ms after the write, where re-scanning the tree took 1.2–1.4 s (Linux in Docker). Compared with v2.0.7 on a 140,237-file tree, v3 scans about 3× faster and finds duplicates about 4× faster, with identical results. Run `pnpm bench` (or `pnpm bench <directory>`) to measure on your machine.

The benchmark script reports scan and duplicate timings plus process peak RSS (not JavaScript heap). Results vary with storage, cache state, tree shape, and Node.js version. `du` measures allocated disk space and does not produce the same reports.

## Exit codes

| Code  | Meaning                                                                                            |
| ----- | -------------------------------------------------------------------------------------------------- |
| `0`   | Success, including every `dat explain` decision                                                    |
| `1`   | Error: invalid option or config, missing directory, a report file that can't be written, and so on |
| `2`   | A budget failed                                                                                    |
| `130` | Interrupted (Ctrl+C), including stopping `dat watch`                                               |

A reader that stops early (`dat . --json | head`) doesn't change the exit code: a failed budget still exits `2`.

## Stability

dir-analysis-tool follows semantic versioning, and these hold for every 3.x release:

- **Commands, options and exit codes.** Commands, options, budget metrics, config keys and exit codes stay as they are. New ones may be added, and old spellings that still work keep working.
- **JSON.** `schemaVersion` stays `3`, `dat explain --json` keeps `explainVersion: 1`, and saved baselines keep `baselineVersion: 1`, so a file saved by any 3.x release stays readable. Fields are only added, never removed, renamed or given a new type, and [`report.schema.json`](https://unpkg.com/dir-analysis-tool@3/report.schema.json) describes every one. Validate against it, and allow fields you don't know.
- **Library.** Exports keep their names and signatures; options and result fields are only added.
- **What a number means.** A metric keeps its definition (`bytes` is the apparent size, `diskBytes` the allocated size, hard links count once). A release that fixes a wrong count is a patch, and the changelog says what changed.
- **Not covered.** The wording and layout of the pretty, Markdown and HTML reports, and of messages on stderr, are for people and may change. CSV keeps its columns and only adds new ones at the end. Scripts should read `--json`.

## Migrating from v2

v3 is a rewrite with a new output format. Most commands keep working unchanged.

| v2                                                                          | v3                                                                                              |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Node.js 18 or 20                                                            | Node.js 22.12 or later                                                                          |
| `--json` output with `totalSizeBytes`, `totalSizeFormatted`, absolute paths | `schemaVersion: 3` with `summary.bytes`, root-relative paths, and no preformatted strings       |
| `-e a b c`                                                                  | `-e a -e b -e c`. One pattern per flag, so the directory argument is never swallowed.           |
| `--empty-files`                                                             | `--empty` (also lists empty folders). The old name still works.                                 |
| `--date-from`, `--date-to`                                                  | `--newer-than`, `--older-than`, which also accept ages such as `30d`. The old names still work. |
| `--top-n`                                                                   | `-n, --top`. The old name still works.                                                          |
| `--large-files 100` meant 100 MB                                            | Still read as 100 MiB, with a hint to add a unit; any size such as `--large-files 1.5GB` works. |
| `--csv-large`, `--csv-duplicates`                                           | `--csv`, which exports every section with a `section` column                                    |
| `dist/`, `build/`, `.cache/` excluded by default                            | Only `.git`, `.hg`, `.svn`, and `node_modules` are; use `--gitignore` or `-e` for more          |
| Sizes in decimal units (`MB`)                                               | Binary units by default (`MiB`); `--si` switches to decimal                                     |
| Config keys `excludePatterns`, `topN`, `largeSizeThresholdMB`, …            | `exclude`, `top`, `largeFiles`, …, read with a deprecation warning                              |
| `"maxDepth": -1` for unlimited depth                                        | Leave `maxDepth` out. `-1` still means unlimited, with a deprecation warning                    |

## FAQ

**Why does the total differ from `du`?** `du` reports blocks allocated on disk, while the headline size is the sum of file lengths. The `On disk` line matches `du`. Also check what was skipped: `.git` and `node_modules` are excluded by default (`--all` includes them), and hard-linked data is counted once, as `du` does. `dat explain` lists everything a scan skipped and why.

**Is it safe to run on a huge directory?** Yes. The default scan keeps bounded top-N file lists, but folder metadata, hard-link tracking, and symlink tracking still require memory. Duplicate detection, directory comparisons, and optional file lists use additional memory (duplicate detection on thousands of files also starts up to four worker threads, a fixed few megabytes each, and `dat watch` keeps about 2 KiB per folder between reports), filesystem concurrency is bounded, and unreadable paths are reported rather than fatal. Press Ctrl+C at any time.

**Does it modify anything?** `dat` reads the scanned files. It writes report files and baselines when requested, and `dat init` writes a configuration file.

## Contributing

Bug reports and pull requests are welcome. The most useful report is a result you believe is wrong: open a [wrong result issue](https://github.com/KhaledSaeed18/dir-analysis-tool/issues/new?template=wrong_result.yml) with the command, a small directory layout and the `--json` report. For a crash, an idea for a new report or a gap in these docs, [choose an issue form](https://github.com/KhaledSaeed18/dir-analysis-tool/issues/new/choose).

Development needs Node.js 22.18 or later and pnpm (the version is pinned in `package.json`), on macOS, Linux or Windows:

```bash
pnpm install
pnpm dev ~/Downloads -d   # run the CLI from source
pnpm check                # everything CI runs
```

[CONTRIBUTING.md](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/CONTRIBUTING.md) covers the setup, the product rules, commit messages and how releases work; [AGENTS.md](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/AGENTS.md) maps the code. Every `feat` or `fix` merged to `main` is released to npm.

Everyone taking part follows the [Code of Conduct](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/CODE_OF_CONDUCT.md). Report security vulnerabilities privately, as [SECURITY.md](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/SECURITY.md) describes, and accessibility barriers as [ACCESSIBILITY.md](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/ACCESSIBILITY.md) describes.

## Contributors

Thanks to everyone who has helped build dir-analysis-tool:

<table>
  <tr>
    <td align="center">
      <a href="https://github.com/KhaledSaeed18"><img src="https://avatars.githubusercontent.com/u/147975926?s=128&amp;v=4" width="64" height="64" alt="" /><br />Khaled Saeed</a>
    </td>
    <td align="center">
      <a href="https://github.com/OpenDeernet"><img src="https://avatars.githubusercontent.com/u/241758973?s=128&amp;v=4" width="64" height="64" alt="" /><br />OpenDeer</a>
    </td>
    <td align="center">
      <a href="https://github.com/Poda204"><img src="https://avatars.githubusercontent.com/u/179823314?s=128&amp;v=4" width="64" height="64" alt="" /><br />Poda204</a>
    </td>
  </tr>
</table>

## License

[MIT](https://github.com/KhaledSaeed18/dir-analysis-tool/blob/main/LICENSE), by [Khaled Saeed](https://github.com/KhaledSaeed18).
