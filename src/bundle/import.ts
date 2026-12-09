import { encodeMatch, MAX_EVENTS, MAX_SECOND, type Action } from './match.js';
import { encodeBulletin, type HalfBulletin } from './bulletin.js';
import { int, key, MatchError, name } from './wire.js';
import { list, object } from '../competition/register.js';

function side(value: unknown): 'home' | 'away' {
  if (value !== 'home' && value !== 'away') {
    throw new MatchError('invalid','participant side must be home or away');
  }
  return value;
}

export function action(value: unknown,index: number): Action {
  const data = object(value,'match action');
  const base = { sequence:index+1,second:int(data.second,'event time',0,MAX_SECOND) };
  if (data.sequence !== undefined && data.sequence !== base.sequence) {
    throw new MatchError('invalid','sequence does not match written order');
  }
  const kind = data.kind;
  switch (kind) {
    case 'start':
    case 'half':
    case 'resume':
    case 'finish':
      return {...base,kind};
    case 'goal':
      if (typeof data.own !== 'boolean') {
        throw new MatchError('invalid','goal must indicate whether it was an own goal');
      }
      return {...base,kind,side:side(data.side),actor:int(data.actor,'player jersey',1,99),own:data.own};
    case 'card':
      if (data.card !== 'red' && data.card !== 'yellow') {
        throw new MatchError('invalid','unknown card type');
      }
      return {...base,kind,side:side(data.side),actor:int(data.actor,'player jersey',1,99),card:data.card};
    case 'substitute':
      return {...base,kind,side:side(data.side),out:int(data.out,'outgoing jersey',1,99),
        into:int(data.into,'incoming jersey',1,99)};
    case 'remark':
      return {...base,kind,text:name(data.text,'technical remark',512)};
    default:
      throw new MatchError('invalid','unknown match event');
  }
}

export function compileActionList(value: unknown): Action[] {
  return list(value,'event',1,MAX_EVENTS).map((item,index)=>action(item,index));
}

const bulletinMarkers = new Set([
  'bulletin','half-bulletin','half_bulletin','halfbull','half',
  'halftime','half-time','half_time','flash','half-flash','half_flash',
  'express','half-report','half_report','halfreport','half-time-report',
  'half_time_report','halftimereport','半场快报','快报',
]);

function normalizeMarker(value: string): string {
  return value.trim().toLowerCase().replace(/[_\s]+/g,'-');
}

function isBulletinMarker(value: string): boolean {
  const normalized = normalizeMarker(value);
  if (bulletinMarkers.has(normalized)) {
    return true;
  }
  if (normalized.includes('快报') || normalized.includes('bulletin') ||
      normalized.includes('flash') || normalized.includes('express')) {
    return true;
  }
  const compact = normalized.replace(/-/g,'');
  return compact === 'half' || compact === 'halftime' ||
    compact === 'halfreport' || compact === 'halftimereport';
}

/** A JSON document may declare itself as the half-time flash instead of a full log. */
export function isBulletinDocument(data: Record<string,unknown>): boolean {
  if (data.bulletin === true || data.flash === true || data.halfBulletin === true ||
      data.isBulletin === true) {
    return true;
  }
  for (const field of ['kind','type','document','stage','record','role','recordType','docType','documentType']) {
    const value = data[field];
    if (typeof value === 'string' && isBulletinMarker(value)) {
      return true;
    }
  }
  return false;
}

export function compileBulletin(value: unknown): Buffer {
  const data = object(value,'editable half-time bulletin');
  const bulletin: HalfBulletin = {
    match:key(data.match,'fixture reference'),
    recorder:key(data.recorder,'recorder reference'),
    serial:int(data.serial,'device serial',1,0xffffffff),
    actions:compileActionList(data.actions),
  };
  return encodeBulletin(bulletin);
}

export function compileBundle(value: unknown): Buffer {
  const data = object(value,'editable match bundle');
  if (isBulletinDocument(data)) {
    return compileBulletin(data);
  }
  return encodeMatch({
    match:key(data.match,'fixture reference'),
    recorder:key(data.recorder,'recorder reference'),
    serial:int(data.serial,'device serial',1,0xffffffff),
    actions:compileActionList(data.actions),
  });
}
