// Exact rational pad feasibility across the four receiver scales x all 12 old foot pairs.
function frac(s){
  if(typeof s==='number') return {n:s,d:1};
  const m=String(s).trim().match(/^(-?\d+)\/(\d+)$/);
  let n,d;
  if(m){n=+m[1];d=+m[2];} else {n=Math.round(Number(s)*1e9);d=1e9;}
  if(d<0){n=-n;d=-d;}
  const g=(a,b)=>b?g(b,a%b):Math.abs(a); const g0=g(n,d);
  return {n:n/g0,d:d/g0};
}
const add=(a,b)=>({n:a.n*b.d+b.n*a.d,d:a.d*b.d});
const sub=(a,b)=>({n:a.n*b.d-b.n*a.d,d:a.d*b.d});
const mul=(a,k)=>({n:a.n*k,d:a.d});
const le=(a,b)=>a.n*b.d<=b.n*a.d;
const ceilQ=q=>Math.ceil(q.n/q.d);
const floorQ=q=>Math.floor(q.n/q.d);
const fmt=q=>q.d===1?String(q.n):`${q.n}/${q.d}`;

const receivers={
  common:{4:{lo:'1',hi:'1'},5:{lo:'1',hi:'1'}},
  separate:{4:{lo:'0',hi:'0'},5:{lo:'2',hi:'2'}},
  spanning:{4:{lo:'9/10',hi:'11/10'},5:{lo:'9/10',hi:'11/10'}},
  missing:{4:{lo:'1',hi:'1'}},
};

function verdict(rcv,H){
  // H: {4:h4,5:h5}; returns per-foot t bounds and shared guarantee set
  const feet=Object.keys(H);
  const per={};
  let loT=-Infinity, hiT=Infinity, missing=false;
  for(const j of feet){
    const spec=rcv[j];
    if(!spec){per[j]={missing:true};missing=true;continue;}
    const lo=frac(spec.lo), hi=frac(spec.hi), h={n:H[j],d:1};
    // t >= H + 1 - lo ; t <= H + 2 - hi
    const tmin=ceilQ(sub(add(h,{n:1,d:1}),lo));
    const tmax=floorQ(sub(add(h,{n:2,d:1}),hi));
    per[j]={tmin,tmax, r:`[${fmt(lo)},${fmt(hi)}]`};
    loT=Math.max(loT,tmin); hiT=Math.min(hiT,tmax);
  }
  if(missing) return {kind:'pending-missing-foot',per,guaranteed:[],possible:[]};
  const gLo=Math.max(0,loT), gHi=Math.min(4,hiT);
  const guaranteed=[];
  for(let t=0;t<=4;t++) if(t>=gLo&&t<=gHi) guaranteed.push(t);
  // existence-only (some r in interval each foot) installable t:
  // per foot exists r in [lo,hi] with 1<=t+r-H<=2 -> r in [H+1-t, H+2-t] intersect [lo,hi]
  const possible=[];
  for(let t=0;t<=4;t++){
    let ok=true;
    for(const j of feet){
      const {lo,hi}=rcv[j]; const L=frac(lo),U=frac(hi); const h=H[j];
      const rNeedLo={n:h+1-t,d:1}, rNeedHi={n:h+2-t,d:1};
      const intersects = le(L,rNeedHi) && le(rNeedLo,U);
      if(!intersects){ok=false;break;}
    }
    if(ok) possible.push(t);
  }
  let kind;
  if(guaranteed.length) kind='guarantee';
  else if(possible.length) kind='install-only-pending';
  else kind='conflict-no-shared-pad';
  return {kind,per,guaranteed,possible,bound:[gLo,gHi]};
}

const pairs=[];
for(let h4=0;h4<=3;h4++) for(let h5=0;h5<=2;h5++) pairs.push({4:h4,5:h5});
for(const [name,rcv] of Object.entries(receivers)){
  console.log(`\n### ${name}`);
  for(const H of pairs){
    const v=verdict(rcv,H);
    console.log(`h4=${H[4]} h5=${H[5]} -> ${v.kind.padEnd(24)} guarantee t=[${v.guaranteed}] possible t=[${v.possible}] bounds=${v.bound?.join('..')} per=${JSON.stringify(v.per)}`);
  }
}
