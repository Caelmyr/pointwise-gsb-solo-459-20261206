// Scratch analysis: enumerate every true 8-cell shape in 0..6 compatible with the
// old broad-cap ticket, then inspect foot stations 4 and 5 and candidate new evidence.
// Uses the SHIPPED instrument semantics (src/contact.mjs) so geometry is identical.
import {heads} from '../src/stock.mjs';
import {measure} from '../src/contact.mjs';

const OLD=[4,5,5,5,4,2,2,3];
const W=8;

function curve(values,tip){
  return Array.from({length:W},(_,i)=>measure(values,tip,i).height);
}

// Brute-force enumeration with per-stop pruning against a head's reading curve.
function compatible(observed, tipName){
  const tip=heads[tipName];
  const sols=[];
  const h=new Array(W);
  // Precompute candidate elevation terms per stop: list of {source, elev(h[source],drop)}
  function candidatesAt(i){
    const out=[];
    for(const [off,drop] of tip.offsets){
      const s=i+off;
      if(s>=0&&s<W) out.push({s,drop});
    }
    return out;
  }
  const cand=Array.from({length:W},(_,i)=>candidatesAt(i));
  function okAt(i){
    // reading must equal observed[i]: max over known/unknown; unknown cells are 0..6
    // Prune via assigned values only where all sources assigned; else do cheap bound.
    let maxKnown=-Infinity; let allAssigned=true;
    const terms=[];
    for(const {s,drop} of cand[i]){
      if(h[s]===undefined){allAssigned=false; terms.push({s,drop,known:false});}
      else {const e=h[s]+drop; terms.push({s,drop,e,known:true}); maxKnown=Math.max(maxKnown,e);}
    }
    const target=observed[i];
    if(allAssigned){
      const m=Math.max(...terms.map(t=>t.e));
      return m===target;
    }
    // Unknown terms can reach 6+drop. Need max == target exactly eventually.
    // Upper bound on possible max: max(maxKnown, max over unknown (6+drop))
    let upper=maxKnown;
    for(const t of terms) if(!t.known) upper=Math.max(upper,6+t.drop);
    if(upper<target) return false;
    // Lower feasibility: can some term reach exactly target? A known term already == target is fine.
    const knownHit=terms.some(t=>t.known&&t.e===target);
    if(!knownHit){
      const canUnknownHit=terms.some(t=>!t.known && target-t.drop>=0 && target-t.drop<=6);
      if(!canUnknownHit) return false;
    }
    // Also no term may exceed target (would force max > target once assigned);
    // for known terms this is checked by maxKnown<=target:
    if(maxKnown>target) return false;
    return true;
  }
  let nodes=0;
  function rec(pos){
    nodes++;
    if(pos===W){
      for(let i=0;i<W;i++) if(!okAt(i)) return;
      sols.push([...h]);
      return;
    }
    for(let v=0;v<=6;v++){
      h[pos]=v;
      // check every constraint whose sources are all assigned OR partially via okAt bounds
      let good=true;
      for(let i=0;i<W;i++){
        // only evaluate constraints touching assigned prefix? okAt handles partial bounds
        if(!okAt(i)){good=false;break;}
      }
      if(good) rec(pos+1);
    }
    h[pos]=undefined;
  }
  rec(0);
  return {sols,nodes};
}

const t0=Date.now();
const {sols,count}= (()=>{const r=compatible(OLD,'broad');return {sols:r.sols,count:r.sols.length};})();
console.log('broad-compatible shapes:',count,'in',Date.now()-t0,'ms');

const h4=new Map(), h5=new Map(), pair=new Map();
const pairExamples=new Map();
for(const s of sols){
  h4.set(s[4],(h4.get(s[4])??0)+1);
  h5.set(s[5],(h5.get(s[5])??0)+1);
  const k=`${s[4]},${s[5]}`;
  pair.set(k,(pair.get(k)??0)+1);
  if(!pairExamples.has(k)) pairExamples.set(k,s);
}
console.log('possible h4:',[...h4.entries()].sort((a,b)=>a[0]-b[0]));
console.log('possible h5:',[...h5.entries()].sort((a,b)=>a[0]-b[0]));
console.log('joint (h4,h5) counts:');
for(const [k,c] of [...pair.entries()].sort()) console.log('  ',k,'x',c,'e.g.',pairExamples.get(k).join(','));

// For each compatible shape, what do full left/right sweeps read? Aggregate distinct
// foot-recovery capability: after adding the full shoe curve, how many shapes share
// (old b + shoe curve)? And do feet become unique?
for(const shoe of ['left','right']){
  const groups=new Map();
  for(const s of sols){
    const c=curve(s,shoe).join(',');
    if(!groups.has(c)) groups.set(c,[]);
    groups.get(c).push(s);
  }
  console.log(`\n== ${shoe} full sweep: ${groups.size} distinct curves among old-compatible shapes ==`);
  let footUnique=0, bothFootPairUnique=0, maxGroup=0;
  const unresolved=[];
  for(const [c,arr] of groups){
    maxGroup=Math.max(maxGroup,arr.length);
    const p4=new Set(arr.map(s=>s[4])), p5=new Set(arr.map(s=>s[5]));
    const pp=new Set(arr.map(s=>`${s[4]},${s[5]}`));
    if(p4.size===1&&p5.size===1) footUnique++;
    if(pp.size===1) bothFootPairUnique++;
    if(pp.size>1) unresolved.push({curve:c,size:arr.length,p4:[...p4],p5:[...p5],pairs:[...pp]});
  }
  console.log('groups where both feet uniquely pinned:',bothFootPairUnique,'/',groups.size,' max group size',maxGroup);
  for(const u of unresolved.slice(0,12)) console.log('  UNRESOLVED',u);
}

// One point tap at station 4 or 5: trivially exact. One tap only at 4 leaves h5 per old set.
console.log('\nOne point tap at 4 pins h4 =',[...h4.keys()]);
console.log('After point@4=v, possible h5 conditional:');
for(const v of [...h4.keys()].sort((a,b)=>a-b)){
  const m=new Map();
  for(const s of sols) if(s[4]===v) m.set(s[5],(m.get(s[5])??0)+1);
  console.log('  h4='+v,'-> h5',[...m.entries()].sort((a,b)=>a[0]-b[0]));
}
console.log('After point@5=v, possible h4 conditional:');
for(const v of [...h5.keys()].sort((a,b)=>a-b)){
  const m=new Map();
  for(const s of sols) if(s[5]===v) m.set(s[4],(m.get(s[4])??0)+1);
  console.log('  h5='+v,'-> h4',[...m.entries()].sort((a,b)=>a[0]-b[0]));
}

// Save full solution set for the report/module cross-check (JSON lines)
import {writeFileSync} from 'node:fs';
writeFileSync(new URL('./solutions.json',import.meta.url),JSON.stringify(sols));
console.log('\nsaved',sols.length,'solutions to tools/solutions.json');
