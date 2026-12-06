// The Clockwork Attic — entrypoint (Node 22+, standard library only).
//
// The game lives in game/ beside this file: plain static files (index.html plus
// its ES modules) that a desktop browser opens offline, no libraries, no network
// requests. This program stages a hand-in copy of it under /output (or
// $MAKEFUN_OUTPUT_DIR when set, for local runs) and writes /output/dossier.json,
// the machine-readable summary the judge reads, using the vendored make.fun
// library. It does not play the game; it only assembles the submission
// directory and lets the library check the scorer's caps while doing so.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//   node serve.ts   # then open http://localhost:8080 to play it locally

import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

// Where the game and its screenshots live, and where the hand-in goes.
const repoRoot = dirname(fileURLToPath(import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The scorer's caps for this bounty (from the kit's reference/gate.json):
// at most 4 screenshots of 256 KiB each, at most 993 files / 48 MiB under game/,
// paths under game/ at most 1000 bytes, and the dossier text capped at 160 KiB.
function scorerCaps(): DossierCaps {
  return {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  };
}

// Copy a tree of plain files and directories, byte for byte, creating
// directories as needed. Anything that is not a plain file or directory is
// refused loudly: the hand-in holds plain files only.
function copyTree(source: string, target: string): void {
  const stat = lstatSync(source);
  if (stat.isDirectory()) {
    mkdirSync(target, { recursive: true });
    for (const name of readdirSync(source)) {
      copyTree(join(source, name), join(target, name));
    }
    return;
  }
  if (stat.isFile()) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(source));
    return;
  }
  throw new Error(`copyTree: ${source} is not a plain file or directory`);
}

// Stage the hand-in: the game tree, then the screenshots. The screenshots
// folder is always present in the output even when the repo has none, so the
// library sees the same layout either way.
function stage(): void {
  mkdirSync(outputDir, { recursive: true });
  copyTree(join(repoRoot, 'game'), join(outputDir, 'game'));
  const shots = join(repoRoot, 'screenshots');
  const shotsOut = join(outputDir, 'screenshots');
  if (existsSync(shots)) copyTree(shots, shotsOut);
  else mkdirSync(shotsOut, { recursive: true });
}

// Build the dossier from the staged output and write it. When the library
// refuses the entry (a cap broken: too many or too large screenshots, game/
// too big, a path too long), say so plainly and stop with exit code 1 — the
// grader keeps a run's output, so a local run is where this is read, not a
// submit. Any other error is a real bug and propagates.
function writeDossier(): void {
  let dossier: Uint8Array;
  try {
    dossier = buildDossier(outputDir, scorerCaps());
  } catch (err) {
    if (!(err instanceof DossierError)) throw err;
    console.error(`main.ts: no dossier.json written — the entry was refused: ${err.message}`);
    console.error('main.ts: check the caps above (screenshots, game/ size and file count, path lengths), fix the entry, then run again.');
    process.exitCode = 1;
    return;
  }
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
}

stage();
writeDossier();
