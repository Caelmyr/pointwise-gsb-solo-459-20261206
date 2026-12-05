import {head, station, validate} from './stock.mjs';

export function measure(values, tip, index) {
  const shape=validate(values);
  const {offsets}=head(tip);
  station(index);
  const supported=[];
  for(const [offset,drop] of offsets) {
    const source=index+offset;
    if(source>=0 && source<shape.length) {
      supported.push({source,offset,material:shape[source],drop,elevation:shape[source]+drop});
    }
  }
  const height=Math.max(...supported.map(item=>item.elevation));
  const contacts=supported.filter(item=>item.elevation===height).map(item=>item.source);
  return {index,tip,height,contacts,supported};
}
