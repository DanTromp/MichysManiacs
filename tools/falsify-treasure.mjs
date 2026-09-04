#!/usr/bin/env node
/**
 * Session 5 falsification harness.
 *
 * The execution contract's standing verification rule: every guard must be run against the
 * code it was written to catch and SHOWN TO FAIL. This applies the mutation, runs only the
 * guard that targets it, records the observed failure, and restores the file — so the
 * evidence in the PR is output this script printed rather than a claim somebody made.
 *
 * It fails loudly if a mutation does NOT break its guard, because a guard that survives the
 * defect it exists to catch is not evidence of anything.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();

/** @type {{name: string, file: string, find: string, replace: string, spec: string, test: string}[]} */
const MUTATIONS = [
  {
    name: 'the Cherry Bomb may never be a treasure reward',
    file: 'src/config/tuning.ts',
    find: "    { weapon: 'dynamite', amount: 2, cap: 5, weight: 3 },",
    replace:
      "    { weapon: 'cherryBomb', amount: 2, cap: 5, weight: 3 },\n" +
      "    { weapon: 'dynamite', amount: 2, cap: 5, weight: 3 },",
    spec: 'tests/treasure.test.ts',
    test: 'the shipped table is safe',
  },
  {
    name: 'a chest cannot be taken during its own announcement',
    file: 'src/game/simulation.ts',
    find: "      framesUntilAvailable: TREASURE.announceFrames,",
    replace: "      framesUntilAvailable: 1,",
    spec: 'tests/treasure.test.ts',
    test: 'becomes collectible after exactly the configured number of frames',
  },
  {
    name: 'collection is atomic',
    file: 'src/game/simulation.ts',
    find: "    this.treasure = null;\n    this.treasureCollections++;",
    replace: "    this.treasureCollections++;",
    spec: 'tests/treasure.test.ts',
    test: 'is atomic: a second overlapping pirate collects nothing',
  },
  {
    name: 'awards are clamped to the per-weapon cap',
    file: 'src/game/treasure.ts',
    find: "      return { weapon: option.weapon, amount: Math.min(option.amount, option.cap - held), cap: option.cap };",
    replace: "      return { weapon: option.weapon, amount: option.amount, cap: option.cap };",
    spec: 'tests/treasure.test.ts',
    test: 'respects the per-weapon cap and never exceeds it',
  },
  {
    name: 'a chest may not perch on the lip of a slab',
    file: 'src/game/treasure.ts',
    find: "    test: (at, { arena }) => treasureFooting(at, arena) >= TREASURE.minFootingPx,",
    replace: "    test: () => true,",
    spec: 'tests/treasure.test.ts',
    test: 'rejects a spot on the lip of a slab, by name',
  },
  {
    name: 'a chest must be reachable by both crews',
    file: 'src/game/treasure.ts',
    find: "      let alive = 0;",
    replace: "      if (crews) return true;\n      let alive = 0;",
    spec: 'tests/treasure.test.ts',
    test: 'rejects a spot only one crew can reach, by name',
  },
  {
    name: 'a chest may not be buried in terrain',
    file: 'src/game/treasure.ts',
    find: "        if (boxesOverlap(box, slabBox)) return false;\n      }\n      return true;\n    },\n  },\n  {\n    id: 'restsOnTerrain',",
    replace:
      "        if (boxesOverlap(box, slabBox) && false) return false;\n      }\n      return true;\n    },\n  },\n  {\n    id: 'restsOnTerrain',",
    spec: 'tests/treasure.test.ts',
    test: 'rejects a spot buried inside terrain, by name',
  },
  {
    name: 'the drop turn and place come from the seed',
    file: 'src/game/simulation.ts',
    find: "    this.treasureDropTurn = this.treasureRng.int(TREASURE.firstTurn, TREASURE.lastTurn);",
    replace: "    this.treasureDropTurn = TREASURE.firstTurn;",
    spec: 'tests/treasure.test.ts',
    test: 'does not spawn mechanically on a fixed turn',
  },
  {
    name: 'the post-match summary records treasure',
    file: 'src/game/summary.ts',
    find: "        if (event.stage === 'announced') this.treasureDropped++;",
    replace: "        if (false) this.treasureDropped++;",
    spec: 'tests/treasure.test.ts',
    test: 'records the drop, the collection, the crew and the rounds awarded',
  },
  {
    name: 'the AI will not stand in the enemy guns for a chest',
    file: 'src/game/ai.ts',
    find: "      if (dist(at, foe.body.position) <= cfg.enemyReachPx) return 0;",
    replace: "      if (dist(at, foe.body.position) <= -1) return 0;",
    spec: 'tests/ai.test.ts',
    test: 'refuses to stand in the enemy guns for a chest',
  },
  {
    name: 'the AI ignores a chest it cannot use',
    file: 'src/game/ai.ts',
    find: "    const value = board.treasureValue;\n    if (value <= 0) return 0;",
    replace: "    const value = Math.max(0.5, board.treasureValue);",
    spec: 'tests/ai.test.ts',
    test: 'is worth nothing when every rewardable weapon is already at its cap',
  },
  {
    name: 'the AI cannot see a chest that is still being announced',
    file: 'src/game/ai.ts',
    find: "    const chest = sim.treasureIsCollectible ? sim.activeTreasure : null;",
    replace: "    const chest = sim.activeTreasure;",
    spec: 'tests/ai.test.ts',
    test: 'cannot see a chest that is still being announced',
  },
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Multi-line anchors must survive CRLF checkouts, so match `\n` as `\r?\n`. */
const anchorRe = (s) => new RegExp(escapeRe(s).replace(/\n/g, '\\r?\\n'), 'g');

let broken = 0;
const notFalsified = [];

for (const m of MUTATIONS) {
  const file = path.join(root, m.file);
  const original = readFileSync(file, 'utf8');
  const matches = original.match(anchorRe(m.find));
  const count = matches ? matches.length : 0;
  if (count !== 1) {
    console.error(`\n!! ${m.name}: anchor matched ${count} times in ${m.file}, expected 1`);
    notFalsified.push(m.name);
    continue;
  }

  writeFileSync(file, original.replace(anchorRe(m.find), () => m.replace));
  let output = '';
  let failed = false;
  try {
    // `execSync` with a shell string, because `execFileSync('npx.cmd', ...)` on Windows
    // returns an error object with empty stdout/stderr — which would have left this
    // harness reporting "shown to fail" with no observed output to show, i.e. exactly the
    // kind of evidence-free green the rule it serves exists to prevent.
    execSync(`npx vitest run ${m.spec} -t "${m.test}"`, {
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (err) {
    failed = true;
    output = `${err.stdout ?? ''}${err.stderr ?? ''}`;
  } finally {
    writeFileSync(file, original);
  }

  console.log(`\n${'='.repeat(78)}`);
  console.log(`GUARD: ${m.name}`);
  console.log(`MUTATION: ${m.file}`);
  console.log(`   -  ${m.find.split('\n')[0].trim()}`);
  console.log(`   +  ${m.replace.split('\n')[0].trim()}`);
  if (failed) {
    broken++;
    const lines = output.split(/\r?\n/);
    // Prefer the assertion itself; fall back to the test-name line, then to the tail.
    let start = lines.findIndex((l) => /AssertionError|Error:/.test(l));
    if (start < 0) start = lines.findIndex((l) => l.includes('Failed Tests'));
    if (start < 0) start = Math.max(0, lines.length - 16);
    const slice = lines
      .slice(Math.max(0, start - 2), Math.max(0, start - 2) + 12)
      .filter((l) => l.trim() && !/^\s*$/.test(l));
    console.log('OBSERVED FAILURE:');
    for (const l of slice) console.log(`   ${l.trimEnd()}`);
  } else {
    console.log('!! GUARD DID NOT FAIL — it does not catch the defect it targets.');
    notFalsified.push(m.name);
  }
}

console.log(`\n${'='.repeat(78)}`);
console.log(`${broken} / ${MUTATIONS.length} guards shown failing against the code they target.`);
if (notFalsified.length > 0) {
  console.error('\nNOT FALSIFIED:');
  for (const n of notFalsified) console.error(`  - ${n}`);
  process.exitCode = 1;
}
