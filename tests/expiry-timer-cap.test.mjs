// A browser timer longer than 2^31-1 ms (about 24.8 days) fires at once. A PRO member whose
// access runs more than 24.8 days out then saw the earnings deep dive locked (owner, 12/6).
// Every timer that ends PRO access, or a member-only view, must cap its delay.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
const files=[];
const walk=dir=>{for(const name of readdirSync(dir)){const path=join(dir,name);if(statSync(path).isDirectory())walk(path);else if(/\.(ts|tsx)$/.test(name))files.push(path);}};
walk('app');walk('lib');
test('timers that end PRO access cap their delay at 2^31-1 ms',()=>{
  const offenders=[];
  for(const file of files)for(const line of readFileSync(file,'utf8').split('\n'))
    if(/setTimeout\(/.test(line)&&/(accessExpiresAt|validUntil)\s*-\s*Date\.now\(\)/.test(line)&&!/2_?147_?483_?647/.test(line))offenders.push(`${file}: ${line.trim().slice(0,120)}`);
  assert.deepEqual(offenders,[]);
});
test('the earnings deep dive timer is capped',()=>{
  assert.match(readFileSync('app/research/companies/use-watch-earnings.ts','utf8'),/Math\.min\(value\.accessExpiresAt-Date\.now\(\),2_147_483_647\)/);
});
