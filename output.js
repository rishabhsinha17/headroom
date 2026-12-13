// Compile the subset used by metadata.output_schemas at graph load. These
// checks run on structured role results, before a parent or the UI sees them.
// No remote schema retrieval. No schema-supplied expression is executable.
import {keys,object,requireThat} from './contract.js';
const message='Unsupported or incomplete agent result schema.';
function check(condition){requireThat(condition,message);}

export function compileOutput(root){
  let remaining=300;
  function build(rule,depth=0){
    check(--remaining>=0 && depth<12 && object(rule));
    const nested=r=>build(r,depth+1);
    if(Object.hasOwn(rule,'$ref')){
      check(keys(rule,['$ref']) && typeof rule.$ref==='string');
      const key=rule.$ref.match(/^#\/\$defs\/([a-z0-9_]+)$/i)?.[1];
      check(key && object(root.$defs) && Object.hasOwn(root.$defs,key));
      return nested(root.$defs[key]);
    }
    if(Object.hasOwn(rule,'anyOf')){
      check(keys(rule,['anyOf']) && Array.isArray(rule.anyOf) && rule.anyOf.length>0 && rule.anyOf.length<=8);
      const options=rule.anyOf.map(nested);
      return value=>options.some(test=>test(value));
    }
    if(Array.isArray(rule.type)){
      check(keys(rule,['type']) && rule.type.length===2 && rule.type.includes('null') && rule.type.includes('integer'));
      return value=>value===null || Number.isSafeInteger(value);
    }
    if(rule.type==='object'){
      check(keys(rule,['type','additionalProperties'],['properties','required',...(depth?[]:['$defs'])]));
      if(Object.hasOwn(rule,'$defs'))check(object(rule.$defs));
      const props=rule.properties===undefined?{}:rule.properties;
      const names=rule.required===undefined?[]:rule.required;
      check(object(props) && Array.isArray(names) && new Set(names).size===names.length &&
        names.every(k=>typeof k==='string' && Object.hasOwn(props,k)));
      const checks=new Map(Object.entries(props).map(([k,r])=>[k,nested(r)]));
      const other=rule.additionalProperties===false?()=>false:nested(rule.additionalProperties);
      return value=>object(value) && names.every(k=>Object.hasOwn(value,k)) &&
        Object.entries(value).every(([k,v])=>(checks.get(k)??other)(v));
    }
    if(rule.type==='array'){
      check(keys(rule,['type','items']));
      const item=nested(rule.items);
      return value=>Array.isArray(value) && value.every(item);
    }
    if(rule.type==='integer'){
      check(keys(rule,['type'],['minimum','maximum']));
      const {minimum=Number.MIN_SAFE_INTEGER,maximum=Number.MAX_SAFE_INTEGER}=rule;
      check(Number.isSafeInteger(minimum) && Number.isSafeInteger(maximum) && minimum<=maximum);
      return value=>Number.isSafeInteger(value) && value>=minimum && value<=maximum;
    }
    if(rule.type==='string'||keys(rule,['enum'])){
      check(keys(rule,['type'],['enum']) || keys(rule,['enum']));
      if(Object.hasOwn(rule,'enum'))check(Array.isArray(rule.enum) && rule.enum.length>0 &&
        rule.enum.every(v=>typeof v==='string') && new Set(rule.enum).size===rule.enum.length);
      return value=>typeof value==='string' && (!rule.enum || rule.enum.includes(value));
    }
    check(keys(rule,['type']) && (rule.type==='boolean'||rule.type==='null'));
    return rule.type==='boolean'?value=>typeof value==='boolean':value=>value===null;
  }
  const accepts=build(root);
  return result=>requireThat(accepts(result),'Agent result does not match the declared output schema.');
}
