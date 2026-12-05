import {head, plates, station, validate, WIDTH} from './stock.mjs';
import {measure} from './contact.mjs';

export const MAX_TAPS=24;

export function mount(values=plates.reed.values, tip='broad') {
  head(tip);
  return {values:validate(values),tip,next:0,readings:[],actions:[]};
}

export function press(state, action) {
  if(action?.type!=='lower') throw new RangeError('Choose a physical lowering action.');
  if(state.tip!=='point' && state.next>=WIDTH) throw new Error('The carriage has reached its last stop.');
  if(state.tip==='point' && state.readings.length>=MAX_TAPS) throw new Error('This contact card is full.');
  const index=state.tip==='point'?station(action.index):state.next;
  const reading=measure(state.values,state.tip,index);
  const record={...reading,number:state.readings.length+1};
  return {...state,next:state.tip==='point'?0:index+1,readings:[...state.readings,record],actions:[...state.actions,{type:'lower',index}]};
}

export function finished(state) {
  return state.tip==='point' ? state.readings.length===MAX_TAPS : state.next===WIDTH;
}
