# 0008 — Arena catalogue and match selection

- **Status:** Accepted
- **Date:** 2026-09-03
- **Trigger:** Session 4, arena variety foundation

## Context

The original game constructed Two Sisters directly and treated arena choice as an incidental
scene detail. Adding production arenas safely requires one owner for arena data, deterministic
selection, and an explicit distinction between what the player chose and what Random resolved.
Without that distinction, a rematch can silently reroll its geometry and the menu cannot know
whether returning players deliberately chose a named arena.

## Decision

`src/game/arenas.ts` is the sole production catalogue. `ArenaId` is derived from the ordered
`ARENA_IDS` tuple, and every entry includes stable identity, display text, bounds, waterline,
terrain, spawns and props. Benchmark fixtures remain outside the production catalogue.
`getArena()` returns copied arrays and objects so simulation mutation cannot alter the templates.

`MatchSetup` carries three arena fields:

- `arenaSelection`: `default`, `random`, or a named `ArenaId`; this is player intent.
- `arenaId`: the resolved production arena used by the match.
- `arenaRotation`: a counter used to derive deterministic Random rotations.

The compatibility default remains Two Sisters. Random selection uses a dedicated stream derived
from the match seed and rotation, so it does not consume or perturb gameplay randomness. A
rematch retains the resolved arena. Next Arena increments the rotation, switches intent to Random,
and removes the current arena from the candidate set. With three catalogue entries this guarantees
visible rotation while remaining deterministic for an explicit seed.

Menu choices remain in memory only. After a completed implicit/default match, returning to the
menu promotes the default to Random. A deliberate named selection remains selected. This follows
the existing `file://` policy: no local storage, identifiers, network calls or telemetry.

Arena identity is exposed at every observation boundary:

- `MatchSetup` records ID, intent and rotation.
- `Simulation` receives the resolved catalogue copy.
- `MatchSummary` records ID and display name.
- `ArenaScene.diagnostics` records ID, display name and selection intent.
- AI benchmark rows already include the arena ID.

## Consequences

- Adding an arena is a typed catalogue change and automatically joins `all` benchmarks and
  table-driven production validation.
- Explicit seeds reproduce Random choices and Next Arena rotations without changing match physics.
- Rematch means same battleground; Next Arena means a different battleground.
- Catalogue order is part of seeded selection behavior and must not be reordered casually.
- Random is uniform across eligible catalogue entries, but it does not promise a shuffle bag or
  long-run no-repeat history beyond excluding the immediately current arena.
- Human playtesting remains necessary for perceived variety and fairness; deterministic automated
  checks establish legality, completion and reproducibility, not fun.
