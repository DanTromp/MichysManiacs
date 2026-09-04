#!/usr/bin/env node
/**
 * `node tools/falsify-ai.mjs` — the Session 6 mutation harness.
 *
 * The standing verification rule: *"Every guard must be run against the code it was written
 * to catch and shown to fail — and that applies to the guard itself, not just the code
 * under test."* Milestone 1 produced twelve instruments that reported success while
 * measuring the wrong thing, and a green assertion that has never failed is decoration.
 *
 * So this applies one surgical edit at a time, runs the tests that are supposed to notice,
 * records whether they did, and puts the file back. Modelled on
 * `tools/falsify-treasure.mjs`, which did the same job for Session 5.
 *
 * Every mutation below is a REVERSION to the behaviour Session 6 changed, not an arbitrary
 * break — so a passing run also proves the fixes are load-bearing rather than cosmetic.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @typedef {object} Edit
 * @property {string} file
 * @property {string} find
 * @property {string} replace
 *
 * @typedef {object} Mutation
 * @property {string} id
 * @property {Edit[]} edits   applied together — see the note on redundant incentives
 * @property {string} why    what the mutation restores or breaks
 * @property {string[]} expect  test name fragments that MUST fail
 */

/**
 * WHY SOME MUTATIONS EDIT MORE THAN ONE LINE.
 *
 * A guard is about a BEHAVIOUR, and several behaviours here are held up by more than one
 * incentive. "Finish the wounded pirate rather than chip the healthy one" is carried by
 * `AI.score.foeKill` for a blast weapon and by `AI.boulder.dropKillBonus` for the stone;
 * removing one leaves the other, the behaviour survives, and the guard correctly stays
 * green. Reporting that as "the guard does not work" would be the wrong conclusion — so a
 * mutation removes the whole mechanism, and the fact that it is redundant is written down.
 *
 * @type {Mutation[]}
 */
const MUTATIONS = [
  {
    id: 'DF-22: make the predictor blind to bodies again',
    edits: [
      {
        file: 'src/core/ballistics.ts',
        find: '  const armed: boolean[] = boxes.map(',
        replace: '  if (boxes.length >= 0) return null;\n  const armed: boolean[] = boxes.map(',
      },
    ],
    why: 'removes the shared correction entirely — every consumer goes back to believing the raw aim line',
    expect: [
      'the landing the AI plans is where the pirate actually ends up',
      'behind a barrel the CORRECTED landing',
    ],
  },
  {
    id: 'DF-23: pay only for closing distance again',
    edits: [
      {
        file: 'src/game/ai.ts',
        find: 'score += (Math.abs(d0 - ideal) - Math.abs(d - ideal)) * m.approach;',
        replace: 'score += (d0 - d) * m.approach;',
      },
    ],
    why: 'restores the term that made retreating arithmetically impossible',
    expect: ['backs away from an enemy too close'],
  },
  {
    id: 'DF-23: remove the blocked line-of-fire penalty',
    edits: [
      {
        file: 'src/config/tuning.ts',
        find: 'blockedLinePenalty: 14,',
        replace: 'blockedLinePenalty: 0,',
      },
    ],
    why: 'restores the state where standing on the roof the enemy shelters under looks like good high ground',
    expect: ['prefers open ground to a platform'],
  },
  {
    id: 'DF-23: never grow impatient',
    edits: [
      { file: 'src/config/tuning.ts', find: 'patienceTurns: 3,', replace: 'patienceTurns: 100000,' },
    ],
    why: 'a crew that never notices it is achieving nothing keeps its 260px stand-off for ever',
    expect: ['grows impatient after dead turns'],
  },
  {
    id: 'DF-23: hold position unless a move gains the full margin',
    redundant: true,
    edits: [
      {
        file: 'src/config/tuning.ts',
        find: 'minGainWhenStuck: 0.5,',
        replace: 'minGainWhenStuck: 4.0,',
      },
    ],
    why:
      'DECLARED REDUNDANT, and checked as such. Removing this bar alone breaks nothing, because ' +
      'the line-of-fire penalty, the signed approach term and the impatient move grid each ' +
      'independently resolve the stalemates it was written for. It is kept as defence in ' +
      'depth against seeds none of those three happen to cover, and it is recorded here so ' +
      'the redundancy is a measured claim rather than an assumption. If this ever starts ' +
      'failing a guard, promote it out of this list.',
    expect: [],
  },
  {
    id: 'DF-23: never break a deadlock',
    edits: [
      { file: 'src/config/tuning.ts', find: 'deadlockTurns: 6,', replace: 'deadlockTurns: 100000,' },
    ],
    why: 'a crew that never gives up on improving its position repeats the same dead turn for ever; measured, `treasure-two-sisters-9` goes back to the 80-turn cap',
    expect: [
      'gives up on improving its position',
      'two-sisters / treasure-two-sisters-9',
    ],
  },
  {
    id: 'DF-27: stop probing whether a landing can actually fight',
    edits: [
      { file: 'src/config/tuning.ts', find: 'attackReachBonus: 56,', replace: 'attackReachBonus: 0,' },
    ],
    why: 'leaves a deadlocked crew inferring position from distance alone, which on broken terrain ranks the platform it can shoot from below the stone it cannot',
    expect: [
      'bench-normal-easy-0',
      'is worth enough to overrule the distance terms',
    ],
  },
  {
    id: 'DF-24: price every round flat again',
    edits: [
      {
        file: 'src/game/ai.ts',
        find: '    void team;',
        replace: '    void team;\n    return AI.score.ammoCost;',
      },
    ],
    why: 'restores the flat `AI.score.ammoCost` DF-24 names',
    expect: [
      'prices the last stick above the third',
      'prices a round more cheaply once a chest',
      'barely charges for the round that finishes somebody',
      'charges MORE than the base cost',
      'spends a topped-up locker',
    ],
  },
  {
    id: 'friendly fire: make killing your own crew free',
    edits: [{ file: 'src/config/tuning.ts', find: 'selfKill: 120,', replace: 'selfKill: 0,' }],
    why: 'the friendly-fire principle is a protected foundation; the guard must notice if it goes',
    expect: ['will not buy a kill with one of its own'],
  },
  {
    id: 'boulder: forget that the drop is the weapon',
    edits: [{ file: 'src/config/tuning.ts', find: 'rollReachPx: 130,', replace: 'rollReachPx: 1,' }],
    why: 'the corridor walk finds nobody, so a drowning is never credited',
    expect: ['prefers the shot that puts him in the sea'],
  },
  {
    id: 'dynamite: remove all three legs of the rest-landing gate',
    edits: [
      {
        file: 'src/config/tuning.ts',
        find: 'minEdgeClearancePx: 150,',
        replace: 'minEdgeClearancePx: 0,',
      },
      { file: 'src/config/tuning.ts', find: 'minEdgeBehindPx: 40,', replace: 'minEdgeBehindPx: 0,' },
      { file: 'src/config/tuning.ts', find: 'maxImpactSpeed: 9,', replace: 'maxImpactSpeed: 10000,' },
    ],
    why: 'the gate is what keeps the weapon to landings whose drift was measured; ungated, 48 of 54 perch landings are credited instead of 0',
    expect: ['will not use a stick where there is nowhere'],
  },
  {
    id: 'footing: let it land on the lip',
    edits: [{ file: 'src/config/tuning.ts', find: 'minFootingPx: 26,', replace: 'minFootingPx: 0,' }],
    why: 'the hard floor is what stops a landing on the last few pixels of a stepping stone',
    expect: ['never plans a landing on the lip'],
  },
  {
    id: 'lethal: remove the whole premium on killing',
    edits: [
      { file: 'src/config/tuning.ts', find: 'foeKill: 34,', replace: 'foeKill: 0,' },
      { file: 'src/config/tuning.ts', find: 'dropKillBonus: 30,', replace: 'dropKillBonus: 0,' },
    ],
    why: 'both incentives together, because either one alone still carries the behaviour: finishing a 3 HP pirate is then worth 3 points, below chipping a healthy one for 11.2',
    expect: ['takes the shot that finishes him'],
  },
];

function run(args) {
  return spawnSync('npx', args, {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
      maxBuffer: 64 * 1024 * 1024,
  });
}

/**
 * REFUSE TO RUN ON A DIRTY TREE.
 *
 * Every mutation here edits a source file and restores it in a `finally`. That restore is
 * only correct if the file started in the state the repository thinks it is in — so a tree
 * that is already modified when this begins makes every result meaningless, and worse, it
 * makes them meaningless in a way that LOOKS like a finding.
 *
 * This is not hypothetical. A fresh reviewer ran this harness against a tree left dirty by
 * an interrupted earlier run and got two "anchor not found" skips, a violated redundancy
 * claim and a missed guard — four apparent failures, none of them real. They correctly
 * re-ran it clean and got 12 of 12, but the first result had already been written up as a
 * RED finding against the session.
 *
 * An instrument that reports a false failure is exactly as dangerous as one that reports a
 * false success, and this project has a long file on the second kind. So: check, and say so.
 */
function assertCleanTree() {
    const paths = [...new Set(MUTATIONS.flatMap((m) => m.edits.map((e) => e.file)))];
    const status = spawnSync('git', ['status', '--porcelain', '--', ...paths], {
      cwd: root,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    if (status.status !== 0) {
      console.error('Could not run `git status`; refusing to mutate files blind.');
      process.exit(1);
    }
    const dirty = (status.stdout ?? '').trim();
    if (dirty.length > 0) {
      console.error(
        'REFUSING TO RUN: the files this harness mutates are already modified.\n\n' +
          dirty +
          '\n\nEvery mutation below edits one of these and restores it afterwards, which is only\n' +
          'meaningful from a clean starting point. Commit or stash first, then re-run.\n'
      );
      process.exit(1);
    }
}

assertCleanTree();

let failures = 0;
const report = [];

for (const m of MUTATIONS) {
  /** @type {Map<string, string>} */
  const originals = new Map();
  for (const edit of m.edits) {
    const path = join(root, edit.file);
    if (!originals.has(path)) originals.set(path, readFileSync(path, 'utf8'));
  }

  let anchorMissing = null;
  for (const edit of m.edits) {
    const path = join(root, edit.file);
    const current = readFileSync(path, 'utf8');
    if (!current.includes(edit.find)) {
      anchorMissing = `${edit.file}: ${JSON.stringify(edit.find.slice(0, 70))}`;
      break;
    }
    writeFileSync(path, current.replace(edit.find, edit.replace), 'utf8');
  }

  if (anchorMissing) {
    for (const [path, text] of originals) writeFileSync(path, text, 'utf8');
    console.error(`SKIP  ${m.id}\n      anchor not found in ${anchorMissing}`);
    failures++;
    report.push({ id: m.id, ok: false, note: 'anchor not found' });
    continue;
  }

  let result;
  try {
    result = run(['vitest', 'run', 'tests/ai-scenarios.test.ts', '--reporter=verbose']);
  } finally {
    for (const [path, text] of originals) writeFileSync(path, text, 'utf8');
  }

  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  // Which tests actually failed, by name. The verbose reporter marks a failure with a
  // multiplication sign; matching on the whole output instead would count a test that is
  // merely NAMED in a summary line as having failed, which is precisely the class of
  // instrument defect this harness exists to prevent.
  const failedNames = output
    .split('\n')
    .filter((line) => /^\s*[x×]\s/u.test(line))
    .join('\n');
  const missed = m.expect.filter((name) => !failedNames.includes(name));
  const anyFailed = failedNames.length > 0 || result.status !== 0;

  // A REDUNDANCY CLAIM is the opposite assertion: this edit is expected to break nothing,
  // because the behaviour is carried elsewhere too. Stating it here makes it a measured
  // fact rather than an assumption, and it fails loudly the day it stops being true.
  if (m.redundant) {
    if (anyFailed) {
      console.error(
        `FAIL  ${m.id}\n      declared redundant, but removing it DID break a guard:\n` +
          failedNames
      );
      failures++;
      report.push({ id: m.id, ok: false, note: 'declared redundant but is load-bearing' });
    } else {
      console.log(`PASS  ${m.id}\n      ${m.why}\n      -> suite stayed green, as claimed`);
      report.push({ id: m.id, ok: true, note: 'redundancy confirmed — suite stayed green' });
    }
    continue;
  }

  if (!anyFailed) {
    console.error(`FAIL  ${m.id}\n      nothing failed. The guard does not catch what it claims to.`);
    failures++;
    report.push({ id: m.id, ok: false, note: 'suite stayed green' });
    continue;
  }
  if (missed.length > 0) {
    console.error(
      `FAIL  ${m.id}\n      the suite failed, but the named guards did not:\n` +
        missed.map((x) => `        - ${x}`).join('\n')
    );
    failures++;
    report.push({ id: m.id, ok: false, note: `named guard did not fail: ${missed.join(', ')}` });
    continue;
  }
  const failedLine = output.match(/Tests\s+(\d+)\s+failed[^\n]*/)?.[0] ?? 'tests failed';
  console.log(`PASS  ${m.id}\n      ${m.why}\n      -> ${failedLine.trim()}`);
  report.push({ id: m.id, ok: true, note: failedLine.trim() });
}

console.log('\n--- SUMMARY ---');
for (const r of report) console.log(`${r.ok ? 'caught  ' : 'MISSED  '}${r.id}  (${r.note})`);
if (failures > 0) {
  console.error(`\n${failures} mutation(s) were not caught. Those guards are not yet evidence.\n`);
  process.exitCode = 1;
} else {
  console.log(`\nAll ${MUTATIONS.length} mutations were caught.\n`);
}
