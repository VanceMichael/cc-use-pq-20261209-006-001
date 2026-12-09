import { MAX_PACKETS } from '../bundle/archive.js';
import { digest, MatchError } from '../bundle/wire.js';
import { decodePacket } from '../bundle/packet.js';
import { admission, parseLeague } from '../competition/register.js';
import { play, playBulletin, type BulletinView, type MatchView } from '../competition/play.js';
import { groupCoverage, standings } from '../competition/standings.js';
import { buildHalfBoard } from './halftime.js';

export function audit(catalogue: unknown, packets: Buffer[]) {
  const league = parseLeague(catalogue);
  if (packets.length > MAX_PACKETS) {
    throw new MatchError('capacity','too many evidence packets for one archive');
  }
  const reports = new Map<string,MatchView>();
  const bulletins = new Map<string,BulletinView>();
  // Identity is scoped by document class: a half-time bulletin and the full
  // final log are different records and may share a device serial.
  const identifiers = new Map<string,string>();
  let duplicates = 0;
  let admittedEvents = 0;
  const accountEvents = (count:number): void => {
    admittedEvents += count;
    if (admittedEvents > 30_000) {
      throw new MatchError('capacity','league review exceeds the supported event count');
    }
  };
  for (const bytes of packets) {
    const decoded = decodePacket(bytes);
    const fixture = admission(league,decoded);
    if (decoded.kind === 'bulletin') {
      const identifier = 'bulletin:' + decoded.recorder + ':' + decoded.serial;
      const seen = identifiers.get(identifier);
      if (seen) {
        if (seen !== decoded.fingerprint) {
          throw new MatchError('conflict',`device serial ${decoded.recorder}:${decoded.serial} refers to different bulletin data`);
        }
        duplicates += 1;
        continue;
      }
      if (bulletins.has(fixture.id)) {
        throw new MatchError('conflict',`fixture ${fixture.id} has multiple distinct half-time bulletins`);
      }
      accountEvents(decoded.actions.length);
      const evaluated = playBulletin(league,fixture,decoded);
      bulletins.set(fixture.id,evaluated);
      identifiers.set(identifier,decoded.fingerprint);
      continue;
    }
    const identifier = 'match:' + decoded.recorder + ':' + decoded.serial;
    const seen = identifiers.get(identifier);
    if (seen) {
      if (seen !== decoded.fingerprint) {
        throw new MatchError('conflict',`device serial ${decoded.recorder}:${decoded.serial} refers to different data`);
      }
      duplicates += 1;
      continue;
    }
    if (reports.has(fixture.id)) {
      throw new MatchError('conflict',`fixture ${fixture.id} has multiple distinct match logs`);
    }
    accountEvents(decoded.actions.length);
    const evaluated = play(league,fixture,decoded);
    reports.set(fixture.id,evaluated);
    identifiers.set(identifier,decoded.fingerprint);
  }
  const matches = [...reports.values()].sort((a,b)=>a.fixture.localeCompare(b.fixture));
  const bulletinList = [...bulletins.values()].sort((a,b)=>a.fixture.localeCompare(b.fixture));
  const halfBoard = buildHalfBoard(league,reports,bulletins);
  const fingerprint = digest(JSON.stringify([league,
    matches.map(m=>m.fingerprint), bulletinList.map(b=>b.fingerprint)])).toString('hex');
  return { title:league.title,fingerprint,duplicates,matches,bulletins:bulletinList,
    flashes:bulletinList,halfBoard,halves:halfBoard,halfTimes:halfBoard,
    standings:standings(league,reports),coverage:groupCoverage(league,reports,bulletins) };
}

export type LedgerReport = ReturnType<typeof audit>;

export function matchTimeline(report: LedgerReport, id: string, after: number, upto: number) {
  const match = report.matches.find(m=>m.fixture===id)
    ?? report.bulletins.find(m=>m.fixture===id);
  if (!match) {
    throw new MatchError('not-found',`match ${id} has no admitted evidence`);
  }
  const events = match.events.filter(e=>after <= e.action.sequence && e.action.sequence <= upto);
  const entryScore = match.events.findLast(e=>e.action.sequence < after)?.score ?? [0,0];
  const exitScore = events.at(-1)?.score ?? entryScore;
  return { fixture:match.fixture,source:match.fingerprint,phase:match.phase,after,upto,entryScore,exitScore,events };
}

export function compareGroups(before: LedgerReport, after: LedgerReport) {
  const teams = (report: LedgerReport) => report.standings.map(r=>r.group+'/'+r.team).sort().join('|');
  if (before.title!==after.title || teams(before)!==teams(after)) {
    throw new MatchError('conflict','reports refer to different competition teams');
  }
  const old = new Map(before.standings.map(row=>[row.team,row]));
  const changes = after.standings.flatMap(row=>{
    const previous = old.get(row.team)!;
    if (previous.rank === row.rank && previous.points === row.points && previous.played === row.played &&
        previous.for === row.for && previous.against === row.against &&
        previous.sources.join('|') === row.sources.join('|')) {
      return [];
    }
    return [{ team:row.team,group:row.group,oldRank:previous.rank,newRank:row.rank,
      pointsDelta:row.points-previous.points,playedDelta:row.played-previous.played,
      scoreDelta:[row.for-previous.for,row.against-previous.against],
      addedSources:row.sources.filter(s=>!previous.sources.includes(s)),
      removedSources:previous.sources.filter(s=>!row.sources.includes(s)) }];
  });
  const prior = new Map(before.matches.map(m=>[m.fixture,m.fingerprint]));
  const current = new Map(after.matches.map(m=>[m.fixture,m.fingerprint]));
  const sources = [...new Set([...prior.keys(),...current.keys()])].sort().flatMap(fixture=>{
    const previous = prior.get(fixture);
    const next = current.get(fixture);
    return previous===next ? [] : [{fixture,before:previous ?? null,after:next ?? null}];
  });
  const priorBulletin = new Map(before.bulletins.map(m=>[m.fixture,m.fingerprint]));
  const currentBulletin = new Map(after.bulletins.map(m=>[m.fixture,m.fingerprint]));
  const bulletins = [...new Set([...priorBulletin.keys(),...currentBulletin.keys()])].sort().flatMap(fixture=>{
    const previous = priorBulletin.get(fixture);
    const next = currentBulletin.get(fixture);
    return previous===next ? [] : [{fixture,before:previous ?? null,after:next ?? null}];
  });
  return { old:before.fingerprint,new:after.fingerprint,changes,sources,bulletins };
}
