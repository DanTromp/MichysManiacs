#!/usr/bin/env node
/**
 * `node tools/falsify-mobile.mjs` — the Session 7 mutation harness.
 *
 * The standing verification rule: *"Every guard must be run against the code it was written
 * to catch and shown to fail — and that applies to the guard itself, not just the code under
 * test."* Milestone 1 produced twelve instruments that reported success while measuring the
 * wrong thing, and a green assertion that has never failed is decoration.
 *
 * So this applies one surgical edit at a time, runs the tests that are supposed to notice,
 * records whether they did, and puts the file back. Modelled on `tools/falsify-ai.mjs`
 * (Session 6) and `tools/falsify-treasure.mjs` (Session 5), including the clean-tree refusal.
 *
 * SCOPE. This covers the HEADLESS guards only — the layout arithmetic, the storage
 * abstraction and the pointer-ownership rule. The browser guards in `tools/verify-touch.mjs`
 * and `tools/verify-web-build.mjs` cannot be falsified from here, because each mutation
 * would need a fresh `npm run build:release` (about 40 s) plus a full three-viewport browser
 * run (several minutes). Those are falsified by hand and their observed failure output is
 * recorded in the session's PR body; three of them were caught ORGANICALLY during the
 * session, which is stronger evidence than a scripted mutation:
 *
 *   - `no console errors` caught a `TypeError: Illegal invocation` thrown by the first
 *     version of `src/platform/touchCancelGuard.ts`, whose Proxy passed itself as the
 *     receiver to native `TouchEvent` accessors;
 *   - `the lift released the SECOND pointer, not the first` caught the harness itself
 *     lifting the wrong finger, because CDP's `touchEnd` takes the points being RELEASED
 *     and not the points that remain;
 *   - `releasing off-canvas spends nothing` caught a fallback coordinate that was still on
 *     the canvas at 640x360, where the canvas fills the viewport exactly.
 *
 * Every mutation below is a REVERSION to the behaviour this session changed, not an
 * arbitrary break — so a passing run also proves the fixes are load-bearing rather than
 * cosmetic.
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
 * @property {Edit[]} edits
 * @property {string} why
 * @property {string[]} expect  test-name fragments that MUST fail
 * @property {string[]} suites  test files to run
 */

/** @type {Mutation[]} */
const MUTATIONS = [
  {
    id: 'touch rule: go back to a 44 px minimum measured in LOGICAL pixels',
    edits: [
      {
        file: 'src/config/tuning.ts',
        find: 'export const MIN_TARGET_LOGICAL_PX = TOUCH.minTargetCssPx / MIN_SUPPORTED_SCALE;',
        replace: 'export const MIN_TARGET_LOGICAL_PX = TOUCH.minTargetCssPx;',
      },
    ],
    why:
      'the exact confusion the rule exists to prevent — treating a logical canvas pixel as ' +
      'a CSS pixel, which passes every control at 44 logical px and ships 29 CSS px targets',
    expect: [
      '66 logical px is what 44 CSS px costs there',
      'every target is >= 44 CSS px at 16:9 small android',
    ],
    suites: ['tests/hudLayout.test.ts'],
  },
  {
    id: 'icon buttons: restore radius 17 and gap 8',
    edits: [
      { file: 'src/config/tuning.ts', find: '    radius: 21,\n    /**', replace: '    radius: 17,\n    /**' },
      { file: 'src/config/tuning.ts', find: '    gap: 24,\n    marginRight: 14,', replace: '    gap: 8,\n    marginRight: 14,' },
    ],
    why:
      'the shipped sound and menu buttons, whose padded target was 50 logical px = 33.3 CSS ' +
      'px on a 360-tall phone. With the gap restored too, the inflated targets also cover ' +
      "each other's art",
    expect: ["no target covers a neighbour's art"],
    suites: ['tests/hudLayout.test.ts'],
  },
  {
    id: 'DF-12: put the two full-width dead bands back',
    edits: [
      {
        file: 'src/ui/hudLayout.ts',
        find: 'export function pointOverHud(layout: HudLayout, x: number, y: number): boolean {',
        replace:
          'export function pointOverHud(layout: HudLayout, x: number, y: number): boolean {\n' +
          '  if (y < HUD.topBarHeight) return true;\n' +
          '  if (y > VIEW.height - HUD.bottomBarHeight) return true;',
      },
    ],
    why: 'restores the exact two comparisons that made a pirate behind either strip untappable',
    expect: [
      'releases the empty space the old bands claimed',
      'releases the empty strips of the old bottom band',
      'the pirate positions the old bands swallowed are now reachable',
    ],
    suites: ['tests/hudLayout.test.ts'],
  },
  {
    id: 'safe area: convert the inset without subtracting the letterbox',
    edits: [
      {
        file: 'src/ui/safeArea.ts',
        find: '    Math.max(0, (Math.max(0, value) - bar) / scale);',
        replace: '    Math.max(0, Math.max(0, value) / scale);',
      },
    ],
    why:
      'the plausible-looking arithmetic: divide the CSS inset by the scale and forget that ' +
      'the FIT letterbox already holds the notch. Indents the HUD by 65 logical px on an ' +
      'iPhone whose canvas never reaches the notch',
    expect: [
      'subtracts the letterbox before dividing by the scale',
      'a naive conversion would be wrong by a stated amount',
      'a tablet is width-bound, so a top inset survives in full',
    ],
    suites: ['tests/hudLayout.test.ts'],
  },
  {
    id: 'pirate tap box: back to 12 px of padding',
    edits: [
      {
        file: 'src/config/tuning.ts',
        find: '  (MIN_TARGET_LOGICAL_PX - UNIT.width) / 2\n);',
        replace: '  12\n);',
      },
    ],
    why:
      'restores the 44x54 tap box, which is 29.3 CSS px across on a 360-tall phone — a third ' +
      'of the rule, on the only pointer-only route to selecting a mate',
    expect: ['the pirate tap box meets the rule too'],
    suites: ['tests/hudLayout.test.ts'],
  },
  {
    id: 'menu rows: restore the 50 px pitch',
    edits: [
      { file: 'src/ui/menuLayout.ts', find: '  difficultyY: 212,', replace: '  difficultyY: 196,' },
      { file: 'src/ui/menuLayout.ts', find: '  arenaY: 278,', replace: '  arenaY: 246,' },
      { file: 'src/ui/menuLayout.ts', find: '  playY: 344,', replace: '  playY: 296,' },
      { file: 'src/ui/menuLayout.ts', find: '  howY: 410,', replace: '  howY: 346,' },
    ],
    why:
      'restores spacing tighter than one target, so a tap near the bottom of Play lands on ' +
      'How to play',
    expect: [
      'the menu rows are one target apart',
      'no menu row target covers the row above or below it',
    ],
    suites: ['tests/hudLayout.test.ts'],
  },
  {
    id: 'DF-10: sniff the protocol instead of probing the store',
    edits: [
      {
        file: 'src/platform/storage.ts',
        find: '  return isStorageUsable(raw) ? new WebStore(raw) : new MemoryStore();',
        replace: '  return raw ? new WebStore(raw) : new MemoryStore();',
      },
    ],
    why:
      'accepts any object that exists, which is what "typeof localStorage !== undefined" ' +
      'amounts to — including a store that throws on write and one that silently returns ' +
      'something other than what was written',
    expect: ['actually CONSULTS the probe, not just the existence of an object'],
    suites: ['tests/settings.test.ts'],
  },
  {
    id: 'DF-10: let a broken write throw at the call site',
    edits: [
      {
        file: 'src/platform/storage.ts',
        find:
          '  set(key: string, value: string): void {\n' +
          '    try {\n' +
          '      this.backing.setItem(key, value);\n' +
          '    } catch {\n' +
          '      /* full, blocked, or private mode — the game does not care */\n' +
          '    }\n' +
          '  }',
        replace:
          '  set(key: string, value: string): void {\n' +
          '    this.backing.setItem(key, value);\n' +
          '  }',
      },
    ],
    why: 'a quota error inside a settings click handler becomes an exception the player sees',
    expect: ['a write that fails at runtime does not throw at the call site'],
    suites: ['tests/settings.test.ts'],
  },
  {
    id: 'settings: throw away the whole record when one field is wrong',
    edits: [
      {
        file: 'src/config/settings.ts',
        find: "  if (typeof rec.muted === 'boolean') out.muted = rec.muted;",
        replace:
          "  if (typeof rec.muted !== 'boolean') return out;\n" +
          '  out.muted = rec.muted;',
      },
    ],
    why: 'one unrecognised field costs the player every other preference',
    expect: ['a field of the wrong type falls back per FIELD, not per record'],
    suites: ['tests/settings.test.ts'],
  },
  {
    id: 'DF-05: stop recording which finger owns the gesture',
    edits: [
      {
        file: 'src/input/intents.ts',
        find: '    if (!aim || aim.pointerId === null) return false;',
        replace: '    if (!aim) return false;\n    if (aim.pointerId === null) return false;\n    return false;',
      },
    ],
    why:
      'restores the pre-session behaviour, where the drag state was keyed to no pointer at ' +
      'all and any pointer could update or release it. Safe only while Phaser is configured ' +
      'for a single touch pointer, which is exactly the unstated assumption this closed',
    expect: [
      'a second finger pressing does not start a competing gesture',
      'a second finger moving does not drag the aim line',
      'a second finger LIFTING does not fire the first finger',
      'a second finger lifting cannot CANCEL the first finger',
    ],
    suites: ['tests/multitouch.test.ts'],
  },
  {
    id: 'DF-05: clear the aim before checking who owns it',
    edits: [
      {
        file: 'src/input/intents.ts',
        find:
          '    if (aim && this.isForeignPointer(at)) return \'ignored\';\n' +
          '    this.aim = null;',
        replace: '    this.aim = null;\n    if (aim && this.isForeignPointer(at)) return \'ignored\';',
      },
    ],
    why:
      'the subtle version of the same bug: ownership IS checked, but only after the gesture ' +
      'has already been thrown away, so a stray finger lifting still ends the real drag',
    expect: [
      'a second finger LIFTING does not fire the first finger',
      'a second finger lifting cannot CANCEL the first finger',
    ],
    suites: ['tests/multitouch.test.ts'],
  },
  {
    id: 'DF-05: keep the gate held after the owner releases',
    edits: [
      {
        file: 'src/input/pointerGate.ts',
        find: '    if (this.ownerId === pointerId) this.ownerId = null;',
        replace: '    void pointerId;',
      },
    ],
    why:
      'a gate that never lets go refuses every subsequent touch, and the game looks frozen ' +
      'while running perfectly — the failure mode `reset()` exists for',
    expect: ['a non-owner cannot release it'],
    suites: ['tests/multitouch.test.ts'],
  },
  {
    id: 'weapon bar: centre it on the stage and let the team bars fall where they may',
    edits: [
      {
        file: 'src/ui/hudLayout.ts',
        find:
          '  const teamBlockW = Math.max(\n' +
          '    teamBar.portraitRadius * 2,\n' +
          '    Math.min(\n' +
          '      teamNominalW,\n' +
          '      weaponTargetLeft - left - teamBar.marginX,\n' +
          '      right - weaponTargetRight - teamBar.marginX\n' +
          '    )\n' +
          '  );',
        replace: '  const teamBlockW = teamNominalW;',
      },
    ],
    why:
      'the version this session shipped first. Fine at zero insets and wrong the moment ' +
      'there are any: a 12 px inset each side moves both team blocks inward and the weapon ' +
      'bar not at all, and they overlap by 1 px. Found by the guard, not by eye',
    expect: ['no two elements are drawn on top of each other'],
    suites: ['tests/hudLayout.test.ts'],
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
 * Every mutation edits a source file and restores it in a `finally`. That restore is only
 * correct if the file started in the state the repository thinks it is in — so a tree that
 * is already modified when this begins makes every result meaningless, and worse, meaningless
 * in a way that LOOKS like a finding.
 *
 * Session 6 learned this the expensive way: a reviewer ran `falsify-ai.mjs` against a tree
 * left dirty by an interrupted run and got four apparent failures, none of them real, one of
 * which reached their report as a RED finding. An instrument that reports a false failure is
 * exactly as dangerous as one that reports a false success.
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
  const originals = new Map();
  for (const edit of m.edits) {
    const path = join(root, edit.file);
    if (!originals.has(path)) originals.set(path, readFileSync(path, 'utf8'));
  }

  let anchorMissing = null;
  for (const edit of m.edits) {
    const path = join(root, edit.file);
    // Normalised to LF before matching. The working tree is checked out with CRLF on
    // Windows, and an anchor written with `\n` silently fails to match — which this harness
    // reports as "anchor not found", i.e. as a failure of the guard rather than of the
    // harness. Restoring writes the ORIGINAL bytes back, so the line endings survive.
    const current = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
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
    result = run(['vitest', 'run', ...m.suites, '--reporter=verbose']);
  } finally {
    for (const [path, text] of originals) writeFileSync(path, text, 'utf8');
  }

  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  // Which tests actually failed, BY NAME. Matching the whole output would count a test
  // merely named in a summary line, which is the class of instrument defect this exists to
  // prevent. A TypeScript error also counts, because a mutation that will not compile has
  // still been caught — but it is reported separately so it cannot be mistaken for a guard.
  const failedNames = output
    .split('\n')
    .filter((line) => /^\s*[x×]\s/u.test(line))
    .join('\n');
  const missed = m.expect.filter((name) => !failedNames.includes(name));
  const anyFailed = failedNames.length > 0 || result.status !== 0;

  if (!anyFailed) {
    console.error(
      `FAIL  ${m.id}\n      nothing failed. The guard does not catch what it claims to.`
    );
    failures++;
    report.push({ id: m.id, ok: false, note: 'suite stayed green' });
    continue;
  }
  if (missed.length > 0) {
    console.error(
      `FAIL  ${m.id}\n      the suite failed, but the named guards did not:\n` +
        missed.map((x) => `        - ${x}`).join('\n') +
        `\n      what did fail:\n${failedNames || '        (nothing named; non-zero exit only)'}`
    );
    failures++;
    report.push({ id: m.id, ok: false, note: `named guard did not fail: ${missed.join(', ')}` });
    continue;
  }

  console.log(`PASS  ${m.id}\n      ${m.why}\n      -> caught by:`);
  for (const name of m.expect) console.log(`         ${name}`);
  report.push({ id: m.id, ok: true, note: `${m.expect.length} guard(s) failed as intended` });
}

console.log('');
console.log('─'.repeat(78));
for (const r of report) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.id}\n        ${r.note}`);
console.log('─'.repeat(78));
console.log(
  `${report.length} mutations, ${report.length - failures} caught, ${failures} not caught`
);
console.log(`FALSIFICATION: ${failures === 0 ? 'PASS' : 'FAIL'}`);
process.exitCode = failures === 0 ? 0 : 1;
