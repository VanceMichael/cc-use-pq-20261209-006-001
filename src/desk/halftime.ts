import { MatchError, key } from '../bundle/wire.js';
import type { League } from '../competition/register.js';
import type { BulletinView, MatchPhase, MatchView } from '../competition/play.js';
import type { LedgerReport } from './ledger.js';

export type HalfAgreement = 'none' | 'consistent' | 'conflict';

export interface SourceRef {
  kind: 'bulletin' | 'final' | 'log';
  device: string;
  serial: number;
  checksum: string;
  /** Clock second of the half-time whistle carried by this source, when known. */
  second: number | null;
}

export interface BulletinRef extends SourceRef {
  kind: 'bulletin';
  score: [number, number];
}

export interface FinalRef extends SourceRef {
  kind: 'final';
  score: [number, number];
  halfScore: [number, number] | null;
}

export interface LogRef extends SourceRef {
  kind: 'log';
  phase: MatchPhase;
  halfScore: [number, number] | null;
}

export interface HalfBoardRow {
  fixture: string;
  group: string;
  home: string;
  away: string;
  /** Strongest phase evidenced by either the match log or the bulletin. */
  phase: MatchPhase;
  hasBulletin: boolean;
  /** The headline confirmed half-time score, sourced from the highest-qualification record. */
  halfScore: [number, number] | null;
  halfSource: SourceRef | null;
  bulletin: BulletinRef | null;
  final: FinalRef | null;
  log: LogRef | null;
  /** Whether the bulletin's half score agrees with the match log's own half. */
  agreement: HalfAgreement;
}

export interface BulletinDto {
  fixture: string;
  group: string;
  score: [number, number];
  halfSecond: number;
  recordedBy: string;
  serial: number;
  checksum: string;
  agreement: HalfAgreement;
  final: {
    recordedBy: string;
    serial: number;
    checksum: string;
    score: [number, number];
    halfScore: [number, number] | null;
  } | null;
}

const phaseRank: Record<MatchPhase, number> = {
  scheduled: 0,
  first: 1,
  interval: 2,
  second: 3,
  finished: 4,
};

function halfSecondOf(view: MatchView): number | null {
  return view.events.find(event => event.action.kind === 'half')?.action.second ?? null;
}

function samePair(left: [number, number], right: [number, number] | null): boolean {
  return right !== null && left[0] === right[0] && left[1] === right[1];
}

/**
 * Build the per-fixture half-time board from independently admitted evidence.
 * The bulletin and the final are never merged: the final verifies its own half
 * from its embedded `half` event, and the bulletin keeps its own provenance.
 * The board only compares the two derived half scores for the desk's attention.
 */
export function buildHalfBoard(
  league: League,
  reports: Map<string, MatchView>,
  bulletins: Map<string, BulletinView>,
): HalfBoardRow[] {
  return league.fixtures.map((fixture): HalfBoardRow => {
    const match = reports.get(fixture.id) ?? null;
    const bulletinView = bulletins.get(fixture.id) ?? null;
    const group = league.teams.find(team => team.id === fixture.home)?.group ?? '';
    const halfSecond = match ? halfSecondOf(match) : null;

    const log: LogRef | null = match ? {
      kind: 'log', device: match.device, serial: match.serial,
      checksum: match.fingerprint, second: halfSecond,
      phase: match.phase, halfScore: match.halfScore,
    } : null;

    const final: FinalRef | null = match && match.phase === 'finished' && match.halfScore
      ? { kind: 'final', device: match.device, serial: match.serial,
          checksum: match.fingerprint, second: halfSecond,
          score: match.score, halfScore: match.halfScore }
      : null;

    const bulletin: BulletinRef | null = bulletinView && bulletinView.halfScore
      ? { kind: 'bulletin', device: bulletinView.device, serial: bulletinView.serial,
          checksum: bulletinView.fingerprint, second: bulletinView.halfSecond,
          score: bulletinView.halfScore }
      : null;

    let phase: MatchPhase = match?.phase ?? 'scheduled';
    if (bulletin && phaseRank[phase] < phaseRank.interval) {
      phase = 'interval';
    }

    let halfScore: [number, number] | null = null;
    let halfSource: SourceRef | null = null;
    if (final?.halfScore) {
      halfScore = final.halfScore;
      halfSource = { kind: 'final', device: final.device, serial: final.serial,
        checksum: final.checksum, second: final.second };
    } else if (bulletin) {
      halfScore = bulletin.score;
      halfSource = { kind: 'bulletin', device: bulletin.device, serial: bulletin.serial,
        checksum: bulletin.checksum, second: bulletin.second };
    } else if (log?.halfScore) {
      halfScore = log.halfScore;
      halfSource = { kind: 'log', device: log.device, serial: log.serial,
        checksum: log.checksum, second: log.second };
    }

    const counterpart = final?.halfScore ?? log?.halfScore ?? null;
    const agreement: HalfAgreement = !bulletin || counterpart === null
      ? 'none'
      : (samePair(bulletin.score, counterpart) ? 'consistent' : 'conflict');

    return {
      fixture: fixture.id, group, home: fixture.home, away: fixture.away, phase,
      hasBulletin: bulletin !== null, halfScore, halfSource, bulletin, final, log, agreement,
    };
  }).sort((left, right) => left.fixture.localeCompare(right.fixture));
}

export function bulletinDtos(rows: HalfBoardRow[]): BulletinDto[] {
  return rows.filter(row => row.bulletin).map(row => {
    const bulletin = row.bulletin!;
    return {
      fixture: row.fixture, group: row.group, score: bulletin.score,
      halfSecond: bulletin.second ?? 0, recordedBy: bulletin.device, serial: bulletin.serial,
      checksum: bulletin.checksum, agreement: row.agreement,
      final: row.final ? {
        recordedBy: row.final.device, serial: row.final.serial, checksum: row.final.checksum,
        score: row.final.score, halfScore: row.final.halfScore,
      } : null,
    };
  });
}

/**
 * Query the confirmed half-time flashes. The optional scope is either a group
 * ID (the standings board for that group) or a fixture reference.
 */
export function bulletinEvidence(report: LedgerReport, scopeValue?: string) {
  let rows = report.halfBoard;
  if (scopeValue !== undefined) {
    const scope = key(scopeValue, 'half-time scope');
    const group = report.coverage.some(row => row.group === scope);
    if (group) {
      rows = rows.filter(row => row.group === scope);
    } else {
      rows = rows.filter(row => row.fixture === scope);
      if (rows.length === 0) {
        throw new MatchError('not-found', `match ${scope} is not scheduled`);
      }
      if (!rows[0]!.halfSource && !rows[0]!.log) {
        throw new MatchError('not-found', `match ${scope} has no admitted half-time evidence`);
      }
    }
  }
  const bulletins = bulletinDtos(rows);
  return { source: report.fingerprint, scope: scopeValue ?? null, count: bulletins.length,
    bulletins, board: rows, halfBoard: rows };
}

// Alternative names for the same half-time board/query surface.
export const buildHalfTimeBoard = buildHalfBoard;
export const buildFlashBoard = buildHalfBoard;
export const flashEvidence = bulletinEvidence;
export const halfTimeEvidence = bulletinEvidence;
export type { HalfBoardRow as HalfTimeBoardRow, BulletinDto as FlashDto };
