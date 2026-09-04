import type { SimEvent } from './simulation';
import { ARENAS, DEFAULT_ARENA_ID, type ArenaId } from './arenas';

export interface BiggestHit {
  amount: number;
  targetTeam: number;
  sourceTeam: number | null;
  cause: 'blast' | 'wave' | 'smashed';
}

export interface MatchMoment {
  kind: 'barrelChain' | 'drowning' | 'biggestHit' | 'friendlyFire' | 'draw';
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
