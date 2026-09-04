import type { SimEvent } from './simulation';
import { ARENAS, DEFAULT_ARENA_ID, type ArenaId } from './arenas';
import { TEAMS, WEAPONS } from '../config/tuning';
import type { TreasureAward } from './treasure';

/**
 * One line describing a payout, shared by the summary and the in-match readout so the
 * player is told the same thing twice in the same words.
 */
export function describeAwards(team: number, awards: readonly TreasureAward[]): string {
  const crew = TEAMS[team]?.name ?? `Team ${team + 1}`;
  if (awards.length === 0) return `${crew} opened the chest, but every locker was full`;
  const parts = awards.map(
    (a) => `${WEAPONS[a.weapon].name} +${a.amount} (${a.total} in hand)`
  );
  return `${crew} took the chest: ${parts.join(', ')}`;
}

export interface BiggestHit {
  amount: number;
  targetTeam: number;
  sourceTeam: number | null;
  cause: 'blast' | 'wave' | 'smashed';
}

export interface MatchMoment {
  kind: 'barrelChain' | 'drowning' | 'treasure' | 'biggestHit' | 'friendlyFire' | 'draw';
  label: string;
}

export interface MatchSummary {
  arenaId: ArenaId;
  arenaName: string;
  turnsPlayed: number;
  biggestHit: BiggestHit | null;
  piratesDrowned: number;
  drownedByTeam: [number, number];
  longestBarrelChain: number;
  friendlyFireIncidents: number;
  /** Chests that landed this match. */
  treasureDropped: number;
  /** Chests that were taken. Never more than `treasureDropped`. */
  treasureCollected: number;
  treasureByTeam: [number, number];
  /** Total rounds of ammunition handed over, after caps. */
  treasureRoundsAwarded: number;
  /** What the last collected chest paid out, for the overlay. */
  treasureHeadline: string | null;
  winner: number | null;
  draw: boolean;
  mutualDestruction: boolean;
  moment: MatchMoment;
}

export class MatchSummaryTracker {
  private turnsPlayed = 0;
  private biggestHit: BiggestHit | null = null;
  private drownedByTeam: [number, number] = [0, 0];
  private barrelChains = new Map<number, number>();
  private friendlyFireIncidents = 0;
  private winner: number | null = null;
  private draw = false;
  private unitDeathsByTeam: [number, number] = [0, 0];
  private treasureDropped = 0;
  private treasureCollected = 0;
  private treasureByTeam: [number, number] = [0, 0];
  private treasureRoundsAwarded = 0;
  private treasureHeadline: string | null = null;

  constructor(
    private readonly arenaId: ArenaId = DEFAULT_ARENA_ID,
    private readonly arenaName: string = ARENAS[DEFAULT_ARENA_ID].name
  ) {}

  consume(events: readonly SimEvent[]): void {
    for (const event of events) {
      if (event.type === 'damage' && event.kind === 'unit' && event.amount > 0) {
        if (!this.biggestHit || event.amount > this.biggestHit.amount) {
          this.biggestHit = {
            amount: event.amount,
            targetTeam: event.team,
            sourceTeam: event.sourceTeam,
            cause: event.cause,
          };
        }
        if (event.sourceTeam !== null && event.sourceTeam === event.team) {
          this.friendlyFireIncidents++;
        }
      }

      if (event.type === 'death' && event.kind === 'unit') {
        if (event.team === 0 || event.team === 1) this.unitDeathsByTeam[event.team]++;
        if (event.cause === 'water' && (event.team === 0 || event.team === 1)) {
          this.drownedByTeam[event.team]++;
        }
      }

      if (event.type === 'explosion' && event.source === 'barrel') {
        this.barrelChains.set(event.actionId, (this.barrelChains.get(event.actionId) ?? 0) + 1);
      }

      if (event.type === 'treasure') {
        if (event.stage === 'announced') this.treasureDropped++;
        if (event.stage === 'collected') {
          this.treasureCollected++;
          if (event.team === 0 || event.team === 1) this.treasureByTeam[event.team]++;
          for (const award of event.awards) this.treasureRoundsAwarded += award.amount;
          this.treasureHeadline = describeAwards(event.team, event.awards);
        }
      }

      if (event.type === 'gameOver') {
        this.turnsPlayed = event.turnNumber;
        this.winner = event.winner;
        this.draw = event.draw;
      }
    }
  }

  snapshot(): MatchSummary {
    const longestBarrelChain = Math.max(0, ...this.barrelChains.values());
    const piratesDrowned = this.drownedByTeam[0] + this.drownedByTeam[1];
    const mutualDestruction =
      this.draw && this.unitDeathsByTeam[0] > 0 && this.unitDeathsByTeam[1] > 0;

    return {
      arenaId: this.arenaId,
      arenaName: this.arenaName,
      turnsPlayed: this.turnsPlayed,
      biggestHit: this.biggestHit ? { ...this.biggestHit } : null,
      piratesDrowned,
      drownedByTeam: [...this.drownedByTeam] as [number, number],
      longestBarrelChain,
      friendlyFireIncidents: this.friendlyFireIncidents,
      treasureDropped: this.treasureDropped,
      treasureCollected: this.treasureCollected,
      treasureByTeam: [...this.treasureByTeam] as [number, number],
      treasureRoundsAwarded: this.treasureRoundsAwarded,
      treasureHeadline: this.treasureHeadline,
      winner: this.winner,
      draw: this.draw,
      mutualDestruction,
      moment: this.selectMoment(longestBarrelChain, piratesDrowned, mutualDestruction),
    };
  }

  private selectMoment(
    longestBarrelChain: number,
    piratesDrowned: number,
    mutualDestruction: boolean
  ): MatchMoment {
    if (longestBarrelChain > 0) {
      return {
        kind: 'barrelChain',
        label: `${longestBarrelChain}-barrel chain reaction`,
      };
    }
    if (piratesDrowned > 0) {
      return {
        kind: 'drowning',
        label: `${piratesDrowned} pirate${piratesDrowned === 1 ? '' : 's'} lost to the sea`,
      };
    }
    // A contested chest that actually changed hands is a better story than a friendly-fire
    // tally, and it is the thing Session 5 exists to produce. An UNCOLLECTED chest is not
    // a moment — nothing happened — so this deliberately keys on the collection, not the
    // drop.
    if (this.treasureCollected > 0 && this.treasureHeadline) {
      return { kind: 'treasure', label: this.treasureHeadline };
    }
    if (this.friendlyFireIncidents > 0) {
      return {
        kind: 'friendlyFire',
        label: `${this.friendlyFireIncidents} friendly-fire incident${
          this.friendlyFireIncidents === 1 ? '' : 's'
        }`,
      };
    }
    if (this.biggestHit) {
      return {
        kind: 'biggestHit',
        label: `${this.biggestHit.amount.toFixed(1)} damage in one hit`,
      };
    }
    return {
      kind: 'draw',
      label: mutualDestruction ? 'Mutual destruction' : 'Not a scratch landed',
    };
  }
}
