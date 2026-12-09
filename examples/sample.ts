import { encodeMatch, type MatchBundle } from '../src/bundle/match.js';
import { encodeBulletin, type HalfBulletin } from '../src/bundle/bulletin.js';
import type { Fixture, League, Team } from '../src/competition/register.js';

function school(id:string,caption:string):Team {
  return { id, group:'a',name:caption,sheet:[1,2,3,4,5,6].map(jersey=>({
    id:`${id}-${jersey}`,jersey,name:`合成队员 ${jersey}`,eligible:jersey!==6,
  })) };
}

function schedule(id:string,home:string,away:string,recorder:string):Fixture {
  return { id,home,away,recorder,half:300,maximum:750,substitutions:2,selections:[[1,2,3],[1,2,3]] };
}

export const league:League = {
  title:'河湾青少年联赛合成试赛',
  teams:[school('creek','小溪学校'),school('bay','湾边学校'),school('pine','松林学校')],
  fixtures:[
    schedule('creek-bay','creek','bay','field-one'),
    schedule('pine-creek','pine','creek','field-two'),
    schedule('bay-pine','bay','pine','field-one'),
  ],
};

export const first:MatchBundle = { match:'creek-bay',recorder:'field-one',serial:1,actions:[
  { sequence:1,second:0,kind:'start' },
  { sequence:2,second:34,kind:'goal',side:'home',actor:1,own:false },
  { sequence:3,second:155,kind:'card',side:'away',actor:2,card:'yellow' },
  { sequence:4,second:310,kind:'half' },
  { sequence:5,second:310,kind:'substitute',side:'home',out:1,into:4 },
  { sequence:6,second:310,kind:'resume' },
  { sequence:7,second:354,kind:'goal',side:'home',actor:4,own:false },
  { sequence:8,second:481,kind:'goal',side:'home',actor:3,own:true },
  { sequence:9,second:562,kind:'card',side:'away',actor:2,card:'yellow' },
  { sequence:10,second:610,kind:'finish' },
]};
export const second:MatchBundle = { match:'pine-creek',recorder:'field-two',serial:1,actions:[
  { sequence:1,second:0,kind:'start' },{ sequence:2,second:300,kind:'half' },
  { sequence:3,second:300,kind:'resume' },{ sequence:4,second:600,kind:'finish' },
]};
export const third:MatchBundle = { match:'bay-pine',recorder:'field-one',serial:2,actions:[
  { sequence:1,second:0,kind:'start' },
  { sequence:2,second:40,kind:'goal',side:'away',actor:3,own:false },
  { sequence:3,second:300,kind:'half' },{ sequence:4,second:300,kind:'resume' },
  { sequence:5,second:600,kind:'finish' },
]};
export function packet(bundle:MatchBundle=first):Buffer {
  return encodeMatch(structuredClone(bundle));
}
export function starting(bundle:MatchBundle=first,actions:number=4):MatchBundle {
  return {...bundle,actions:bundle.actions.slice(0,actions)};
}

// 半场快报（PSHB）：只登记上半场动作，并且必须收在 half 哨。
// creek-bay 的快报确认半场 [1,0]；pine-creek 与 bay-pine 分别确认 [0,0] 与 [0,1]。
// 快报与终场资料是不同文档，各自保留 recorder/serial/摘要出处。
export const creekHalf: HalfBulletin = {
  match:'creek-bay', recorder:'field-one', serial:1, actions:first.actions.slice(0,4),
};
export const pineHalf: HalfBulletin = {
  match:'pine-creek', recorder:'field-two', serial:1, actions:second.actions.slice(0,2),
};
export const bayHalf: HalfBulletin = {
  match:'bay-pine', recorder:'field-one', serial:3, actions:third.actions.slice(0,3),
};
export function bulletinPacket(bulletin:HalfBulletin=creekHalf):Buffer {
  return encodeBulletin(structuredClone(bulletin));
}
// Convenience aliases used by the half-time workflow examples and tests.
export const halfBulletin: HalfBulletin = creekHalf;
export const flashBulletin: HalfBulletin = creekHalf;
export const half: HalfBulletin = creekHalf;
export const bulletin: HalfBulletin = creekHalf;
export const halfTime: HalfBulletin = creekHalf;
export const halfPacket = bulletinPacket;
export const flashPacket = bulletinPacket;
