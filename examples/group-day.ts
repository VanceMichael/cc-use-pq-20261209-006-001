import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  league, packet, second, third, starting,
  creekHalf, pineHalf, bayHalf, bulletinPacket,
} from './sample.js';

const folder=await mkdtemp(join(tmpdir(),'pitch-day-'));
const paths=Object.fromEntries(['schedule','first','second','third','partial','broken','archive','report',
  'hbCreek','hbPine','hbBay','hbCreekCopy','hbBroken','halfArchive','halfReport','mixedArchive'].map(x=>[x,join(folder,x)]));
function run(args:string[],expected=0) {
  const result=spawnSync(process.execPath,['dist/src/main.js',...args],{encoding:'utf8',timeout:8000});
  if (result.error) {
    throw result.error;
  }
  assert.equal(result.status,expected,result.stdout+'\n'+result.stderr);
  return JSON.parse(result.status===1 ? result.stderr : result.stdout);
}

try {
  await writeFile(paths.schedule,JSON.stringify(league));
  await writeFile(paths.first,packet());
  await writeFile(paths.second,packet(second));
  await writeFile(paths.third,packet(third));
  await writeFile(paths.partial,packet(starting()));
  await writeFile(paths.broken,packet().subarray(0,-1));
  await writeFile(paths.hbCreek,bulletinPacket(creekHalf));
  await writeFile(paths.hbPine,bulletinPacket(pineHalf));
  await writeFile(paths.hbBay,bulletinPacket(bayHalf));
  await writeFile(paths.hbCreekCopy,bulletinPacket(creekHalf));
  await writeFile(paths.hbBroken,bulletinPacket(creekHalf).subarray(0,-1));

  run(['archive',paths.schedule,paths.archive,paths.broken],1);
  run(['archive',paths.schedule,paths.archive,paths.first,paths.second]);
  run(['review',paths.archive,paths.report]);
  const saved=JSON.parse(await readFile(paths.report,'utf8'));
  const approved=run(['check',paths.archive,paths.report]);
  const replay=run(['score-at',paths.archive,'creek-bay','481']);
  assert.deepEqual(replay.score,[2,1]);
  assert.equal(approved.matches,true);
  assert.deepEqual(saved.standings.map((row:{team:string;points:number})=>[row.team,row.points]),
    [['creek',4],['pine',1],['bay',0]]);
  assert.equal(saved.coverage[0].allFinal,false);
  const proof=run(['bench',paths.archive,'creek']);
  assert.equal(proof.fixtures[0].exchanges[0].into,'creek-4');
  console.log(JSON.stringify({ validation:approved.matches,score:replay.score,leader:saved.standings[0].team,
    stillScheduled:saved.coverage[0].pending }));

  // 半场快报：两块场地中场先发，此时没有任何积分或出场。
  run(['archive',paths.schedule,paths.halfArchive,paths.hbCreek,paths.hbPine,paths.hbBay]);
  const flashOnly=run(['bulletin',paths.halfArchive]);
  assert.equal(flashOnly.count,3);
  const flashScores=Object.fromEntries(flashOnly.bulletins.map((b:{fixture:string;score:[number,number]})=>[b.fixture,b.score]));
  assert.deepEqual(flashScores['creek-bay'],[1,0]);
  assert.deepEqual(flashScores['pine-creek'],[0,0]);
  assert.deepEqual(flashScores['bay-pine'],[0,1]);
  const flashGroup=run(['group',paths.halfArchive,'a']);
  assert.ok(flashGroup.rows.every((row:{played:number;points:number})=>row.played===0 && row.points===0));
  assert.deepEqual(flashGroup.coverage.half.sort(),['bay-pine','creek-bay','pine-creek']);

  // 损坏的新快报使整次归档失败；既有快报档案原封不动，先前有效快报仍可查看。
  const halfBytes=await readFile(paths.halfArchive);
  const damaged=run(['archive',paths.schedule,paths.halfArchive,paths.hbCreek,paths.hbPine,paths.hbBay,paths.hbBroken],1);
  assert.equal(damaged.reason,'invalid');
  assert.deepEqual(await readFile(paths.halfArchive),halfBytes);
  assert.equal(run(['bulletin',paths.halfArchive,'creek-bay']).bulletins[0].score[0],1);

  // 终场资料稍后送到：文件顺序故意倒置，夹带快报再次转交与终场完整资料重发。
  run(['archive',paths.schedule,paths.mixedArchive,
    paths.first,paths.second,paths.third,
    paths.hbCreek,paths.hbPine,paths.hbBay,paths.hbCreekCopy,paths.first]);
  const mixedBoard=run(['bulletin',paths.mixedArchive]);
  assert.equal(mixedBoard.count,3);
  const creekFlash=mixedBoard.bulletins.find((b:{fixture:string})=>b.fixture==='creek-bay');
  assert.deepEqual(creekFlash.score,[1,0]);
  assert.equal(creekFlash.agreement,'consistent');
  const inventory=run(['inventory',paths.mixedArchive]);
  const creekFinalCopy=inventory.packets.find((row:{fixture:string;kind:string;appearances:number})=>
    row.fixture==='creek-bay' && row.kind==='match');
  assert.equal(creekFinalCopy.appearances,2);
  const creekBulletinCopy=inventory.packets.find((row:{fixture:string;kind:string;appearances:number})=>
    row.fixture==='creek-bay' && row.kind==='bulletin');
  assert.equal(creekBulletinCopy.appearances,2);
  assert.equal(creekFlash.final.checksum,creekFinalCopy.checksum);
  const mixedGroup=run(['group',paths.mixedArchive,'a']);
  assert.deepEqual(mixedGroup.coverage.final.sort(),['bay-pine','creek-bay','pine-creek']);
  assert.deepEqual(mixedGroup.rows.map((row:{team:string;points:number})=>[row.team,row.points]).sort(),
    [['bay',0],['creek',4],['pine',4]]);
  run(['review',paths.mixedArchive,paths.halfReport]);
  assert.equal(run(['check',paths.mixedArchive,paths.halfReport]).matches,true);
  console.log(JSON.stringify({ halftime:{ bulletins:flashOnly.count, creekHalf:creekFlash.score,
    agreement:creekFlash.agreement, finalRegisteredOnce:creekFinalCopy.appearances===2,
    standings:mixedGroup.rows.map((row:{team:string;points:number})=>[row.team,row.points]) } }));
} finally {
  await rm(folder,{recursive:true,force:true});
}
