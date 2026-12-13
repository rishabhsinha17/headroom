import { requireThat, validate, requestSchema, integer } from './contract.js';
import { reader, loadGraph, permitted } from './network.js';
import { checkFleet, callAction } from './actions.js';
import { localTransport, readCurves } from './mcp.js';
import { checks } from './checks.js';
import { train, generate, MODEL } from './model.js';

export const bounds = {agents:5,depth:3,operations:24,ms:3000};
export async function start({base=new URL('./',import.meta.url),fetcher=fetch,onEvent=()=>{}}={}) {
  const home = new URL('./',base);
  const read = reader({home,fetcher,onEvent,maxFiles:5});
  const {network,manifest,entry,definition} = await loadGraph(new URL('headroom',home),read,'route');
  const links = await read(new URL('links.json',home),'Resolve companion names');
  requireThat(links?.version === 1 && typeof links.networks?.headroom?.surge === 'string',
    'Companion binding is missing or mismatched.');
  const data = checkFleet(await read(new URL('fleet.json',home),'Read local sample'));
  const infer = train(await read(new URL('policy.json',home),'Train local intent model'));
  const allow = manifest.allowed_peers.filter(o => !manifest.peer_policy.deny_origins.includes(o));
  const bundled = new URL('./peer/surge',home);
  const second = new URL(links.networks.headroom.surge);
  const local = ['localhost','127.0.0.1'].includes(home.hostname);
  // Never ask a public visitor's browser to contact a development listener.
  const devFallback = !local && second.href === 'http://127.0.0.1:8421/surge';
  const companion = devFallback ? bundled : second;
  requireThat(companion.pathname.endsWith('/surge') && permitted(home,companion,allow)
    && (companion.origin !== home.origin || companion.href === bundled.href),
    'Companion binding does not match an approved network.');
  const peers = new WeakMap();
  async function connect({ref=companion.href,approve,log=onEvent}={}) {
    const url = new URL(ref,home);
    requireThat(permitted(home,url,allow) && [bundled.href,companion.href].includes(url.href),
      'Unapproved companion reference. No request sent.');
    const get = reader({home,allow,approve,fetcher,onEvent:log,maxFiles:2,pins:manifest.peer_policy.sha256});
    const {network:peer} = await loadGraph(url,get,'quantile');
    const program = peer.programs[peer.front];
    const token = Object.freeze({name:peer.name,origin:url.origin,
      distribution:Object.freeze([...program.percentages]),percentile:program.percentile});
    peers.set(token,peer);
    log(`Loaded ${peer.name} · caller model ${MODEL} retained`);
    return token;
  }

  // Each request owns a bounded, sequential loop. Role outputs are passed only
  // to their caller. No user context or model selection is accepted from peers.
  async function decide(args,{peer,limits={},stream=()=>{}}={}) {
    const cap = {...bounds};
    for (const key of Object.keys(limits)) {
      requireThat(integer(limits[key],1,bounds[key]),'Unsupported execution limit.');
      cap[key]=limits[key];
    }
    const deadline=performance.now()+cap.ms;
    let agents=0,ops=0;
    const trace=[];
    const emit = line => { if (trace.length === 40) trace.shift(); trace.push(line); stream(line); };
    function check() { requireThat(performance.now() <= deadline,'Planning time limit exceeded.'); }
    function charge() {
      check();
      requireThat(++ops <= cap.operations,'Operation budget exhausted.');
    }
    async function invoke(net,name,params,stack) {
      check();
      const id = net.name+'/'+name;
      requireThat(!stack.includes(id),'Composition cycle stopped.');
      requireThat(++agents <= cap.agents && stack.length < cap.depth,'Agent budget exhausted.');
      const role = net.roles.get(name);
      requireThat(role,'Unknown agent.');
      validate(role.function.parameters,params);
      emit(`Agent · ${id}`);
      const flow = generate({program:net.programs[name],args:params,infer});
      let reply;
      for (let i=0;i<=net.steps;i++) {
        const {value:call,done} = await flow.next(reply);
        check();
        if (done) return call;
        requireThat(i < net.steps,'Agent step budget exhausted.');
        reply=undefined;
        if (call.type === 'delta') { emit(call.text); continue; }
        charge();
        if (call.type === 'peer' || call.type === 'agent') {
          requireThat(role.tools.includes(call.name),'Undeclared delegation.');
          const isPeer = call.type === 'peer';
          const dest = isPeer ? peers.get(peer) : net;
          requireThat(dest && (!isPeer || dest.name === call.name),'Connect the burst network first.');
          if (isPeer) emit(`Local peer input · demand ${call.params.demand} req/s only`);
          reply = await invoke(dest,isPeer ? dest.front : call.name,call.params,[...stack,id]);
        } else if (call.type === 'mcp') {
          reply = await readCurves(localTransport(data),call.name,method => {
            charge(); emit(`MCP · ${method}${method === 'tools/call' ? ' · '+call.name : ''}`);
          });
        } else if (call.type === 'action') {
          emit(`Site action · ${call.name} · read only`);
          reply = await callAction(call.name,call.params,call.curves);
        } else throw new Error('Unsupported operation.');
      }
      throw new Error('Agent step budget exhausted.');
    }
    try {
      emit(`In-browser model · ${MODEL}`);
      validate(requestSchema,args);
      const result = await invoke(network,network.front,structuredClone(args),[]);
      check();
      return {...result,trace};
    } catch(error) {
      emit('Stopped · '+error.message);
      throw error;
    }
  }
  return Object.freeze({decide,connect,checks:()=>checks({entry,definition,decide,home}),companion:companion.href,bundled:bundled.href,
    data:structuredClone(data),model:MODEL});
}
