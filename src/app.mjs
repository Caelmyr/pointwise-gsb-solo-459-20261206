import {head,plates,profile,WIDTH} from './stock.mjs';
import {finished,mount,press} from './carriage.mjs';
import {download,journal,photo,tape} from './exchange.mjs';
import {reopen,seal,storage} from './session.mjs';
import {plot,viewRows} from './panel.mjs';
import {initHandover} from './handover-ui.mjs';

const byId=name=>document.getElementById(name);
const status=byId('status');
const scope=byId('scope');
const inspect=byId('inspect');
const selectedHead=byId('head');
const stockSwitch=byId('show-stock');
let state=mount();
let selected=null;
try {
  const record=localStorage.getItem(storage);
  if(record) state=reopen(JSON.parse(record));
} catch {status.textContent='The local run could not be restored.';}

function setStock(){
  byId('profile').value=state.values.join(', ');
  byId('preset').value=Object.entries(plates).find(([,item])=>item.values.every((value,index)=>value===state.values[index]))?.[0]??'custom';
  selectedHead.value=state.tip;
  headInfo();
}

function headInfo(){
  const data=head(selectedHead.value);
  byId('head-info').textContent=`Station offsets / drops   ${data.offsets.map(([x,h])=>`${x}/${h}`).join(' · ')}`;
}

function row(reading){
  const node=document.createElement('tr');
  node.dataset.index=reading.index;
  node.dataset.order=reading.number;
  const values=[reading.number,reading.index,head(reading.tip).label,reading.height,stockSwitch.checked?reading.contacts.join(', '):'Hidden'];
  node.append(...values.map(item=>{const cell=document.createElement('td');cell.textContent=item;return cell;}));
  return node;
}

function render(){
  const data=viewRows(state,selected);
  const isPoint=state.tip==='point';
  const complete=finished(state);
  byId('summary').textContent=`${head(state.tip).label} · ${state.readings.length} actual contacts`;
  byId('motion').textContent=complete?'Run complete.':(isPoint?'Choose a station for each individual touch.':`Next unmeasured stop ${state.next} of ${WIDTH-1}.`);
  byId('point-settings').hidden=!isPoint;
  byId('lower').textContent=isPoint?'Lower point stylus':'Lower at next stop';
  byId('lower').disabled=complete;
  byId('empty').hidden=state.readings.length>0;
  inspect.replaceChildren(new Option('Latest contact',''),...state.readings.map(item=>new Option(`Touch ${item.number} · Station ${item.index}`,item.number)));
  inspect.value=selected===null?'':selected;
  const current=data.selectedReading;
  byId('check').textContent=current?`Station ${current.index} · Height ${current.height}${stockSwitch.checked ? ` · Touches ${current.contacts.join(', ')}` : ''}`:'No actual touch recorded yet.';
  byId('measurements').replaceChildren(...state.readings.map(row));
  plot(scope,state,selected,!stockSwitch.checked);
}

function update(action, reset=false){
  try{
    state=action();selected=null;status.textContent='';
    if(reset) setStock();
    try{localStorage.setItem(storage,JSON.stringify(seal(state)));}
    catch{status.textContent='Use Save run to keep your measurements. Local storage is unavailable.';}
    render();
  }catch(error){status.textContent=error.message;}
}

byId('preset').addEventListener('change',event=>{
  if(event.target.value!=='custom') byId('profile').value=plates[event.target.value].values.join(', ');
});
byId('profile').addEventListener('input',()=>byId('preset').value='custom');
selectedHead.addEventListener('change',headInfo);
byId('mount').addEventListener('submit',event=>{
  event.preventDefault();update(()=>mount(profile(byId('profile').value),selectedHead.value),true);
});
byId('lower').addEventListener('click',()=>update(()=>press(state,{type:'lower',index:Number(byId('position').value)})));
inspect.addEventListener('change',()=>{selected=inspect.value===''?null:Number(inspect.value);render();});
stockSwitch.addEventListener('change',render);
byId('save').addEventListener('click',()=>download('groove-gauge-run.json',new Blob([JSON.stringify(seal(state),null,2)+'\n'],{type:'application/json'})));
byId('open').addEventListener('click',()=>byId('file').click());
byId('file').addEventListener('change',async event=>{
  const file=event.target.files[0];if(!file)return;
  try{
    if(file.size>16_000) throw new Error('The run record is too large.');
    const source=JSON.parse(await file.text());
    update(()=>reopen(source),true);
  }catch(error){status.textContent=error.message;}
  finally{event.target.value='';}
});
byId('image').addEventListener('click',async()=>{
  try{download('groove-gauge-tape.png',await photo(tape(state)));}
  catch(error){status.textContent=error.message;}
});
for(const [button,verbose] of [['height-log',false],['contact-log',true]]){
  byId(button).addEventListener('click',()=>download(`groove-gauge-${verbose?'contacts':'heights'}.csv`,new Blob([journal(state,verbose)],{type:'text/csv'})));
}
setStock();render();
initHandover();
