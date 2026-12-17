import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compare, computeEditRatio } from '../skills/viet-pro/scripts/lib/compare.mjs';
import { runGate } from '../skills/viet-pro/scripts/lib/gate.mjs';
import { readValidStamp, sha256Of } from '../skills/viet-pro/scripts/lib/stamp.mjs';

const cases=readFileSync(new URL('audit-630.tsv',import.meta.url),'utf8').trim().split(/\r?\n/u).slice(1);
assert.equal(cases.length,40);
for(const row of cases) {
  const [id,label,,a,b]=row.split('\t');
  const r=compare(a,b);
  if(label==='sai') assert.ok(r.differences.length+r.reviews.length>0,id+' silent');
  else assert.equal(r.differences.length,0,id+' false positive');
  if(id==='D01') assert.deepEqual(r.differences.map(d=>d.token),['18%']);
  if(id==='D23') assert.ok(r.differences.some(d=>d.kind==='source'));
}
assert.equal(compare('Học phí là 5 triệu đồng mỗi tháng.','Học phí mỗi tháng là 5 triệu đồng.').differences.length,0);
assert.ok(compare('Học phí mỗi tháng là 5 triệu đồng.','Học phí mỗi năm là 5 triệu đồng.').differences.some(d=>d.kind==='frequency'));
const changes=(x,y,options)=>compare(x,y,[],options).differences;
for (const [a,b] of [
 ['0,5 triệu đồng','500.000 đồng'],
 ['3,5 triệu đồng','3.500.000 đồng'],
 ['Hẹn 2/3/2027','Hẹn 02/03/2027'],
 ['Mức 25 %','Mức 25%'],
 ['Có 4 chi nhánh','Có bốn chi nhánh'],
]) {
  assert.equal(changes(a,b).length,0);
  assert.ok(changes(a,b,{strictFacts:true}).length>0);
}
for (const [a,b] of [
 ['Khách phải thanh toán.','Khách không phải thanh toán.'],
 ['Tỷ lệ ≤ 30%.','Tỷ lệ ≥ 30%.'],
 ['Hợp đồng 12 tháng.','Hợp đồng 12 ngày.'],
 ['Nhóm Nam đạt 50%. Nhóm Bắc đạt 70%.','Nhóm Nam đạt 70%. Nhóm Bắc đạt 50%.'],
 ['Gói A gồm 15 buổi. Gói B gồm 10 buổi.','Gói B gồm 15 buổi. Gói A gồm 10 buổi.'],
 ['Phí 1,5 tỷ đồng.','Phí 1,5 triệu đồng.'],
 ['Đơn giá 8 triệu mỗi tháng.','Đơn giá 8 triệu mỗi tuần.'],
 ['Khối lượng 2 kg.','Khối lượng 2 g.'],
 ['Tốc độ tăng 9% [3].','Tốc độ giảm 9% [3].']
]) assert.ok(changes(a,b).length>0,a);
assert.equal(computeEditRatio('a b c d','a x c d'),0.25);
const temp=mkdtempSync(join(tmpdir(),'vp630-'));
try {
  const path=join(temp,'post.md'), before=join(temp,'01-draft.md'),ticket=join(temp,'02-review-ticket.md');
  const opts={stampDir:join(temp,'cache'),noDecisions:true};
  const gate=extras=>runGate({filePath:path},{...opts,...extras});
  const verify=extras=>readValidStamp(path,{...opts,...extras});
  const text='Đợt tập huấn bắt đầu ngày mai.';
  for (const bad of ['',' \n','---\ntitle: Trống\n---\n','\u200B']) {
    writeFileSync(path,bad);
    assert.equal((await gate()).stage,'input');
  }
  writeFileSync(path,text);
  for(const channels of [0,-1,1.5,Infinity,'abc']) assert.equal((await gate({channels})).stage,'input');
  const li=await gate({platform:'linkedin'});
  const fb=await gate({platform:'facebook'});
  assert.ok(li.ok&&fb.ok);
  assert.notEqual(li.stamp_path,fb.stamp_path);
  assert.ok(existsSync(li.stamp_path));
  assert.equal(verify({platform:'linkedin'}).stamp.platform,'linkedin');
  assert.equal(verify({platform:'facebook'}).stamp.platform,'facebook');
  assert.equal(verify({channels:2}).valid,false);
  assert.equal(verify({forPublish:true}).valid,false);
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(verify({maxAgeMs:1}).reason,'stamp_expired');
  assert.equal((await gate({channels:3})).stage,'ticket');
  assert.equal(verify().valid,false);
  assert.equal(verify({platform:'facebook',forPublish:true}).valid,false);
  const review=sha=>writeFileSync(ticket,'reviewer: test-editor\nverdict: DUYỆT NỘI DUNG\nreviewed_sha256: '+sha+'\n'+
    'Đây là dữ liệu giả lập phục vụ kiểm tra tự động trong thư mục tạm. '.repeat(6));
  writeFileSync(before,'Nội dung trước khi sửa.');
  review(sha256Of(readFileSync(before)));
  assert.equal((await gate({channels:3})).stage,'ticket');
  review(sha256Of(text));
  const valid=await gate({channels:3,platform:'facebook',beforeText:text,beforePath:path});
  assert.ok(valid.publication_ready);
  assert.ok(verify({forPublish:true,platform:'facebook',channels:3}).valid);
  writeFileSync(ticket,'Thay đổi phiếu');
  assert.equal(verify({forPublish:true}).reason,'ticket_changed');
  const source=join(temp,'source.md');
  writeFileSync(source,text);
  await gate({beforeText:text,beforePath:source});
  writeFileSync(source,'Nguồn đã đổi');
  assert.equal(verify().reason,'source_changed');
  await gate();
  writeFileSync(join(temp,'.viet-pro.json'),JSON.stringify({house_style:false}));
  assert.equal(verify().reason,'config_changed');
} finally {rmSync(temp,{recursive:true,force:true});}
console.log('PASS 6.3.0 — 40 audit pairs, strict facts, scope, expiry, approval and dependency checks');
