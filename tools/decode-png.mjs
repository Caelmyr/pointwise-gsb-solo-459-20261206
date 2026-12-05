// Decode the 8x7 intake PNG with Node's zlib (no deps), report per-column dark mark row.
import {readFileSync} from 'node:fs';
import zlib from 'node:zlib';
const buf=readFileSync(process.argv[2]);
if(buf.readUInt32BE(0)!==0x89504e47) throw new Error('not png');
let off=8, width,height,idat=[];
while(off<buf.length){
  const len=buf.readUInt32BE(off); const type=buf.toString('ascii',off+4,off+8);
  const data=buf.subarray(off+8,off+8+len);
  if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);}
  if(type==='IDAT') idat.push(data);
  off+=12+len;
}
const raw=zlib.inflateSync(Buffer.concat(idat));
const bpp=4, stride=width*bpp;
const rgba=[];
let p=0;
for(let y=0;y<height;y++){
  const filter=raw[p++];
  const line=raw.subarray(p,p+stride); p+=stride;
  const out=Buffer.alloc(stride);
  for(let x=0;x<stride;x++){
    const cur=line[x];
    const a=x>=bpp?out[x-bpp]:0;
    const b=y>0?rgba[(y-1)*stride+x]:0;
    const c=(y>0&&x>=bpp)?rgba[(y-1)*stride+x-bpp]:0;
    let v;
    if(filter===0)v=cur;
    else if(filter===1)v=cur+a;
    else if(filter===2)v=cur+b;
    else if(filter===3)v=cur+((a+b)>>1);
    else if(filter===4){const pp=a+b-c;const pa=Math.abs(pp-a),pb=Math.abs(pp-b),pc=Math.abs(pp-c);const pr=pa<=pb&&pa<=pc?a:pb<=pc?b:c;v=cur+pr;}
    out[x]=v&255;
  }
  rgba.push(...out);
}
console.log('size',width,height);
for(let y=0;y<height;y++){
  let row='';
  for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    const [r,g,b,a]=rgba.slice(i,i+4);
    row += a===0?'.' : (r===31&&g===91&&b===102?'D':(r===219&&g===234?'L':'?'));
  }
  console.log(String(y).padStart(2),row);
}
// inferred height = 6 - dark row
const inferred=[];
for(let x=0;x<width;x++){
  let dark=-1;
  for(let y=0;y<height;y++){const i=(y*width+x)*4;if(rgba[i]===31&&rgba[i+1]===91&&rgba[i+2]===102)dark=y;}
  inferred.push(dark<0?null:6-dark);
}
console.log('inferred heights',JSON.stringify(inferred));
