// Token launch radar: a program/v1 entry for make.fun's token-radar-01 bounty (Node 22,
// standard library only, nothing installed, no network).
//
// It reads the sealed DefiLlama snapshot from /input/snapshot.json (or --input <file|dir>),
// classifies every protocol with the model in lib/model.ts, ranks the ones still waiting on a
// token by implied value, and writes the handover into /output:
//   board.json    the ranked board the gate reads
//   data.js       the same board, with the model's workings, for the dashboard to render
//   dashboard/    this repository's static page, copied across
//   screenshots/  this repository's three screenshots of it, copied across
//   dossier.json  the judge's summary of the dashboard, written last with the vendored library
//
// The board is validated before anything is written: a board the gate would refuse fails the
// run here, where the refusal can still be read. Two runs write the same bytes, because the
// model reads only the snapshot (its ages are measured against the snapshot's own as_of date).
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, dataScript, parseSnapshot, validateBoard } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The dossier's text cap, and the caps the gate holds screenshots and the dashboard to. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value of --name <value> or --name=<value> among the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const outDir = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, data } = buildRadar(snapshot);
const issue = validateBoard(board, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(data));

/** Copy a directory tree of plain files into the output, refusing any name the dossier refuses. */
function copyTree(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  const copied: string[] = [];
  const walk = (rel: string): void => {
    for (const name of readdirSync(join(from, rel)).sort()) {
      if (name.startsWith('.')) continue;
      const relPath = rel === '' ? name : `${rel}/${name}`;
      const src = join(from, relPath);
      if (statSync(src).isDirectory()) {
        walk(relPath);
        continue;
      }
      if (!PLAIN_NAME.test(name)) fail(`${relPath}: a file's name is letters, digits and . _ -, 1 to 128 characters`);
      mkdirSync(join(to, rel), { recursive: true });
      copyFileSync(src, join(to, relPath));
      copied.push(relPath);
    }
  };
  walk('');
  return copied;
}

const pageFiles = copyTree(join(here, 'dashboard'), join(outDir, 'dashboard'));
for (const needed of ['index.html']) {
  if (!pageFiles.includes(needed)) fail(`dashboard/ holds no ${needed}: the page is what the judge reads`);
}
if (!pageFiles.some((f) => f.endsWith('.css'))) fail('dashboard/ holds no .css file');
if (!pageFiles.some((f) => f.endsWith('.js'))) fail('dashboard/ holds no .js file');

const shots = copyTree(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  fail(`screenshots/ holds ${shots.length} images: hand in 3 or 4 (the board, a detail view, a filtered view)`);
}

// The dossier goes last: the scorer rebuilds it from this same output and compares bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols read, ${data.counts.live} already live, ${data.counts.products} products set aside, ${board.length} pre-token candidates ranked (all ${snapshot.watchlist.length} of the watchlist covered)\n` +
    `token radar: wrote board.json (${board.length} rows), data.js, dashboard/ (${pageFiles.length} files), screenshots/ (${shots.length} images) and dossier.json in ${outDir}\n`,
);
