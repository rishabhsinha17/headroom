import {compile,reader} from './network.js';

export async function checks({entry,definition,decide,home}) {
  const invalid = structuredClone(definition);
  invalid.tools.push(invalid.tools[0]);
  const cycle = structuredClone(definition);
  const name = entry.front_man;
  cycle.tools[0].command='Delegate sizing to '+name+' and bursts to '+cycle.tools[0].tools[1]+'.';
  cycle.tools.find(t=>t.name===name).tools[0]=name;
  const deny = reader({home,approve:()=>false,fetcher:()=>{throw Error('Unexpected request.');}});
  const tests = [
    ['Duplicate agent',()=>compile(entry,invalid,'route'),/duplicate agent/],
    ['Composition cycle',()=>compile(entry,cycle,'route'),/cycle/],
    ['Invocation cap',()=>decide({goal:'Cheapest',demand:120,limit:90,budget:100,reserve:true,burst:false},
      {limits:{agents:1}}),/budget exhausted/],
    ['Denied origin',()=>deny(new URL('https://unlisted.invalid/agent-manifest.json'),'Read manifest'),/allowed list/]
  ];
  const results = [];
  for (const [name,run,expected] of tests) {
    try {
      await run();
      results.push({name,pass:false,message:'Unexpectedly accepted.'});
    } catch (e) { results.push({name,pass:expected.test(e.message),message:e.message}); }
  }
  return results;
}
