import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  bayHalf, bulletinPacket, creekHalf, league, packet, pineHalf,
  first, second,
} from '../examples/sample.js';
import { decodeBulletin, encodeBulletin } from '../src/bundle/bulletin.js';
import { decodePacket } from '../src/bundle/packet.js';
import { digest, MatchError } from '../src/bundle/wire.js';
import { audit, compareGroups } from '../src/desk/ledger.js';
import { bulletinEvidence } from '../src/desk/halftime.js';
import { checkReport } from '../src/desk/provenance.js';

function fixChecksum(data: Buffer): Buffer {
  const body = data.subarray(0, -32);
  return Buffer.concat([body, digest(body)]);
}

function corruptByte(data: Buffer, index: number): Buffer {
  const edited = Buffer.from(data);
  edited[index] ^= 1;
  return edited;
}

test('half-time bulletin binary contract round trips and fails closed on framing damage', () => {
  const bytes = bulletinPacket(creekHalf);
  const decoded = decodeBulletin(bytes);
  const { fingerprint, ...bundle } = decoded;
  assert.deepEqual(bundle, creekHalf);
  assert.equal(bytes.subarray(-32).toString('hex'), fingerprint);
  assert.deepEqual(encodeBulletin(creekHalf), bytes);
  assert.equal(decodePacket(bytes).kind, 'bulletin');
  assert.equal(decodePacket(packet()).kind, 'match');

  assert.throws(() => decodeBulletin(corruptByte(bytes, 0)), /unknown half-time bulletin magic/);
  assert.throws(() => decodeBulletin(corruptByte(bytes, 4)), /unsupported bulletin version/);
  assert.throws(() => decodeBulletin(corruptByte(bytes, 6)), /declared size/);
  assert.throws(() => decodeBulletin(corruptByte(bytes, 40)), /checksum mismatch/);
  assert.throws(() => decodeBulletin(Buffer.concat([bytes, Buffer.of(0)])), /declared size/);
  for (let length = 0; length < bytes.length; length += 37) {
    assert.throws(() => decodeBulletin(bytes.subarray(0, length)), e => e instanceof MatchError);
  }
  // A recomputed checksum cannot hide an unknown action tag: the first record
  // starts at the envelope header plus the fixture/device header and the
  // 2-byte record length prefix; its first byte is the action tag.
  const tagOffset = 10 + 1 + creekHalf.match.length + 1 + creekHalf.recorder.length + 4 + 2 + 2;
  const unknownTag = Buffer.from(bytes);
  unknownTag[tagOffset] = 99;
  assert.throws(() => decodeBulletin(fixChecksum(unknownTag)), /unknown match event/);
});

test('a bulletin alone confirms the half score without adding any appearance or point', () => {
  const report = audit(league, [bulletinPacket(creekHalf), bulletinPacket(pineHalf), bulletinPacket(bayHalf)]);
  assert.equal(report.matches.length, 0);
  assert.equal(report.bulletins.length, 3);
  const creek = report.bulletins.find(b => b.fixture === 'creek-bay')!;
  assert.equal(creek.phase, 'interval');
  assert.equal(creek.document, 'bulletin');
  assert.equal(creek.halfSecond, 310);
  assert.deepEqual(creek.halfScore, [1, 0]);
  assert.ok(report.standings.every(row => row.played === 0 && row.points === 0));
  const coverage = report.coverage[0]!;
  assert.deepEqual(coverage.half, ['bay-pine', 'creek-bay', 'pine-creek']);
  assert.deepEqual(coverage.ongoing, []);
  assert.deepEqual(coverage.final, []);
  assert.equal(coverage.allFinal, false);
  const board = bulletinEvidence(report);
  const row = board.board.find(r => r.fixture === 'creek-bay')!;
  assert.deepEqual(row.halfScore, [1, 0]);
  assert.equal(row.halfSource?.kind, 'bulletin');
  assert.equal(row.bulletin?.checksum, creek.fingerprint);
  assert.equal(row.final, null);
  assert.equal(row.agreement, 'none');
  assert.equal(bulletinEvidence(report, 'a').count, 3);
  assert.throws(() => bulletinEvidence(report, 'unscheduled-fixture'), /not scheduled/);
});

test('bulletin and final may arrive in either order and keep separate provenance', () => {
  const hbCreek = bulletinPacket(creekHalf);
  const finalCreek = packet(first);
  const hbPine = bulletinPacket(pineHalf);
  const finalPine = packet(second);
  const ordered = audit(league, [finalCreek, finalPine, hbCreek, hbPine]);
  const reversed = audit(league, [hbPine, hbCreek, finalPine, finalCreek]);
  assert.deepEqual(reversed, ordered);
  assert.equal(ordered.matches.length, 2);
  assert.equal(ordered.bulletins.length, 2);
  const row = ordered.halfBoard.find(r => r.fixture === 'creek-bay')!;
  assert.equal(row.bulletin?.checksum, decodeBulletin(hbCreek).fingerprint);
  assert.equal(row.final?.checksum, decodeMatchFingerprint(finalCreek));
  assert.notEqual(row.bulletin?.checksum, row.final?.checksum);
  assert.deepEqual(row.bulletin?.score, [1, 0]);
  assert.deepEqual(row.final?.halfScore, [1, 0]);
  assert.equal(row.agreement, 'consistent');
  // The finished final is the only point source and each team plays once here.
  const creek = ordered.standings.find(r => r.team === 'creek')!;
  assert.equal(creek.played, 2); // creek-bay final + pine-creek final
  assert.equal(creek.points, 4);
  assert.deepEqual(creek.sources, ['creek-bay', 'pine-creek']);
  const coverage = ordered.coverage[0]!;
  assert.deepEqual(coverage.final, ['creek-bay', 'pine-creek']);
  assert.deepEqual(coverage.half, []);
  assert.deepEqual(coverage.pending, ['bay-pine']);
});

test('a final delivered alone independently verifies result and its corresponding half', () => {
  const report = audit(league, [packet(first)]);
  const row = report.halfBoard.find(r => r.fixture === 'creek-bay')!;
  assert.equal(row.bulletin, null);
  assert.equal(row.halfSource?.kind, 'final');
  assert.deepEqual(row.halfScore, [1, 0]);
  assert.deepEqual(row.final?.score, [2, 1]);
  assert.deepEqual(row.final?.halfScore, [1, 0]);
  assert.equal(row.agreement, 'none');
  assert.equal(report.standings.find(r => r.team === 'creek')?.points, 3);
});

test('re-forwarded bulletin and re-delivered final register once while provenance survives', () => {
  const hb = bulletinPacket(creekHalf);
  const final = packet(first);
  const report = audit(league, [hb, hb, final, final]);
  assert.equal(report.duplicates, 2);
  assert.equal(report.bulletins.length, 1);
  assert.equal(report.matches.length, 1);
  assert.equal(report.bulletins[0]!.fingerprint, decodeBulletin(hb).fingerprint);
  assert.equal(report.matches[0]!.fingerprint, decodeMatchFingerprint(final));
  assert.equal(report.standings.find(r => r.team === 'creek')?.played, 1);
  // Re-running the exact same evidence set yields the identical report fingerprint.
  assert.equal(audit(league, [hb, hb, final, final]).fingerprint, report.fingerprint);
});

function decodeMatchFingerprint(bytes: Buffer): string {
  return digest(bytes.subarray(0, -32)).toString('hex');
}

test('serial collisions and two distinct bulletins for one fixture are conflicts', () => {
  const hb = bulletinPacket(creekHalf);
  const sameSerialOther = bulletinPacket({
    ...creekHalf,
    actions: creekHalf.actions.map(a => a.sequence === 2 && a.kind === 'goal' ? { ...a, second: 40 } : a),
  });
  assert.throws(() => audit(league, [hb, sameSerialOther]), /different bulletin data/);
  const otherSerial = bulletinPacket({ ...creekHalf, serial: 99 });
  assert.throws(() => audit(league, [hb, otherSerial]), /multiple distinct half-time bulletins/);
  // A bulletin may share a device serial with the final document: the classes differ.
  assert.doesNotThrow(() => audit(league, [hb, packet(first)]));
});

test('a time-point or stage mismatch is rejected by the same rules engine', () => {
  const earlyHalf = bulletinPacket({
    ...creekHalf,
    serial: 21,
    actions: creekHalf.actions.map(a => (a.kind === 'half' ? { ...a, second: 299 } : a)),
  });
  assert.throws(() => audit(league, [earlyHalf]), /half-time is out of sequence/);
  const noWhistle = bulletinPacket({ ...creekHalf, serial: 22, actions: creekHalf.actions.slice(0, 3) });
  assert.throws(() => audit(league, [noWhistle]), /must end at the half-time whistle/);
  const corrupted = corruptByte(bulletinPacket(creekHalf), 40);
  assert.throws(() => audit(league, [corrupted]), /bulletin checksum mismatch/);
  // Roster rules still apply inside a bulletin.
  const badJersey = bulletinPacket({
    ...creekHalf,
    serial: 23,
    actions: creekHalf.actions.map(a => (a.kind === 'goal' && a.actor === 1 ? { ...a, actor: 6 } : a)),
  });
  assert.throws(() => audit(league, [badJersey]), /jersey 6 is not active/);
});

test('disagreeing half facts are flagged on the board but never create points', () => {
  // The bulletin records a second first-half goal; the finished final stays canonical.
  const divergent = bulletinPacket({
    ...creekHalf,
    serial: 31,
    actions: [
      ...creekHalf.actions.slice(0, 3),
      { sequence: 4, second: 200, kind: 'goal', side: 'home', actor: 2, own: false },
      { sequence: 5, second: 310, kind: 'half' },
    ],
  });
  const finalCreek = packet(first);
  const report = audit(league, [divergent, finalCreek]);
  const row = report.halfBoard.find(r => r.fixture === 'creek-bay')!;
  assert.equal(row.agreement, 'conflict');
  assert.deepEqual(row.bulletin?.score, [2, 0]);
  assert.deepEqual(row.final?.halfScore, [1, 0]);
  // Only the qualified finished final accumulates points.
  assert.equal(report.standings.find(r => r.team === 'creek')?.points, 3);
  const checked = checkReport(report, league, [divergent, finalCreek]);
  assert.equal(checked.matches, true);
});

test('compare reports bulletin source changes alongside match source changes', () => {
  const hb = bulletinPacket(creekHalf);
  const before = audit(league, [packet(second)]);
  const after = audit(league, [hb, packet(first), packet(second)]);
  const change = compareGroups(before, after);
  const bulletinChange = change.bulletins.find(item => item.fixture === 'creek-bay')!;
  assert.equal(bulletinChange.before, null);
  assert.equal(bulletinChange.after, decodeBulletin(hb).fingerprint);
  const sourceChange = change.sources.find(item => item.fixture === 'creek-bay')!;
  assert.equal(sourceChange.before, null);
  assert.equal(sourceChange.after, decodeMatchFingerprint(packet(first)));
  // The unchanged pine-creek final is not reported as a source change.
  assert.deepEqual(change.sources.map(item => item.fixture), ['creek-bay']);
  assert.deepEqual(change.bulletins.map(item => item.fixture), ['creek-bay']);
});

async function workspace(t: TestContext): Promise<Record<string, string>> {
  const folder = await mkdtemp(join(tmpdir(), 'pq-halftime-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const paths = Object.fromEntries(
    ['schedule','hbCreek','hbPine','hbBad','hbEarly','archive','goodArchive','report','draft','packed']
      .map(name => [name, join(folder, name)]),
  ) as Record<string, string>;
  await writeFile(paths.schedule, JSON.stringify(league));
  await writeFile(paths.hbCreek, bulletinPacket(creekHalf));
  await writeFile(paths.hbPine, bulletinPacket(pineHalf));
  await writeFile(paths.hbBad, corruptByte(bulletinPacket(creekHalf), 40));
  await writeFile(paths.hbEarly, bulletinPacket({
    ...creekHalf, serial: 21,
    actions: creekHalf.actions.map(a => (a.kind === 'half' ? { ...a, second: 299 } : a)),
  }));
  return { folder, ...paths };
}

function cli(args: string[], status = 0) {
  const run = spawnSync(process.execPath, ['dist/src/main.js', ...args], { encoding: 'utf8', timeout: 8000 });
  if (run.error) {
    throw run.error;
  }
  assert.equal(run.status, status, run.stdout + '\n' + run.stderr);
  return JSON.parse(status === 1 ? run.stderr : run.stdout);
}

test('CLI board, aliases, inventory and review expose bulletin provenance', async t => {
  const f = await workspace(t);
  const built = cli(['archive', f.schedule, f.archive, f.hbCreek, f.hbPine, f.hbCreek]);
  assert.equal(built.bulletins, 2);
  assert.equal(built.fixtures, 0);
  assert.equal(built.duplicates, 1);

  const board = cli(['bulletin', f.archive]);
  assert.equal(board.count, 2);
  assert.deepEqual(board.bulletins.map((b: { fixture: string; score: number[] }) => [b.fixture, b.score]),
    [['creek-bay', [1, 0]], ['pine-creek', [0, 0]]]);
  assert.equal(cli(['flash', f.archive, 'creek-bay']).board[0].bulletin.checksum,
    decodeBulletin(await readFile(f.hbCreek)).fingerprint);
  const group = cli(['group', f.archive, 'a']);
  assert.deepEqual(group.coverage.half.sort(), ['creek-bay', 'pine-creek']);
  assert.equal(group.bulletins.length, 2);
  assert.ok(group.rows.every((r: { played: number }) => r.played === 0));

  const inventory = cli(['inventory', f.archive]);
  const creekCopy = inventory.packets.find((x: { fixture: string; kind: string }) =>
    x.fixture === 'creek-bay' && x.kind === 'bulletin');
  assert.equal(creekCopy.appearances, 2);
  assert.equal(creekCopy.bytes, (await readFile(f.hbCreek)).length);

  cli(['review', f.archive, f.report]);
  assert.equal(cli(['check', f.archive, f.report]).matches, true);

  await writeFile(f.draft, JSON.stringify({
    match: 'creek-bay', recorder: 'field-one', serial: 7, kind: 'half-time',
    actions: creekHalf.actions.map(({ sequence: _sequence, ...row }) => row),
  }));
  cli(['pack', f.draft, f.packed]);
  const inspected = cli(['inspect', f.packed]);
  assert.equal(inspected.match, 'creek-bay');
  assert.equal(inspected.actions.at(-1).kind, 'half');
  assert.equal(cli(['pack-bulletin', f.draft, join(f.folder, 'explicit.pshb')]).kind, 'bulletin');
});

test('CLI corrupt or time-mismatched delivery keeps the previous valid bulletin archive', async t => {
  const f = await workspace(t);
  cli(['archive', f.schedule, f.goodArchive, f.hbCreek, f.hbPine]);
  const saved = await readFile(f.goodArchive);

  const bad = cli(['archive', f.schedule, f.goodArchive, f.hbCreek, f.hbBad], 1);
  assert.equal(bad.reason, 'invalid');
  assert.match(bad.error, /checksum/);
  assert.deepEqual(await readFile(f.goodArchive), saved);

  const early = cli(['archive', f.schedule, f.goodArchive, f.hbEarly], 1);
  assert.equal(early.reason, 'rules');
  assert.match(early.error, /half-time is out of sequence/);
  assert.deepEqual(await readFile(f.goodArchive), saved);

  const board = cli(['bulletin', f.goodArchive]);
  assert.equal(board.count, 2);
  assert.equal(board.bulletins[0]!.checksum, decodeBulletin(await readFile(f.hbCreek)).fingerprint);
  assert.equal(cli(['group', f.goodArchive, 'a']).rows[0].points, 0);
});

test('CLI mixed arrival with final re-delivery registers one final and preserves flash source', async t => {
  const f = await workspace(t);
  const finalFile = join(f.folder, 'final');
  await writeFile(finalFile, packet(first));
  const archive = join(f.folder, 'mixed');
  cli(['archive', f.schedule, archive, finalFile, f.hbCreek, f.hbCreek, finalFile]);
  const board = cli(['bulletin', archive, 'creek-bay']);
  assert.equal(board.bulletins[0].checksum, decodeBulletin(await readFile(f.hbCreek)).fingerprint);
  assert.equal(board.bulletins[0].final.checksum, decodeMatchFingerprint(await readFile(finalFile)));
  const group = cli(['group', archive, 'a']);
  assert.deepEqual(group.coverage.final, ['creek-bay']);
  assert.equal(group.rows.find((r: { team: string }) => r.team === 'creek').points, 3);
  const inventory = cli(['inventory', archive]);
  assert.equal(inventory.packets.filter((x: { kind: string }) => x.kind === 'match').length, 1);
  assert.equal(inventory.packets.filter((x: { kind: string }) => x.kind === 'bulletin').length, 1);
});

test('the two pitches both report half scores through the same board', () => {
  const report = audit(league, [bulletinPacket(bayHalf), bulletinPacket(creekHalf), bulletinPacket(pineHalf)]);
  const scores = Object.fromEntries(report.halfBoard.map(row => [row.fixture, row.halfScore]));
  assert.deepEqual(scores['creek-bay'], [1, 0]);
  assert.deepEqual(scores['pine-creek'], [0, 0]);
  assert.deepEqual(scores['bay-pine'], [0, 1]);
  const evidence = bulletinEvidence(report, 'a');
  assert.equal(evidence.bulletins.length, 3);
  assert.ok(evidence.bulletins.every(b => b.recordedBy === 'field-one' || b.recordedBy === 'field-two'));
});
