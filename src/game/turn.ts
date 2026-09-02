/**
 * The turn state machine — the spine of the game.
 *
 * The one rule that must never be bypassable:
 *
 *     one free throw (move)  ->  one weapon action  ->  turn ends
 *
 * and in particular **a unit cannot move after firing**. That is enforced structurally
 * here rather than by UI convention: `canMove()` is false in every phase reachable after
 * a fire, and `beginMove()` throws if called illegally. The renderer asks this object what
 * is permitted; it never decides for itself.
 *
 * The one documented exception is multi-shot weapons, which "extend the turn"
 * (DESIGN.md section 2 — Pieces of Eight is eight sequential sub-throws; here it is the
 * crate weapon's three placements). A burst grants extra *actions*, never a second move:
 * `_hasFired` latches on the first sub-action and is never cleared within a turn.
 *
 * This file is deliberately free of Matter, Phaser and DOM so it can be exhaustively
 * tested headlessly.
 */

export type TurnPhase =
  /** Active unit may move or fire. */
  | 'awaitMove'
  /** The unit has been flung and is in the air; nothing is permitted. */
  | 'resolvingMove'
  /** The unit has moved. It may now only fire, or end its turn. */
  | 'awaitAction'
  /** A weapon is in flight or exploding. Nothing is permitted. */
  | 'resolvingAction'
  /** Everything has settled; waiting out the handover delay. */
  | 'handover'
  | 'gameOver';

export interface TurnSnapshot {
  phase: TurnPhase;
  team: number;
  unitId: number | null;
  hasMoved: boolean;
  hasFired: boolean;
  turnNumber: number;
  canMove: boolean;
  canFire: boolean;
  canEndTurn: boolean;
  /** Weapon actions still available this turn (>1 only mid-burst). */
  actionsRemaining: number;
}

export interface TurnHost {
  /** Ids of living units on a team, in a stable order. */
  livingUnits(team: number): number[];
  /** True once every non-static body has come to rest. */
  isWorldSettled(): boolean;
  /**
   * Last-resort settlement, invoked only when a resolve phase hits its timeout. Must
   * leave `isWorldSettled()` true, so the win check never runs while bodies are still in
   * flight (a pirate falling towards the water is not yet a survivor).
   */
  forceSettle(): void;
  /** Called when a team has no living units left. */
  teamsAlive(): number[];
  /** Fired once when a new team takes control, so per-turn state can be cleared. */
  onTurnStart?(team: number): void;
}

export class TurnController {
  private _phase: TurnPhase = 'awaitMove';
  private _team = 0;
  private _unitId: number | null = null;
  private _hasMoved = false;
  private _hasFired = false;
  private _turnNumber = 1;
  private _resolveFrames = 0;
  private _handoverMs = 0;
  /**
   * Weapon actions left this turn. Normally 1, then 0. A multi-shot weapon replaces it
   * with its burst size on the first sub-action, which is how "multi-shot weapons extend
   * the turn" is expressed without ever un-latching `_hasFired`.
   */
  private _actionsRemaining = 1;
  /** Round-robin cursor per team, so each unit gets a turn before any repeats. */
  private _cursor = new Map<number, number>();
  private _winner: number | null = null;
  private _draw = false;

  constructor(
    private readonly host: TurnHost,
    private readonly cfg: {
      minResolveFrames: number;
      maxResolveFrames: number;
      handoverDelayMs: number;
    },
    startingTeam = 0
  ) {
    this._team = startingTeam;
    this.selectUnitForCurrentTeam();
  }

  get phase(): TurnPhase {
    return this._phase;
  }
  get team(): number {
    return this._team;
  }
  get activeUnitId(): number | null {
    return this._unitId;
  }
  get turnNumber(): number {
    return this._turnNumber;
  }
  get winner(): number | null {
    return this._winner;
  }
  get isDraw(): boolean {
    return this._draw;
  }
  get actionsRemaining(): number {
    return this._actionsRemaining;
  }
  /** True while a multi-shot weapon still owes the player sub-actions. */
  get inBurst(): boolean {
    return this._hasFired && this._actionsRemaining > 0;
  }

  /** The unit may fling itself: only before it has moved and before it has fired. */
  canMove(): boolean {
    return this._phase === 'awaitMove' && !this._hasMoved && !this._hasFired;
  }

  /**
   * The unit may fire: before or after moving, and again for each sub-action a multi-shot
   * weapon granted. Never after the last one.
   */
  canFire(): boolean {
    return (
      (this._phase === 'awaitMove' || this._phase === 'awaitAction') && this._actionsRemaining > 0
    );
  }

  canEndTurn(): boolean {
    return this._phase === 'awaitMove' || this._phase === 'awaitAction';
  }

  snapshot(): TurnSnapshot {
    return {
      phase: this._phase,
      team: this._team,
      unitId: this._unitId,
      hasMoved: this._hasMoved,
      hasFired: this._hasFired,
      turnNumber: this._turnNumber,
      canMove: this.canMove(),
      canFire: this.canFire(),
      canEndTurn: this.canEndTurn(),
      actionsRemaining: this._actionsRemaining,
    };
  }

  beginMove(): void {
    if (!this.canMove()) {
      throw new Error(
        `Illegal move in phase "${this._phase}" (hasMoved=${this._hasMoved}, hasFired=${this._hasFired}): ` +
          `a unit gets one throw, and may never move after firing.`
      );
    }
    this._hasMoved = true;
    this._phase = 'resolvingMove';
    this._resolveFrames = 0;
  }

  /**
   * `burst` is the total number of sub-actions this weapon is worth, and is only honoured
   * on the FIRST weapon action of a turn — a player cannot chain bursts to get more.
   * `_hasFired` latches here and is never cleared within a turn, so the
   * no-move-after-firing rule survives multi-shot weapons untouched.
   */
  beginAction(burst = 1): void {
    if (!this.canFire()) {
      throw new Error(
        `Illegal weapon action in phase "${this._phase}" ` +
          `(hasFired=${this._hasFired}, actionsRemaining=${this._actionsRemaining}): ` +
          `one weapon action per turn, plus any sub-actions a multi-shot weapon granted.`
      );
    }
    if (!this._hasFired) this._actionsRemaining = Math.max(1, Math.floor(burst));
    this._actionsRemaining--;
    this._hasFired = true;
    this._phase = 'resolvingAction';
    this._resolveFrames = 0;
  }

  /** Voluntarily forfeit the rest of the turn, including any unspent burst sub-actions. */
  endTurnEarly(): void {
    if (!this.canEndTurn()) return;
    this._actionsRemaining = 0;
    this._phase = 'handover';
    this._handoverMs = 0;
  }

  /**
   * Drive the machine. Call once per fixed physics frame.
   * Returns true if the phase changed this tick.
   */
  tick(dtMs: number): boolean {
    const before = this._phase;

    switch (this._phase) {
      case 'resolvingMove':
      case 'resolvingAction': {
        this._resolveFrames++;
        const ready =
          this._resolveFrames >= this.cfg.minResolveFrames && this.settleOrTimeOut();

        if (ready) {
          if (this.checkGameOver()) break;
          // After a move the unit may still fire. After firing it may only fire again if
          // a multi-shot weapon left sub-actions owing; otherwise the turn is over.
          this._phase =
            this._actionsRemaining > 0 && (this._phase === 'resolvingAction' || !this._hasFired)
              ? 'awaitAction'
              : 'handover';
          this._handoverMs = 0;
          this._resolveFrames = 0;
        }
        break;
      }

      case 'handover': {
        this._handoverMs += dtMs;
        if (this._handoverMs < this.cfg.handoverDelayMs) break;
        // Handover can be entered directly from awaitMove when the active unit dies, so
        // the world is not necessarily at rest here either.
        this._resolveFrames++;
        if (!this.settleOrTimeOut()) break;
        if (!this.checkGameOver()) this.advanceTeam();
        break;
      }

      case 'awaitMove':
      case 'awaitAction': {
        // Units can die between turns — knocked into the water by someone else's shot, or
        // by standing on something that moved — so the win check has to run here too.
        // Only once the world is at rest: a pirate still falling towards the water is not
        // yet a survivor, and crowning him would resurrect the very bug the draw rule
        // exists to fix.
        if (this.host.isWorldSettled() && this.checkGameOver()) break;
        if (this._unitId === null || !this.host.livingUnits(this._team).includes(this._unitId)) {
          this._phase = 'handover';
          this._handoverMs = 0;
          this._resolveFrames = 0;
        }
        break;
      }

      case 'gameOver':
        break;
    }

    return this._phase !== before;
  }

  /**
   * True once the world is at rest. If it has refused to settle for `maxResolveFrames`,
   * the host is asked to force it — so the caller can always rely on a settled world,
   * and nothing downstream has to reason about bodies still in flight.
   *
   * This is what guards the original game's documented "anchor falls forever, so the turn
   * never ends" bug without letting the escape hatch decide the match early.
   */
  private settleOrTimeOut(): boolean {
    if (this.host.isWorldSettled()) return true;
    if (this._resolveFrames < this.cfg.maxResolveFrames) return false;
    this.host.forceSettle();
    return true;
  }

  private checkGameOver(): boolean {
    const alive = this.host.teamsAlive();
    if (alive.length <= 1) {
      this._phase = 'gameOver';
      // The original game counts mutual destruction as a player loss. That is a bug,
      // and the spec says to fix it rather than replicate it: it is a draw.
      this._draw = alive.length === 0;
      this._winner = alive.length === 1 ? alive[0]! : null;
      return true;
    }
    return false;
  }

  private advanceTeam(): void {
    this._team = this._team === 0 ? 1 : 0;
    this._turnNumber++;
    this._hasMoved = false;
    this._hasFired = false;
    this._actionsRemaining = 1;
    this._phase = 'awaitMove';
    this.selectUnitForCurrentTeam();
    this.host.onTurnStart?.(this._team);
    if (this._unitId === null) {
      // The whole team drowned while it wasn't looking.
      this.checkGameOver();
    }
  }

  private selectUnitForCurrentTeam(): void {
    const units = this.host.livingUnits(this._team);
    if (units.length === 0) {
      this._unitId = null;
      return;
    }
    const cursor = this._cursor.get(this._team) ?? 0;
    const index = cursor % units.length;
    this._unitId = units[index]!;
    this._cursor.set(this._team, cursor + 1);
  }

  /** Let the player pick a different unit before acting. */
  selectUnit(unitId: number): boolean {
    if (this._phase !== 'awaitMove' || this._hasMoved || this._hasFired) return false;
    if (!this.host.livingUnits(this._team).includes(unitId)) return false;
    this._unitId = unitId;
    return true;
  }
}
