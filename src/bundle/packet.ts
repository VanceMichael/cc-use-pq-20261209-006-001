import { MatchError } from './wire.js';
import { decodeMatch, type DecodedMatch } from './match.js';
import { decodeBulletin, type DecodedBulletin } from './bulletin.js';

export type PacketKind = 'match' | 'bulletin';

export type DecodedPacket =
  | ({ kind: 'match' } & DecodedMatch)
  | ({ kind: 'bulletin' } & DecodedBulletin);

export function packetKind(bytes: Buffer): PacketKind | null {
  const magic = bytes.subarray(0, 4).toString('ascii');
  if (magic === 'PSLG') {
    return 'match';
  }
  if (magic === 'PSHB') {
    return 'bulletin';
  }
  return null;
}

/**
 * Dispatch an archive member by its envelope magic. Match logs (PSLG) are the
 * full or provisional event record; half-time bulletins (PSHB) are the
 * separate first-half flash document. Both carry the same fixture/device/
 * serial identity fields and a trailing content digest.
 */
export function decodePacket(bytes: Buffer): DecodedPacket {
  const kind = packetKind(bytes);
  if (kind === 'match') {
    return { kind, ...decodeMatch(bytes) };
  }
  if (kind === 'bulletin') {
    return { kind, ...decodeBulletin(bytes) };
  }
  throw new MatchError('invalid', 'unknown evidence packet magic', 0);
}
