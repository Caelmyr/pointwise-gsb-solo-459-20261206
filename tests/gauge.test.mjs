import assert from 'node:assert/strict';
import {test} from 'node:test';
import {head,plates,profile,station,validate} from '../src/stock.mjs';
import {measure} from '../src/contact.mjs';
import {finished,mount,press} from '../src/carriage.mjs';
import {journal,tape,EMPTY,METER,LEVEL} from '../src/exchange.mjs';
import {reopen,seal} from '../src/session.mjs';
import {pointAt,viewRows} from '../src/panel.mjs';

const rail=(state,total=8)=>Array.from({length:total}).reduce(s=>press(s,{type:'lower'}),state);
const sample=(state,index)=>press(state,{type:'lower',index});
const curve=state=>state.readings.map(r=>r.height);

test('stock | every head fits its published signed geometry',()=>{
  assert.deepEqual(head('broad').offsets,[[-2,-3],[-1,-1],[0,0],[1,-1],[2,-3]]);
  assert.deepEqual(head('left').offsets,[[-1,-2],[0,0],[1,-5]]);
  assert.deepEqual(head('right').offsets,[[-1,-5],[0,0],[1,-2]]);
  assert.deepEqual(head('point').offsets,[[0,0]]);
});
test('stock | valid typed material is copied into an independent mount',()=>{
  const raw=[1,2,3,4,3,2,1,0];const chosen=validate(raw);raw[0]=4;
  assert.equal(chosen[0],1);assert.notEqual(raw,chosen);
});
test('stock | invalid station, inherited name or raw height is rejected',()=>{
  assert.throws(()=>station(8)); assert.throws(()=>station(-1));
  assert.throws(()=>head('toString'));assert.throws(()=>validate([0,0,0,0,0,0,0,7]));
});
test('stock | own comma-separated teaching plates accept spaces but reject gaps',()=>{
  assert.deepEqual(profile(' 1, 2, 3, 4, 3, 2, 1, 0 '),[1,2,3,4,3,2,1,0]);
  assert.throws(()=>profile('1,2,3,,3,2,1,0'));
});
test('stock | outside size is a stock error, even if every code is plausible',()=>{
  assert.throws(()=>validate(Array(7).fill(2)));
  assert.throws(()=>validate(Array(9).fill(2)));
  assert.throws(()=>validate(Array(8).fill(2.5)));
});
test('contact | the wide tip can read a nearby tall shoulder above a real lower axle point',()=>{
  const entry=measure(plates.reed.values,'broad',0);
  assert.equal(entry.height,4);
  assert.deepEqual(entry.contacts,[1]);
  assert.equal(entry.supported.find(item=>item.offset===0).material,1);
});
test('contact | an edge reports both actual tying supports with no mirror or wrap',()=>{
  const entry=measure(plates.tied.values,'broad',6);
  assert.equal(entry.height,2);
  assert.deepEqual(entry.contacts,[6,7]);
  assert.deepEqual(entry.supported.map(item=>item.source),[4,5,6,7]);
});
test('contact | the handed shoes record different values on the same notch',()=>{
  assert.equal(measure(plates.reed.values,'left',4).height,3);
  assert.equal(measure(plates.reed.values,'right',4).height,2);
});
test('contact | true point zero keeps its real material station in the contact proof',()=>{
  const entry=measure(plates.reed.values,'point',6);
  assert.equal(entry.height,0);
  assert.deepEqual(entry.contacts,[6]);
});
test('contact | all candidate elevations report their own material and drop',()=>{
  const entry=measure(plates.reed.values,'right',4);
  assert.deepEqual(entry.supported,[{source:3,offset:-1,material:5,drop:-5,elevation:0},{source:4,offset:0,material:2,drop:0,elevation:2},{source:5,offset:1,material:1,drop:-2,elevation:-1}]);
});
test('carriage | one lowering advances one true stop and does not read requested later addresses',()=>{
  const mounted=mount();const moved=sample(mounted,7);
  assert.equal(moved.next,1);assert.equal(moved.readings[0].index,0);
  assert.equal(mounted.readings.length,0);
});
test('carriage | two different material profiles give the same complete broad curve',()=>{
  const original=rail(mount());const shallow=rail(mount(plates.low.values));
  assert.deepEqual(curve(original),[4,5,5,5,4,2,2,3]);
  assert.deepEqual(curve(original),curve(shallow));
  assert.notDeepEqual(original.values,shallow.values);
});
test('carriage | an eight-stop shoe is finished with no ninth valid measurement',()=>{
  const full=rail(mount(plates.reed.values,'right'));
  assert.equal(finished(full),true);assert.throws(()=>sample(full,7));
  assert.deepEqual(curve(full),[3,5,5,5,2,1,1,3]);
});
test('carriage | repeat point touches count as separate physical actions',()=>{
  const mounted=mount(plates.reed.values,'point');
  const touched=sample(sample(mounted,4),4);
  assert.equal(touched.next,0);
  assert.deepEqual(touched.readings.map(({number,index})=>[number,index]),[[1,4],[2,4]]);
  assert.throws(()=>sample(touched,8));
});
test('carriage | point follows actual selected station order and uses no noisy broad height',()=>{
  const touched=sample(sample(mount(plates.reed.values,'point'),5),4);
  assert.deepEqual(touched.readings.map(({index,height})=>[index,height]),[[5,1],[4,2]]);
});
test('exchange | native width and height encode a true zero differently from missing',()=>{
  const raster=tape(sample(mount(plates.reed.values,'point'),6));
  assert.deepEqual([raster.width,raster.height],[8,7]);
  const bottom=(6*8)*4;
  assert.deepEqual([...raster.rgba.slice(bottom+5*4,bottom+6*4)],EMPTY);
  assert.deepEqual([...raster.rgba.slice(bottom+6*4,bottom+7*4)],METER);
});
test('exchange | true material difference can disappear from the raw broad PNG raster',()=>{
  assert.deepEqual(tape(rail(mount())),tape(rail(mount(plates.low.values))));
});
test('exchange | cropped heel of a pending track stays transparent without extrapolation',()=>{
  const partial=tape(rail(mount(plates.reed.values,'right'),4));
  const bottom=[...partial.rgba.slice(-32)];
  assert.deepEqual(bottom,[...Array(4).fill(LEVEL).flat(),...Array(4).fill(EMPTY).flat()]);
});
test('exchange | CSV can omit material contacts while retaining what is actually measured',()=>{
  const state=sample(mount(plates.tied.values,'point'),6);
  assert.equal(journal(state),'order,station,head,height\n1,6,point,2\n');
  assert.equal(journal(state,true),'order,station,head,height,contact_stations\n1,6,point,2,6\n');
});
test('exchange | actual equal contact ties are carried without arbitrary order deletion',()=>{
  const state=rail(mount(plates.tied.values));
  assert.match(journal(state,true),/\n7,6,broad,2,6\|7\n/);
});
test('session | half sweep reopens the actual fourth measurement and continues from the fifth',()=>{
  const begun=rail(mount(plates.reed.values,'right'),4);
  const restored=reopen(JSON.parse(JSON.stringify(seal(begun))));
  assert.deepEqual(restored,begun);
  assert.equal(restored.next,4);
  assert.deepEqual(rail(restored,4),rail(mount(plates.reed.values,'right')));
});
test('session | recording does not convert skipped sweep indices into genuine measurements',()=>{
  assert.throws(()=>reopen({...seal(mount()),actions:[{type:'lower',index:1}]}));
});
test('session | true zero point is still recorded after export import',()=>{
  const measured=sample(mount(plates.reed.values,'point'),6);
  assert.deepEqual(reopen(seal(measured)).readings,measured.readings);
});
test('session | arbitrary valid heights are retained exactly',()=>{
  const original=sample(mount([6,5,4,3,2,1,0,6],'point'),7);
  assert.deepEqual(reopen(seal(original)),original);
});
test('session | cached geometry and observed heights cannot override real replay',()=>{
  const state=sample(mount(),0);
  assert.deepEqual(reopen({...seal(state),next:7,readings:[]}),state);
  assert.throws(()=>reopen({...seal(state),values:null}));
});
test('panel | unmeasured plate starts with no selected physical contact',()=>{
  const selection=viewRows(mount(),null);
  assert.equal(selection.selectedReading,undefined);
  assert.equal(selection.marks.size,0);assert.equal(selection.cursor,0);
});
test('panel | history selection changes the reviewed contact without adding readings',()=>{
  const state=rail(mount(),4);
  const data=viewRows(state,2);
  assert.equal(data.selectedReading.index,1);
  assert.equal(data.marks.size,4);
  assert.equal(data.cursor,1);
});
test('panel | chart marks the real prior lower value on a point profile',()=>{
  const state=sample(mount(plates.reed.values,'point'),6);
  assert.equal(viewRows(state,null).marks.get(6),0);
  assert.deepEqual(viewRows(state,null).feet,[[0,0]]);
});
test('panel | plotted higher values move up without shifting the true column',()=>{
  assert.deepEqual(pointAt(4,0),{x:382,y:302});
  assert.deepEqual(pointAt(4,3),{x:382,y:200});
});
test('panel | new archived views use the actual handed foot geometry',()=>{
  const state=rail(mount(plates.reed.values,'left'),4);
  assert.deepEqual(viewRows(state,1).feet,[[-1,-2],[0,0],[1,-5]]);
});
