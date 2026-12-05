// Token Radar, radar-2: the program behind the token-launch-radar entry (Node 22, stdlib only).
//
// It reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// pre-token protocol with the calibrated model in lib/model.ts, writes the ranked board to
// /output/board.json, writes the dashboard's data beside the page as /output/data.js, copies this
// repository's dashboard/ and screenshots/ to /output, and writes /output/dossier.json with the
// vendored make.fun library, exactly as the kit's rules ask. It runs twice in the grader and both
// runs must write the same bytes, so nothing here reads the clock, the network or randomness: the
// only inputs are the snapshot file and this repository's own files.
//
// The dashboard is a static page, no framework and no network: dashboard/index.html,
// dashboard/app.css and dashboard/app.js read /output/data.js, which this program writes from the
// same board the gate checks. The page sorts and filters the board, opens a detail view per
// protocol, and carries a model sandbox that recomputes a row live from the snapshot figures.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// Layout: the command line and the snapshot first, then the writers (board, dashboard,
// dossier), then the read-back verifications, then the run's own report. The steps run in
// this order on purpose: the board is written before the dossier, and the dossier is written
// last, because the scorer rebuilds it from this /output and compares bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import type { BoardRow, Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** The run's inputs and outputs: the snapshot file to read and the directory to write. */
interface RunPaths {
  inputFile: string;
  out: string;
}

/** Resolve --input (a file or a directory holding snapshot.json) and --output. */
function runPaths(): RunPaths {
  const inputArg = arg('input', '/input');
  const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
  if (!existsSync(inputFile)) {
    process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
    process.exit(2);
  }
  return { inputFile, out: arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output') };
}

/** The snapshot out of the input file, refused unless the model can score it. */
function loadSnapshot(inputFile: string): Snapshot {
  return parseSnapshot(readFileSync(inputFile, 'utf8'));
}

/** Score the snapshot and refuse a board the gate would refuse. */
function scoreSnapshot(snapshot: Snapshot): { board: BoardRow[]; radar: ReturnType<typeof buildRadar>['radar'] } {
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
    process.exit(1);
  }
  return { board, radar };
}

// ---------------------------------------------------------------- the writers

/** Write board.json and data.js into `out`, making the directory first. */
function writeBoardFiles(out: string, board: BoardRow[], radar: ReturnType<typeof buildRadar>['radar']): void {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(out, 'data.js'), dataScript(radar));
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** What the dashboard copy and the screenshots copy hold, after the gate's file checks. */
interface CopiedAssets {
  dashboardFiles: string[];
  shots: string[];
}

/** Copy dashboard/ and screenshots/ into `out`, refusing a copy the gate would refuse. */
function copyDashboardAndShots(out: string): CopiedAssets {
  const dashboardFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
  const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
  if (!dashboardFiles.includes('index.html') || !dashboardFiles.some((f) => f.endsWith('.css')) || !dashboardFiles.some((f) => f.endsWith('.js'))) {
    process.stderr.write(`token radar: dashboard/ holds ${dashboardFiles.join(', ') || 'nothing'}: hand in index.html, one .css and one .js at least\n`);
    process.exit(1);
  }
  if (dashboardFiles.length < 3) {
    process.stderr.write(`token radar: dashboard/ holds ${dashboardFiles.length} file${dashboardFiles.length === 1 ? '' : 's'}: hand in index.html, app.css and app.js at least\n`);
    process.exit(1);
  }
  if (shots.length < 3) {
    process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
    process.exit(1);
  }
  for (const name of shots) {
    if (!IMAGE_NAME.test(name)) {
      process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
      process.exit(1);
    }
  }
  return { dashboardFiles, shots };
}

/** Write dossier.json last: the scorer rebuilds it from this /output and compares bytes. */
function writeDossier(out: string): string {
  const dossierPath = join(out, 'dossier.json');
  writeFileSync(dossierPath, buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
  return dossierPath;
}

// ---------------------------------------------------------------- the read-backs

/** Read the dossier back: it must be one JSON object with the screenshots and the text the judge reads. */
function verifyDossier(dossierPath: string): void {
  const dossier = JSON.parse(readFileSync(dossierPath, 'utf8')) as { images?: unknown[]; text?: string };
  if (!Array.isArray(dossier.images) || dossier.images.length < 3 || typeof dossier.text !== 'string' || dossier.text.length === 0) {
    process.stderr.write('token radar: dossier.json did not round-trip\n');
    process.exit(1);
  }
}

/** Read the board back and check it a second time, so a write fault is caught here, not by the gate. */
function verifyBoard(out: string, board: BoardRow[]): void {
  const written = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8')) as { rows?: unknown[] };
  if (!Array.isArray(written.rows) || written.rows.length !== board.length) {
    process.stderr.write('token radar: board.json did not round-trip\n');
    process.exit(1);
  }
}

// ---------------------------------------------------------------- the report and the run

/** The run's own report: what it scored, what model it ran, and what it wrote. */
function report(snapshot: Snapshot, board: BoardRow[], radar: ReturnType<typeof buildRadar>['radar'], out: string, assets: CopiedAssets): void {
  const top = board.slice(0, 3).map((r) => `#${r.rank} ${r.slug}`).join(', ');
  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: model ${radar.model_version}, base multiple ${radar.model.base_multiple} (live median ${radar.live_calibration.multiple_median.toFixed(3)}x TVL); top rows: ${top}\n` +
      `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${assets.dashboardFiles.length} files), ${join(out, 'screenshots')} (${assets.shots.length} images) and ${join(out, 'dossier.json')}\n`,
  );
}

const paths = runPaths();
const snapshot = loadSnapshot(paths.inputFile);
const { board, radar } = scoreSnapshot(snapshot);
writeBoardFiles(paths.out, board, radar);
const assets = copyDashboardAndShots(paths.out);
const dossierPath = writeDossier(paths.out);
verifyDossier(dossierPath);
verifyBoard(paths.out, board);
report(snapshot, board, radar, paths.out, assets);
