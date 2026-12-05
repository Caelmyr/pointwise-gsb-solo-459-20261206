import {MAX_TAPS, mount, press} from './carriage.mjs';
import {validate,head} from './stock.mjs';

export const storage='groove-gauge.v1';
export const format='groove-gauge/1';
export function seal(state) {
  return {format,values:state.values,head:state.tip,actions:state.actions};
}

export function reopen(record) {
  if(record?.format!==format || !Array.isArray(record.actions) || record.actions.length>MAX_TAPS) throw new TypeError('Use a Groove Gauge record.');
  head(record.head);
  let state=mount(validate(record.values),record.head);
  for(const action of record.actions) {
    if (state.tip!=='point' && action?.index!==state.next) throw new RangeError('Recorded sweep skipped a stop.');
    state=press(state,action);
  }
  return state;
}
