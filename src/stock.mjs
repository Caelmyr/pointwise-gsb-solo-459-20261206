export const WIDTH=8;
export const MAX_HEIGHT=6;
export const plates=Object.freeze({
  reed:Object.freeze({label:'Reed notch',values:Object.freeze([1,5,5,5,2,1,0,3])}),
  low:Object.freeze({label:'Low notch',values:Object.freeze([0,5,5,5,0,0,0,3])}),
  tied:Object.freeze({label:'Twin contact',values:Object.freeze([1,5,5,5,2,1,2,3])})
});
const tip=(label,offsets)=>Object.freeze({label,offsets:Object.freeze(offsets.map(pair=>Object.freeze(pair)))});
export const heads=Object.freeze({
  broad:tip('Wide cap',[[-2,-3],[-1,-1],[0,0],[1,-1],[2,-3]]),
  left:tip('Left shoe',[[-1,-2],[0,0],[1,-5]]),
  right:tip('Right shoe',[[-1,-5],[0,0],[1,-2]]),
  point:tip('Point stylus',[[0,0]])
});

export function validate(values) {
  if (!Array.isArray(values) || values.length!==WIDTH || values.some(h=>!Number.isInteger(h)||h<0||h>MAX_HEIGHT)) {
    throw new RangeError('Fit eight whole heights between 0 and 6.');
  }
  return [...values];
}

export function station(number) {
  if (!Number.isInteger(number) || number<0 || number>=WIDTH) throw new RangeError('Use a station from 0 to 7.');
  return number;
}

export function head(name) {
  if(!Object.hasOwn(heads,name)) throw new RangeError('Fit a calibrated head.');
  return heads[name];
}

export function profile(string) {
  if (typeof string!=='string' || !/^\s*\d+(?:\s*,\s*\d+){7}\s*$/.test(string)) throw new TypeError('Separate the eight heights with commas.');
  return validate(string.split(',').map(Number));
}
