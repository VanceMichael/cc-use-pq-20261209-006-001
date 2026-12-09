import { timingSafeEqual } from 'node:crypto';
import { digest, int, MatchError, Reader, Writer } from './wire.js';
import { MAX_BUNDLE, MAX_EVENTS, readAction, writeAction, type Action } from './match.js';

/**
 * 半场快报 (half-time bulletin / flash).
 *
 * A bulletin is an independent pitch-side document delivered at the half-time
 * whistle, before the full-time materials. It carries the same ordered action
 * vocabulary as a match bundle, but its stream is a complete first-half record
 * that must end on the `half` action. It certifies the confirmed half-time
 * score and keeps its own recorder/serial/checksum provenance; it is never a
 * standings result and never adds an appearance.
 */
export const BULLETIN_MAGIC = 'PSHB';
export const MAX_BULLETIN = MAX_BUNDLE;
const maxRecord = 640;

export interface HalfBulletin {
  match: string;
  recorder: string;
  serial: number;
  actions: Action[];
}

export type DecodedBulletin = HalfBulletin & { fingerprint: string };

export function encodeBulletin(bulletin: HalfBulletin): Buffer {
  const payload = new Writer();
  payload.reference(bulletin.match, 'fixture');
  payload.reference(bulletin.recorder, 'device');
  payload.u32(int(bulletin.serial, 'bulletin serial', 1, 0xffffffff));
  payload.u16(int(bulletin.actions.length, 'event count', 1, MAX_EVENTS));
  let remaining = MAX_BULLETIN - 42 - payload.build().length;
  for (const event of bulletin.actions) {
    const encoded = writeAction(event);
    remaining -= 2 + encoded.length;
    if (remaining < 0) {
      throw new MatchError('capacity', 'bulletin exceeds the allowed event budget');
    }
    payload.u16(encoded.length);
    payload.push(encoded);
  }
  const body = payload.build();
  const envelope = new Writer();
  envelope.push(Buffer.from(BULLETIN_MAGIC));
  envelope.u8(1);
  envelope.u8(0);
  envelope.u32(body.length);
  envelope.push(body);
  const content = envelope.build();
  return Buffer.concat([content, digest(content)]);
}

export function decodeBulletin(bytes: Buffer): DecodedBulletin {
  if (bytes.length > MAX_BULLETIN) {
    throw new MatchError('capacity', 'bulletin exceeds maximum byte count');
  }
  const envelope = new Reader(bytes);
  if (envelope.take(4).toString('ascii') !== BULLETIN_MAGIC) {
    throw new MatchError('invalid', 'unknown half-time bulletin magic', 0);
  }
  if (envelope.u8() !== 1 || envelope.u8() !== 0) {
    throw new MatchError('invalid', 'unsupported bulletin version or flags', 4);
  }
  const length = envelope.u32();
  if (length + 32 !== envelope.left) {
    throw new MatchError('invalid', 'bulletin length differs from declared size', 6);
  }
  const body = envelope.sub(length);
  const fingerprint = digest(bytes.subarray(0, -32));
  if (!timingSafeEqual(fingerprint, envelope.take(32))) {
    throw new MatchError('invalid', 'bulletin checksum mismatch', bytes.length - 32);
  }
  envelope.finish();
  const match = body.reference('fixture');
  const recorder = body.reference('device');
  const serial = int(body.u32(), 'bulletin serial', 1, 0xffffffff);
  const count = int(body.u16(), 'event count', 1, MAX_EVENTS);
  const actions: Action[] = [];
  for (let index = 0; index < count; index += 1) {
    const size = int(body.u16(), 'record byte count', 5, maxRecord);
    actions.push(readAction(body.sub(size)));
  }
  body.finish();
  return { match, recorder, serial, actions, fingerprint: fingerprint.toString('hex') };
}

// Descriptive aliases for the same half-time document contract.
export const encodeHalfBulletin = encodeBulletin;
export const decodeHalfBulletin = decodeBulletin;
export const encodeHalfTimeBulletin = encodeBulletin;
export const decodeHalfTimeBulletin = decodeBulletin;
export const encodeHalfReport = encodeBulletin;
export const decodeHalfReport = decodeBulletin;
export const encodeHalf = encodeBulletin;
export const decodeHalf = decodeBulletin;
export const encodeHalfTime = encodeBulletin;
export const decodeHalfTime = decodeBulletin;
export const encodeFlash = encodeBulletin;
export const decodeFlash = decodeBulletin;
export type FlashBundle = HalfBulletin;
export type DecodedFlash = DecodedBulletin;
export type HalfReport = HalfBulletin;
export type DecodedHalfReport = DecodedBulletin;
