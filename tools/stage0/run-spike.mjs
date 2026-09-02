#!/usr/bin/env node
/**
 * Stage 0 GO/NO-GO gate runner.
 *   npm run spike
 * Prints the measured numbers and a verdict, and exits non-zero on NO-GO.
 */
import { runAll, FIXED_DT_MS } from './harness.mjs';
import { matterVersion, phaserVersion } from './matter.mjs';

const CRITERIA = [
  {
    id: 'drift',
    label: 'Resting stack drifts < 1px over 30s (shipping config, sleeping on)',
    read: (r) => `${r.restingDrift.driftPx.toFixed(6)} px`,
    pass: (r) => r.restingDrift.driftPx < 1,
  },
  {
    id: 'drift-awake',
    label: 'Resting stack drifts < 1px over 30s with sleeping DISABLED (honest solver test)',
    read: (r) =>
      `${r.restingDriftAwake.driftPx.toFixed(6)} px, max angle ${r.restingDriftAwake.maxAngleDriftRad.toExponential(2)} rad`,
    pass: (r) => r.restingDriftAwake.driftPx < 1,
  },
  {
    id: 'jitter',
    label: 'No jitter at rest (worst single-frame delta < 0.05px, sleeping disabled)',
    read: (r) => `${r.restingDriftAwake.worstFrameDeltaPx.toFixed(6)} px/frame`,
    pass: (r) => r.restingDriftAwake.worstFrameDeltaPx < 0.05,
  },
  {
    id: 'sleep',
    label: 'Bodies reliably report isSleeping (drives turn handover)',
    read: (r) =>
      `settles unprompted: ${r.sleepHandover.sleptBeforePoke}; re-sleeps after impulse at ${r.sleepHandover.sleepSeconds.toFixed(
        2
      )}s`,
    pass: (r) => r.sleepHandover.sleptBeforePoke && r.sleepHandover.reported,
  },
  {
    id: 'explosion',
    label: 'Stack responds to explosion and re-settles within 3s',
    read: (r) =>
      `moved ${r.explosion.movedPx.toFixed(1)} px, re-settled in ${r.explosion.resettleSeconds.toFixed(2)}s`,
    pass: (r) => r.explosion.anyMoved && r.explosion.resettleSeconds <= 3,
  },
  {
    id: 'tunnel',
    label: 'No tunnelling through thin platforms at max launch speed',
    read: (r) =>
      `${r.tunnelling.tunnels}/${r.tunnelling.shots} tunnelled at ${r.tunnelling.speed} px/frame through a ${r.tunnelling.platformThickness}px slab`,
    pass: (r) => r.tunnelling.tunnels === 0,
  },
  {
    id: 'tunnel-headroom',
    label: 'Impact-speed tunnelling threshold >= body min dimension (no CCD in Matter)',
    read: (r) =>
      r.tunnelThreshold.results
        .filter((x) => x.thickness === 24)
        .map((x) => `${x.body} vs 24px slab: safe to ${x.safeImpactSpeed} px/frame`)
        .join('; '),
    // Each body must survive impacts up to the shipping 18 px/frame clamp
    // against the 24px minimum authored terrain thickness.
    pass: (r) =>
      r.tunnelThreshold.results
        .filter((x) => x.thickness === 24)
        .every((x) => x.safeImpactSpeed >= 18),
  },
  {
    id: 'tunnel-mitigated',
    label: 'Zero tunnels with shipping mitigations (18 px/frame clamp, 24px min terrain)',
    read: (r) =>
      `${r.mitigatedTunnelling.tunnels}/${r.mitigatedTunnelling.shots} tunnelled (launch ${r.mitigatedTunnelling.launchSpeed} px/frame, long falls)`,
    pass: (r) => r.mitigatedTunnelling.tunnels === 0,
  },
  {
    id: 'landing',
    label: 'Rotation-locked throw lands where the ballistic predictor says',
    read: (r) => `worst error ${r.landing.worstErrorPx.toFixed(2)} px`,
    pass: (r) => r.landing.worstErrorPx < 8,
  },
  {
    id: 'determinism',
    label: 'Repeat runs are bit-identical (seeded tests possible)',
    read: (r) => (r.determinism.identical ? 'identical' : `diverged ${r.determinism.maxDeltaPx} px`),
    pass: (r) => r.determinism.identical,
  },
];

const report = runAll();

console.log('Stage 0 physics spike');
console.log(`  Phaser ${phaserVersion} / vendored matter-js ${matterVersion}`);
console.log(`  Fixed timestep ${FIXED_DT_MS.toFixed(4)} ms (1/60)`);
console.log('');

let allPass = true;
for (const c of CRITERIA) {
  const ok = c.pass(report);
  allPass &&= ok;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${c.label}`);
  console.log(`         measured: ${c.read(report)}`);
}

console.log('');
console.log(`VERDICT: ${allPass ? 'GO' : 'NO-GO'}`);

if (process.argv.includes('--json')) {
  console.log('\n' + JSON.stringify(report, null, 2));
}

process.exit(allPass ? 0 : 1);
