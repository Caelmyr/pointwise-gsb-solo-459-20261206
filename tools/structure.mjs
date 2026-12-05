import {readFileSync} from 'node:fs';
const sols=JSON.parse(readFileSync(new URL('./solutions.json',import.meta.url),'utf8'));
const W=8;
for(let i=0;i<W;i++){
  const m=new Map();
  for(const s of sols) m.set(s[i],(m.get(s[i])??0)+1);
  console.log('station',i,'values',[...m.entries()].sort((a,b)=>a[0]-b[0]).map(([v,c])=>`${v}:${c}`).join(' '));
}
const reed=[1,5,5,5,2,1,0,3], low=[0,5,5,5,0,0,0,3];
console.log('reed in S0:',sols.some(s=>s.every((v,i)=>v===reed[i])));
console.log('low  in S0:',sols.some(s=>s.every((v,i)=>v===low[i])));
// free-variable structure: find which stations vary
// residual after old + right full curve for reed
import {heads} from '../src/stock.mjs';
import {measure} from '../src/contact.mjs';
const curve=(v,t)=>Array.from({length:8},(_,i)=>measure(v,t,i).height);
const rR=curve(reed,'right'), rL=curve(reed,'left'), rB=curve(reed,'broad');
console.log('reed broad',rB.join(','),' right',rR.join(','),' left',rL.join(','));
const remR=sols.filter(s=>curve(s,'right').join(',')===rR.join(','));
const remL=sols.filter(s=>curve(s,'left').join(',')===rL.join(','));
console.log('after old+right(reed):',remR.length,'shapes');
for(const s of remR) console.log('  ',s.join(','),'feet',s[4],s[5]);
console.log('after old+left(reed):',remL.length,'shapes');
for(const s of remL) console.log('  ',s.join(','),'feet',s[4],s[5]);
// prefixes of right sweep
for(const k of [1,2,3,4,5,6,7,8]){
  const obs=new Map(); for(let i=0;i<k;i++) obs.set(i,rR[i]);
  const rem=sols.filter(s=>[...obs].every(([i,h])=>measure(s,'right',i).height===h));
  const pairs=new Set(rem.map(s=>`${s[4]},${s[5]}`));
  const p4=new Set(rem.map(s=>s[4])), p5=new Set(rem.map(s=>s[5]));
  console.log(`right prefix ${k} stops -> remaining ${rem.length}, h4{${[...p4]}}, h5{${[...p5]}}, pairs ${pairs.size}`);
}
for(const k of [1,2,3,4,5,6,7,8]){
  const obs=new Map(); for(let i=0;i<k;i++) obs.set(i,rL[i]);
  const rem=sols.filter(s=>[...obs].every(([i,h])=>measure(s,'left',i).height===h));
  const pairs=new Set(rem.map(s=>`${s[4]},${s[5]}`));
  console.log(`left prefix ${k} stops -> remaining ${rem.length}, pairs ${pairs.size} [${[...pairs].join(' ')}]`);
}
