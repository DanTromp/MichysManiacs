/**
 * THE TOUCH-TARGET AND LAYOUT RULE, measured.
 *
 * These are arithmetic tests, and they are deliberately arithmetic: `npm test` never
 * mounts Phaser, never rasterises a frame and never dispatches a pointer, so nothing here
 * is evidence that a button can be tapped. That evidence is in `tools/verify-touch.mjs`
 * and `tools/verify-web-build.mjs`, which dispatch real touches at real viewports.
 *
 * What these CAN do, and what a browser check cannot do cheaply, is check every control at
 * every supported viewport in a few milliseconds and fail with the exact number.
 *
 * On the standing rule about assertions between two constants: the threshold here is
 * `MIN_TARGET_LOGICAL_PX`, which is DERIVED from `TOUCH.minTargetCssPx` and the smallest
 * supported viewport, and the measured values are derived from `HUD` through
 * `computeHudLayout`. The two sides move independently — shrink a button in `HUD` and the
 * measured side drops while the threshold stays put. The first test below pins the
 * derivation itself against hand-worked device arithmetic, so the threshold cannot quietly
 * become something that everything passes.
 */

import { describe, expect, it } from 'vitest';
import {
  HUD,
  MIN_SUPPORTED_SCALE,
  MIN_TARGET_LOGICAL_PX,
  TAP_SELECT_PADDING_PX,
  TOUCH,
  UNIT,
  VIEW,
  WEAPON_ORDER,
} from '../src/config/tuning';
import {
  computeHudLayout,
  pointOverHud,
  rectsOverlap,
  targetRadius,
  targetSize,
  type HudLayout,
} from '../src/ui/hudLayout';
import { fitMetrics, insetsToLogical, NO_INSETS } from '../src/ui/safeArea';
import { MENU_ROWS, MENU_ROW_HEIGHTS, MENU_ROW_PITCH } from '../src/ui/menuLayout';

/** The landscape matrix the gate names, in CSS pixels. */
const VIEWPORTS = [
  { name: '16:9 small android', width: 640, height: 360 },
  { name: '18.5:9 android', width: 740, height: 360 },
  { name: '20:9 android', width: 800, height: 360 },
  { name: '19.5:9 iphone', width: 844, height: 390 },
  { name: '19.5:9 iphone pro', width: 852, height: 393 },
  { name: '19.5:9 iphone max', width: 932, height: 430 },
  { name: '4:3 ipad', width: 1024, height: 768 },
  { name: '4:3 ipad air', width: 1180, height: 820 },
  { name: '4:3 ipad pro', width: 1366, height: 1024 },
  { name: 'desktop', width: 1200, height: 760 },
];

const scaleFor = (w: number, h: number): number =>
  Math.min(w / VIEW.width, h / VIEW.height);

describe('the derivation the whole rule rests on', () => {
  it('the smallest supported viewport is the one that binds', () => {
    // Every phone in the matrix is HEIGHT-bound and every tablet is width-bound, so the
    // worst case is the shortest landscape shape rather than the narrowest.
    const worst = Math.min(...VIEWPORTS.map((v) => scaleFor(v.width, v.height)));
    expect(worst).toBeCloseTo(MIN_SUPPORTED_SCALE, 6);
    expect(MIN_SUPPORTED_SCALE).toBeCloseTo(360 / 540, 6);
  });

  it('66 logical px is what 44 CSS px costs there', () => {
    expect(MIN_TARGET_LOGICAL_PX).toBeCloseTo(66, 6);
    // The round trip, stated the other way: a 66 px control measured on the device.
    expect(MIN_TARGET_LOGICAL_PX * MIN_SUPPORTED_SCALE).toBeCloseTo(TOUCH.minTargetCssPx, 6);
  });

  it('the pre-session geometry FAILED this rule, so the rule is not vacuous', () => {
    // The sizes this session inherited, with the padding the kit already applied. If these
    // passed, the rule would be measuring nothing.
    const before = {
      'icon button': 17 * 2 + HUD.hitPaddingPx * 2,
      'end turn pill': 34 + HUD.hitPaddingPx * 2,
      'cancel pill': 34 + HUD.hitPaddingPx * 2,
      'pirate tap box': UNIT.width + 12 * 2,
    };
    for (const [what, logical] of Object.entries(before)) {
      const css = logical * MIN_SUPPORTED_SCALE;
      expect(css, `${what} was ${css.toFixed(1)} CSS px`).toBeLessThan(TOUCH.minTargetCssPx);
    }
  });
});

describe('every interactive target meets the rule', () => {
  const layouts: { label: string; layout: HudLayout }[] = [
    { label: 'no insets', layout: computeHudLayout() },
    {
      label: 'notched phone',
      layout: computeHudLayout({
        insets: { top: 0, right: 12, bottom: 26.4, left: 12 },
        minimapHeight: 88.67,
      }),
    },
    { label: 'cancel hidden', layout: computeHudLayout({ cancelVisible: false }) },
  ];

  for (const { label, layout } of layouts) {
    const interactive = layout.elements.filter((e) => e.interactive);

    it(`[${label}] a meaningful number of controls were actually measured`, () => {
      // A population floor. An empty layout passes every assertion below it.
      expect(interactive.length).toBeGreaterThanOrEqual(WEAPON_ORDER.length + 4);
    });

    for (const viewport of VIEWPORTS) {
      it(`[${label}] every target is >= ${TOUCH.minTargetCssPx} CSS px at ${viewport.name}`, () => {
        const scale = scaleFor(viewport.width, viewport.height);
        const failures = interactive
          .map((e) => ({
            id: e.id,
            css: Math.min(e.hit.width, e.hit.height) * scale,
          }))
          .filter((m) => m.css < TOUCH.minTargetCssPx - 1e-9);
        expect(
          failures.map((f) => `${f.id} ${f.css.toFixed(1)}px`).join(', ')
        ).toBe('');
      });
    }

    it(`[${label}] no target covers a neighbour's art`, () => {
      // An oversized target that fires the WRONG control is worse than a small one: a
      // small target misses, and the player tries again.
      const clashes: string[] = [];
      for (const a of layout.elements) {
        if (!a.interactive || !a.present) continue;
        for (const b of layout.elements) {
          if (a === b || !b.present) continue;
          if (rectsOverlap(a.hit, b.art)) clashes.push(`${a.id} hit covers ${b.id} art`);
        }
      }
      expect(clashes.join(', ')).toBe('');
    });

    it(`[${label}] no two elements are drawn on top of each other`, () => {
      const clashes: string[] = [];
      const present = layout.elements.filter((e) => e.present);
      for (let i = 0; i < present.length; i++) {
        for (let j = i + 1; j < present.length; j++) {
          const a = present[i]!;
          const b = present[j]!;
          if (rectsOverlap(a.art, b.art)) clashes.push(`${a.id} / ${b.id}`);
        }
      }
      expect(clashes.join(', ')).toBe('');
    });

    it(`[${label}] nothing is drawn outside the stage`, () => {
      const outside = layout.elements
        .filter((e) => e.present)
        .filter(
          (e) =>
            e.art.x < 0 ||
            e.art.y < 0 ||
            e.art.x + e.art.width > VIEW.width ||
            e.art.y + e.art.height > VIEW.height
        )
        .map((e) => e.id);
      expect(outside.join(', ')).toBe('');
    });
  }

  it('the pirate tap box meets the rule too', () => {
    // He is an interactive target: tapping a mate is the pointer-only replacement for Tab.
    const short = UNIT.width + TAP_SELECT_PADDING_PX * 2;
    expect(short).toBeGreaterThanOrEqual(MIN_TARGET_LOGICAL_PX - 1e-9);
    expect(short * MIN_SUPPORTED_SCALE).toBeGreaterThanOrEqual(TOUCH.minTargetCssPx - 1e-9);
  });

  it('the menu rows are one target apart, so adjacent rows cannot overlap', () => {
    expect(MENU_ROWS.length).toBe(MENU_ROW_HEIGHTS.length);
    for (let i = 1; i < MENU_ROWS.length; i++) {
      const pitch = MENU_ROWS[i]! - MENU_ROWS[i - 1]!;
      expect(pitch, `rows ${i - 1}->${i}`).toBeGreaterThanOrEqual(MENU_ROW_PITCH - 1e-9);
    }
  });

  it('no menu row target covers the row above or below it', () => {
    // The targets are `MIN_TARGET_LOGICAL_PX` tall whatever the art is, so this is the
    // check that actually bites: a target may not reach the neighbouring button's ART.
    for (let i = 1; i < MENU_ROWS.length; i++) {
      const prevArtBottom = MENU_ROWS[i - 1]! + MENU_ROW_HEIGHTS[i - 1]! / 2;
      const thisTargetTop = MENU_ROWS[i]! - MIN_TARGET_LOGICAL_PX / 2;
      expect(thisTargetTop, `row ${i} target vs row ${i - 1} art`).toBeGreaterThanOrEqual(
        prevArtBottom - 1e-9
      );
    }
  });
});

describe('target inflation', () => {
  it('grows a short control to the rule without touching a large one', () => {
    // The weapon button already passed on padding alone; the pill did not.
    const weapon = targetSize(HUD.weaponBar.buttonWidth, HUD.weaponBar.buttonHeight);
    expect(weapon.height).toBeCloseTo(HUD.weaponBar.buttonHeight + HUD.hitPaddingPx * 2, 6);
    expect(weapon.height).toBeGreaterThan(MIN_TARGET_LOGICAL_PX);

    const pill = targetSize(HUD.endTurn.width, HUD.endTurn.height);
    expect(HUD.endTurn.height + HUD.hitPaddingPx * 2).toBeLessThan(MIN_TARGET_LOGICAL_PX);
    expect(pill.height).toBeCloseTo(MIN_TARGET_LOGICAL_PX, 6);
    // Width is untouched, because it was already over.
    expect(pill.width).toBeCloseTo(HUD.endTurn.width + HUD.hitPaddingPx * 2, 6);
  });

  it('inflates a round control by its diameter, not its radius', () => {
    const r = targetRadius(HUD.iconButton.radius);
    expect(r * 2).toBeCloseTo(MIN_TARGET_LOGICAL_PX, 6);
  });
});

describe('overHud is a set of rectangles, not two bands (DF-12)', () => {
  const layout = computeHudLayout({ minimapHeight: 88.67 });

  it('still swallows a press on a control', () => {
    for (const id of ['endTurn', 'sound', 'menu', `weapon:${WEAPON_ORDER[0]}`, 'minimap']) {
      const e = layout.byId(id);
      expect(pointOverHud(layout, e.cx, e.cy), id).toBe(true);
    }
  });

  it('releases the empty space the old bands claimed', () => {
    // The single largest gap in the old top band: between the minimap's right edge and the
    // action rail's left pill. 147 px wide at the shipped geometry, and every pixel of it
    // used to be dead.
    const gapLeft = layout.minimap.x + layout.minimap.width;
    const gapRight = layout.byId('railMove').art.x;
    expect(gapRight - gapLeft).toBeGreaterThan(60);
    const midX = (gapLeft + gapRight) / 2;
    expect(pointOverHud(layout, midX, 20)).toBe(false);
    expect(pointOverHud(layout, midX, HUD.topBarHeight - 2)).toBe(false);
  });

  it('releases the empty strips of the old bottom band', () => {
    // The band was 118 px tall and its art occupies 58 px of that. The strips above and
    // below the weapon bar blocked every tap over nothing.
    const weapon = layout.byId(`weapon:${WEAPON_ORDER[0]}`);
    const aboveBar = weapon.hit.y - 4;
    expect(aboveBar).toBeGreaterThan(VIEW.height - HUD.bottomBarHeight);
    expect(pointOverHud(layout, VIEW.width / 2, aboveBar)).toBe(false);

    const belowBar = weapon.hit.y + weapon.hit.height + 4;
    expect(belowBar).toBeLessThan(VIEW.height);
    expect(pointOverHud(layout, VIEW.width / 2, belowBar)).toBe(false);
  });

  it('a hidden Cancel gives its space back to the play field', () => {
    const shown = computeHudLayout({ cancelVisible: true });
    const hidden = computeHudLayout({ cancelVisible: false });
    const at = shown.byId('cancel');
    expect(pointOverHud(shown, at.cx, at.cy)).toBe(true);
    expect(pointOverHud(hidden, at.cx, at.cy)).toBe(false);
  });

  it('the pirate positions the old bands swallowed are now reachable', () => {
    // From the DF-12 ledger entry, in SCREEN coordinates. Each is a real resting place on
    // a shipped arena with a real camera scroll, and each was inside a dead band.
    //
    // Measured against the layout with Cancel HIDDEN, which is the state a player is in
    // for most of a turn. When a weapon is armed the Cancel pill genuinely occupies its
    // own rectangle and a press there genuinely belongs to it — that is a control being
    // where it is drawn, which is the opposite of the defect.
    const idle = computeHudLayout({ cancelVisible: false, minimapHeight: 88.67 });
    const cases = [
      { what: 'two-sisters rock ledge, nest mate active', x: 140, y: 425 },
      { what: 'powder-run sand, high mate active', x: 250, y: 435 },
      { what: 'crows-perch nest, low mate active', x: 660, y: 40 },
    ];
    for (const c of cases) {
      // The old rule, restated so its failure is visible rather than asserted.
      const oldBandSwallowed = c.y < HUD.topBarHeight || c.y > VIEW.height - HUD.bottomBarHeight;
      expect(oldBandSwallowed, c.what).toBe(true);
      expect(pointOverHud(idle, c.x, c.y), c.what).toBe(false);
    }
  });
});

describe('safe-area conversion', () => {
  it('subtracts the letterbox before dividing by the scale', () => {
    // iPhone 14 landscape: 844x390. FIT scale 0.7222, so the canvas is 693.3 wide and
    // there are 75.3 CSS px of bar down each side. The 47 px notch inset is entirely
    // inside that bar, so the correct indent is ZERO — a conversion that skipped the
    // subtraction would indent the HUD by 65 logical px to avoid a notch the canvas never
    // reaches.
    const metrics = fitMetrics(844, 390, VIEW.width, VIEW.height);
    expect(metrics.scale).toBeCloseTo(0.7222, 4);
    expect(metrics.barX).toBeCloseTo(75.33, 1);
    const logical = insetsToLogical(
      { top: 0, right: 47, bottom: 21, left: 47 },
      metrics
    );
    expect(logical.left).toBe(0);
    expect(logical.right).toBe(0);
    // The bottom axis has NO letterbox at this viewport, so the home indicator applies in
    // full: 21 / 0.7222 = 29.1 logical px.
    expect(logical.bottom).toBeCloseTo(21 / metrics.scale, 4);
    expect(logical.bottom).toBeGreaterThan(28);
  });

  it('a naive conversion would be wrong by a stated amount', () => {
    const metrics = fitMetrics(844, 390, VIEW.width, VIEW.height);
    const naive = 47 / metrics.scale;
    expect(naive).toBeGreaterThan(64);
    expect(insetsToLogical({ ...NO_INSETS, left: 47 }, metrics).left).toBe(0);
  });

  it('a tablet is width-bound, so a top inset survives in full', () => {
    const metrics = fitMetrics(1024, 768, VIEW.width, VIEW.height);
    expect(metrics.barX).toBe(0);
    expect(metrics.barY).toBeCloseTo(96, 1);
    // 96 px of bar swallows a 24 px status bar entirely.
    expect(insetsToLogical({ ...NO_INSETS, top: 24 }, metrics).top).toBe(0);
    // A 120 px inset would not be swallowed.
    expect(insetsToLogical({ ...NO_INSETS, top: 120 }, metrics).top).toBeCloseTo(
      (120 - 96) / metrics.scale,
      4
    );
  });

  it('an unmeasured canvas yields zeros rather than Infinity', () => {
    const logical = insetsToLogical({ top: 20, right: 20, bottom: 20, left: 20 }, {
      scale: 0,
      barX: 0,
      barY: 0,
    });
    expect(logical).toEqual(NO_INSETS);
  });

  it('insets push the interface inward by exactly what they are given', () => {
    const plain = computeHudLayout();
    const inset = computeHudLayout({ insets: { top: 10, right: 20, bottom: 30, left: 40 } });
    expect(inset.byId('menu').cx).toBeCloseTo(plain.byId('menu').cx - 20, 6);
    expect(inset.byId('menu').cy).toBeCloseTo(plain.byId('menu').cy + 10, 6);
    expect(inset.weaponBarY).toBeCloseTo(plain.weaponBarY - 30, 6);
    expect(inset.minimap.x).toBeCloseTo(plain.minimap.x + 40, 6);
  });
});
