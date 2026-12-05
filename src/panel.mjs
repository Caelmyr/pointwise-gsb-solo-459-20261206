import {head, WIDTH, MAX_HEIGHT} from './stock.mjs';

export const palette={ink:'#193936',dim:'#68847d',paper:'#fbf8eb',grid:'#dae7d8',profile:'#9cb8a5',top:'#31564b',point:'#a83e33',tip:'#265969',sweep:'#cc6d35'};
export function viewRows(state, selected) {
  const newest=state.readings.at(-1);
  const selectedReading=selected===null?newest:state.readings.find(row=>row.number===selected);
  const marks=new Map(state.readings.map(r=>[r.index,r.height]));
  const x=selectedReading?.index ?? (state.tip==='point' ? 0 : Math.min(WIDTH-1,state.next));
  return {selectedReading,marks,cursor:x,feet: selectedReading ? head(selectedReading.tip).offsets : []};
}

export function pointAt(x,y){
  return {x:70+x*78,y:302-y*34};
}

function label(context,message,x,y,color=palette.dim){
  context.fillStyle=color;
  context.fillText(message,x,y);
}

export function plot(canvas,state,selected,hideMaterial=false){
  const context=canvas.getContext('2d');
  context.clearRect(0,0,canvas.width,canvas.height);
  context.fillStyle=palette.paper;context.fillRect(0,0,canvas.width,canvas.height);
  context.font='15px ui-monospace, monospace';context.textAlign='center';
  for(let y=0;y<=MAX_HEIGHT;y++){
    const row=pointAt(0,y).y;
    context.strokeStyle=palette.grid;context.beginPath();context.moveTo(43,row);context.lineTo(645,row);context.stroke();
    label(context,String(y),23,row+5);
  }
  for(let x=0;x<WIDTH;x++){
    const p=pointAt(x,0);
    label(context,String(x),p.x,334);
    if(hideMaterial)continue;
    const h=state.values[x];const top=pointAt(x,h).y;
    context.fillStyle=palette.profile;context.fillRect(p.x-22,top,44,p.y-top);
    context.fillStyle=palette.top;context.fillRect(p.x-22,top-2,44,4);
  }
  const view=viewRows(state,selected);
  context.strokeStyle=palette.sweep;context.lineWidth=2;
  for(const [x,height] of view.marks){
    const center=pointAt(x,height);
    context.beginPath();context.arc(center.x,center.y,6,0,Math.PI*2);context.stroke();
  }
  const reading=view.selectedReading;
  if(!reading)return;
  const point=pointAt(reading.index,reading.height);
  context.strokeStyle=palette.tip;
  context.beginPath();context.moveTo(point.x,44);context.lineTo(point.x,point.y);context.stroke();
  context.save();
  context.beginPath();context.rect(43,39,602,267);context.clip();
  context.beginPath();
  view.feet.forEach(([offset,drop],order)=>{
    const foot=pointAt(reading.index+offset,reading.height-drop);
    if(order===0) context.moveTo(foot.x,foot.y);
    else context.lineTo(foot.x,foot.y);
  });
  context.stroke();context.restore();
  if(hideMaterial)return;
  for(const index of reading.contacts){
    const support=pointAt(index,state.values[index]);
    context.fillStyle=palette.point;
    context.beginPath();context.arc(support.x,support.y,5,0,Math.PI*2);context.fill();
  }
}
