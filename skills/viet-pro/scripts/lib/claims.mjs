// Conservative, deterministic Vietnamese claim checks. Never treat coverage as a truth score.
const SCALE = { nghìn: 3, ngàn: 3, triệu: 6, tỷ: 9, tỉ: 9 };
const units = /^(?:phần trăm|điểm phần trăm|triệu|tỷ|tỉ|nghìn|ngàn|đồng|kg|mg|g|tấn|km|m|cm|mm|ml|lít|giờ|phút|giây|ngày|tuần|tháng|năm|buổi|quý|đơn hàng|đơn|khách hàng|khách|học viên|người|nhân viên|doanh nghiệp|hồ sơ|hợp đồng|sản phẩm|phòng|chi nhánh|tài khoản|lượt|suất|máy|vé|lần)(?![\p{L}\p{N}])/iu;
const anchors = /(?:^|\s)(đạt|tăng|giảm|chiếm|gồm|nhận|là|có|trả|giá|bán|mua|lãi|lỗ|chịu|hoàn thành|sản xuất|còn)(?=\s|$)/gu;
const polarity = /(?:^|\s)(tăng|giảm|lãi|lỗ|trước|sau|trên|dưới|tối đa|tối thiểu|không quá|ít nhất|nhiều nhất|chưa đến|hơn)(?=\s|$)/gu;
const DIGIT = 'một|mốt|hai|ba|bốn|tư|năm|lăm|sáu|bảy|bẩy|tám|chín';
const compound = new RegExp('(?<![\\p{L}\\p{N}])(?:mười|(?:'+DIGIT+') mươi) (?:'+DIGIT+')(?![\\p{L}\\p{N}])','gu');

export function semanticText(text) {
  // Only expand unambiguous amounts, with a money unit. Keep leading zeroes in IDs.
  return text.normalize('NFC')
    .replace(/(?<![\p{L}\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\p{L}\d/])/gu,
      (s,d,m,y) => +d>=1 && +m>=1 && +m<=12 && +d<=new Date(Date.UTC(+y,+m,0)).getUTCDate()
        ? [d.padStart(2,'0'),m.padStart(2,'0'),y].join('/') : s)
    .replace(/(?<![\p{L}\d.,])(\d+)(?:[.,](\d{1,2}))?\s+(nghìn|ngàn|triệu|tỷ|tỉ)\s+(đồng|vnd|usd|đ|₫)(?![\p{L}\d])/giu,
      (_,n,f,k,u) => (n + (f || '').padEnd(SCALE[k.toLowerCase()],'0')).replace(/^0+(?=\d)/u,'') + ' ' + u)
    .replace(/(?<![\p{L}\p{N}])(?:tối đa|không quá|nhiều nhất)(?!\p{L})/giu,'tối đa')
    .replace(/(?<![\p{L}\p{N}])(?:tối thiểu|ít nhất)(?!\p{L})/giu,'tối thiểu');
}

// Preserve citations as their own tokens. Keep offsets stable for surrounding words.
export function numericText(text) {
  return text.replace(/\[[^\]\n]+\](?!\()|https?:\/\/[^\s)>\]]+/gu, s=>' '.repeat(s.length));
}

function bag(xs) { return [...xs].sort().join(' | '); }

function claims(text, pattern, canon) {
  const facts = new Map();
  for (const raw of text.normalize('NFC').toLowerCase().split(/(?:[!?;\n]+|[.,](?!\d)|\s+(?:còn|trong khi|nhưng)\s+)/u)) {
    const line = numericText(raw);
    const refs = [...raw.matchAll(/\[(\d+)\](?!\()/gu)].map(m=>m[1]);
    const hits = [...line.matchAll(pattern)];
    for (let i=0;i<hits.length;i++) {
      const m=hits[i], key=canon(m[0]);
      const pre=line.slice(i ? hits[i-1].index+hits[i-1][0].length : 0,m.index).trim();
      const tail=line.slice(m.index+m[0].length,hits[i+1]?.index).trim();
      const unit=tail.match(units)?.[0] || '';
      const cadenceText=hits.length===1 ? line : tail;
      const frequency=cadenceText.match(/(?:^|\s)(?:mỗi\s+|hàng\s+|trên\s+|\/\s*)(giờ|ngày|tuần|tháng|quý|năm|buổi|người|lần)(?!\p{L})/u)?.[1] || '';
      const op=pre.match(/(?:^|[\s(])([+−-]|[<>]=?|≥|≤|±)$/u)?.[1]?.replace('−','-').replace('>=','≥').replace('<=','≤') || '';
      const pred=[...pre.matchAll(anchors)].at(-1);
      const subject=(pred ? pre.slice(0,pred.index) : pre).replace(/^[#*•\s]+/u,'').trim();
      const direction=[...pre.matchAll(polarity)].at(-1)?.[1] || '';
      const source=hits.length===1 ? bag(refs) : bag(
        [...raw.slice(m.index+m[0].length,hits[i+1]?.index).matchAll(/\[(\d+)\](?!\()/gu)].map(v=>v[1]));
      if (!facts.has(key)) facts.set(key,[]);
      facts.get(key).push({unit,frequency,op,subject,direction,source});
    }
  }
  return facts;
}

export function compareClaims(a,b,pattern,canon) {
  const differences=[], reviews=[];
  const warn=(kind,token,x,y)=>reviews.push({kind,token,before:[x],after:[y]});
  const fail=(kind,token,x,y)=>differences.push({kind,token,before:x||'∅',after:y||'∅'});
  const left=claims(a,pattern,canon), right=claims(b,pattern,canon);
  const subjects = m=>new Set([...m.values()].flat().map(v=>v.subject).filter(Boolean));
  const shared=subjects(left), other=subjects(right);
  for(const [key,x] of left) {
    const y=right.get(key);
    if(!y || x.length!==y.length) continue;
    for(const field of ['unit','frequency','op','source']) {
      const old=bag(x.map(v=>v[field])), next=bag(y.map(v=>v[field]));
      if(old===next) continue;
      // A date or a second value in a rewritten sentence can move the citation.
      if((field==='source'||field==='unit') && (!old||!next)) warn(field,key,old,next);
      else fail(field,key,old,next);
    }
    const old=bag(x.map(v=>v.subject)), next=bag(y.map(v=>v.subject));
    if(old!==next && old && next) {
      if(x.every(v=>other.has(v.subject)) && y.every(v=>shared.has(v.subject))) fail('assignment',key,old,next);
      else if(!old.includes(next) && !next.includes(old)) warn('subject',key,old,next);
    }
    if(x.length>1 && old===next) {
      const binding=v=>[v.subject,v.direction,v.unit,v.frequency,v.op,v.source].join(' / ');
      if(bag(x.map(binding))!==bag(y.map(binding))) fail('binding',key,bag(x.map(binding)),bag(y.map(binding)));
    }
  }
  const norm=s=>s.normalize('NFC').toLowerCase().replace(/\s+/gu,' ').trim();
  const l=norm(a),r=norm(b);
  const count=(s,re)=>[...s.matchAll(re)].length;
  const neg=/(?<!\p{L})(?:không(?!\s+(?:chỉ|những|quá|dưới|trên|ít|hơn|kém)(?!\p{L}))|chẳng|cấm|không được)(?!\p{L})/gu;
  if(count(l,neg)!==count(r,neg)){
    const same=l.replace(neg,'').replace(/\s+/gu,' ').trim()===r.replace(neg,'').replace(/\s+/gu,' ').trim();
    (same?fail:warn)('negation','phủ định',String(count(l,neg)),String(count(r,neg)));
  }
  const words=s=>bag([...s.matchAll(compound)].filter(m=>units.test(s.slice(m.index+m[0].length).trim())).map(m=>m[0]));
  const wl=words(l), wr=words(r);
  if(wl!==wr) {
    const exactSwap=wl && wr && l.replace(compound,'#')===r.replace(compound,'#');
    (exactSwap?fail:warn)('number_word','số ghép',wl,wr);
  }
  const roles=s=>bag([...s.matchAll(/(?:^|[.;!?,]\s*|\s+và\s+)(bên\s+(?:mua|bán|thuê|cho thuê|giao|nhận)|người\s+(?:mua|bán|thuê)|khách hàng|nhà cung cấp)\s+((?:không\s+)?(?:chịu|thanh toán|chi trả|phải|có trách nhiệm|bồi thường|trả|được)\s+[^.;!?,]+)/gu)].map(m=>m[1]+' → '+m[2]));
  const prev=roles(l),now=roles(r);
  if(prev!==now) {
    const actor=s=>bag(s.split(' | ').map(v=>v.split(' → ')[0]));
    const duty=s=>bag(s.split(' | ').map(v=>v.split(' → ')[1]));
    (prev&&now&&(actor(prev)!==actor(now)||duty(prev)===duty(now)) ? fail:warn)('responsibility','nghĩa vụ',prev,now);
  }
  for(const [from,to] of [['dự kiến','cam kết'],['có thể','chắc chắn'],['một số','tất cả'],['một số','toàn bộ']]){
    if(l.includes(from)&&!r.includes(from)&&r.includes(to)&&!l.includes(to)) fail('commitment',from,from,to);
  }
  return {differences,reviews};
}
