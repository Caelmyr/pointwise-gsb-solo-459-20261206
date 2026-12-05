import {WIDTH,MAX_HEIGHT} from './stock.mjs';

export const METER=[31,91,102,255];
export const EMPTY=[0,0,0,0];
export const LEVEL=[219,234,232,255];

export function tape(state) {
  const lastRead=new Map(state.readings.map(reading=>[reading.index,reading.height]));
  const rows=MAX_HEIGHT+1;
  const rgba=Uint8ClampedArray.from(Array.from({length:rows},(_,y)=>Array.from({length:WIDTH},(_,x)=>{
    if (!lastRead.has(x) || rows-1-y>lastRead.get(x)) return EMPTY;
    return rows-1-y===lastRead.get(x)?METER:LEVEL;
  })).flat(2));
  return {width:WIDTH,height:rows,rgba};
}

export function journal(state, supports=false) {
  const header=['order','station','head','height'];
  if(supports) header.push('contact_stations');
  const lines=[header.join(',')];
  for(const reading of state.readings) {
    const record=[reading.number,reading.index,reading.tip,reading.height];
    if(supports) record.push(reading.contacts.join('|'));
    lines.push(record.join(','));
  }
  return lines.join('\n')+'\n';
}

export function photo({width,height,rgba}) {
  const canvas=document.createElement('canvas');
  canvas.width=width;
  canvas.height=height;
  const context=canvas.getContext('2d');
  context.putImageData(new ImageData(rgba,width,height),0,0);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Could not save the gauge tape.')),'image/png'));
}

export function download(name, blob) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=name;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
}
