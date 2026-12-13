import { requireThat, validate, requestSchema, keys, object } from './contract.js';
import { objectives } from './view.js';

// Store only the interpreted goal. Do not store prompts, traffic logs, URLs,
// peer instructions, credentials, timestamps, or any ambient browser state.
export function receipt(data,input,output) {
  const {demand,limit,budget,reserve,burst} = input;
  const {best,peak,next,baselinePlan,families,count,passing,changes,status,spec} = output;
  const goal = objectives[spec.objective];
  return {
    format:'headroom-plan/1',sample:data.version,source:'synthetic',
    request:{goal,demand,limit,budget,reserve,burst},
    evaluation:{best,peak,next,baselinePlan,families,count,passing,changes,status,spec}
  };
}
function identical(a,b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v,i)=>identical(v,b[i]));
  return object(a) && keys(b,Object.keys(a)) && Object.entries(a).every(([k,v])=>identical(v,b[k]));
}

export async function replay(app,text) {
  requireThat(typeof text === 'string' && text.length <= 32000,'Choose a plan under 32 KB.');
  let saved;
  try { saved=JSON.parse(text); } catch { throw Error('This file is not valid JSON.'); }
  requireThat(keys(saved,['format','sample','source','request','evaluation'])
    && saved.format === 'headroom-plan/1' && saved.source === 'synthetic','Unknown plan format.');
  requireThat(saved.sample === app.data.version,'The sample version differs. This result cannot be verified here.');
  validate(requestSchema,saved.request);
  requireThat(Object.values(objectives).includes(saved.request.goal),'Unknown objective.');
  const peer = saved.request.burst ? await app.connect({ref:app.bundled}) : undefined;
  const result=await app.decide(saved.request,{peer});
  requireThat(identical(receipt(app.data,saved.request,result),saved),'Mismatch. The saved decision differs from the recomputed plan.');
  return result;
}
