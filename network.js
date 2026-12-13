import { requireThat, keys, object, integer, checkSchema, requestSchema, filters, peakSchema, emptySchema } from './contract.js';
import { MODEL } from './model.js';
import { compileOutput } from './output.js';

const identifier = s => typeof s === 'string' && /^[a-z][a-z0-9_]{0,48}$/.test(s);
const description = s => typeof s === 'string' && s.trim() && s.length <= 3000;
const canonical = v => Array.isArray(v) ? v.map(canonical) : !object(v) ? v
  : Object.fromEntries(Object.keys(v).sort().map(k => [k,canonical(v[k])]));
const equal = (x,y) => JSON.stringify(canonical(x)) === JSON.stringify(canonical(y));

// Only these short, declarative commands are supported by this decoder.
// They are plain instructions for other routers. Never evaluate a peer's code.
function parseCommand(command) {
  requireThat(description(command),'Missing agent command.');
  let m = /^Delegate sizing to ([a-z][a-z0-9_]*) and bursts to ([a-z][a-z0-9_]*)[.]$/.exec(command);
  if (m) return {kind:'route',delegate:m[1],peer:m[2]};
  m = /^Read ([a-z][a-z0-9_]*) and evaluate with ([a-z][a-z0-9_]*)[.]$/.exec(command);
  if (m) return {kind:'size',tool:m[1],action:m[2]};
  // Accept either explicit nearest-rank notation or the percentile form in
  // the published graph. Never infer numerical parameters from arbitrary text.
  m = /^(?:use percentile (\d+) of|apply nearest-rank p(\d+) to) (\[[0-9, ]+\])\.?$/i.exec(command);
  if (m) return {kind:'quantile',percentile:Number(m[1]??m[2]),percentages:JSON.parse(m[3])};
  throw Error('Unsupported model command.');
}

function validateProgram(program,role) {
  checkSchema(role.function.parameters);
  const contract = {route:requestSchema,size:filters,quantile:peakSchema};
  requireThat(object(program) && Object.hasOwn(contract,program.kind)
    && equal(role.function.parameters,contract[program.kind]),'Program and declared inputs do not match.');
  if (program.kind === 'route') {
    requireThat(keys(program,['kind','delegate','peer']) && program.delegate!==program.peer
      && equal(role.tools,[program.delegate,program.peer]),'Routing references do not match.');
  } else if (program.kind === 'size') {
    requireThat(keys(program,['kind','tool','action']) && role.tools.length === 0
      && program.tool === 'read_curves' && program.action === 'size_options','Unsupported capability.');
  } else {
    requireThat(keys(program,['kind','percentile','percentages']) && role.tools.length === 0
      && integer(program.percentile,1,100) && Array.isArray(program.percentages)
      && integer(program.percentages.length,1,200) && program.percentages.every(p => integer(p,100,300)),
      'Invalid peak sample.');
  }
}

export function compile(entry,graph,expectedKind) {
  // The manifest identifies a peer. Optional hints and descriptive tags must
  // not be necessary to load a network from another publisher.
  if(expectedKind==='quantile' && object(graph) && object(graph.metadata)){
    graph={
      llm_config:{model_name:MODEL},max_steps:2,sly_data_schema:emptySchema,...graph,
      metadata:{name:entry.name,front_man:entry.front_man,...graph.metadata}
    };
  }
  requireThat(keys(graph,['metadata','llm_config','max_steps','sly_data_schema','tools'],['link_slots'])
    && object(graph.metadata)
    && description(graph.metadata.description) && graph.metadata.name === entry.name
    && graph.metadata.front_man === entry.front_man && identifier(entry.front_man)
    && keys(graph.llm_config,['model_name']) && description(graph.llm_config.model_name)
    && integer(graph.max_steps,1,12) && equal(graph.sly_data_schema,emptySchema)
    && Array.isArray(graph.tools) && integer(graph.tools.length,1,8), 'Invalid graph, front agent or unsupported content.');
  const roles = new Map();
  const programs = Object.create(null);
  requireThat(graph.tools[0]?.name === entry.front_man, 'The first agent must match the manifest.');
  const slots = graph.link_slots ?? {};
  requireThat(object(slots) && Object.keys(slots).length===(expectedKind==='route'?1:0)
    && Object.entries(slots).every(([name,config])=>identifier(name) && equal(config,{})),
    'Invalid named link slots.');
  for (const role of graph.tools) {
    requireThat(keys(role,['name','function','tools','instructions','command'],['allow']) && identifier(role.name)
      && !roles.has(role.name) && Array.isArray(role.tools) && role.tools.every(identifier)
      && keys(role.function,['description','parameters']) && description(role.function.description)
      && description(role.instructions), 'Malformed or duplicate agent.');
    if (role.allow !== undefined) {
      requireThat(equal(role.allow,{to_downstream:{sly_data:{}},from_downstream:{sly_data:{}}}),
        'Private data forwarding is disabled.');
    }
    requireThat(!Object.hasOwn(slots,role.name),'Agent shadows a peer reference.');
    roles.set(role.name,role);
  }
  requireThat(roles.has(entry.front_man),'Missing agent or program.');
  const outputs=new Map();
  if(Object.hasOwn(graph.metadata,'output_schemas')){
    const schemas=graph.metadata.output_schemas;
    requireThat(keys(schemas,[...roles.keys()]),'Agent result names do not match the declared roles.');
    for(const name of roles.keys())outputs.set(name,compileOutput(schemas[name]));
  }
  const seen = new Set();
  function walk(name, stack) {
    requireThat(!stack.includes(name),'Composition cycle stopped.');
    if (seen.has(name)) return;
    const role = roles.get(name);
    requireThat(role, 'Missing agent reference.');
    seen.add(name);
    programs[name] = parseCommand(role.command);
    validateProgram(programs[name],role);
    if(programs[name].kind==='route'){
      requireThat(Object.hasOwn(slots,programs[name].peer),'Missing peer binding in link slots.');
    }
    for (const child of role.tools) {
      if (!Object.hasOwn(slots,child)) walk(child,[...stack,name]);
    }
  }
  walk(entry.front_man,[]);
  const program = programs[entry.front_man];
  requireThat(seen.size === roles.size && program.kind === expectedKind
    && (expectedKind !== 'route' || programs[program.delegate]?.kind === 'size'),
    'Unreachable agent or unsupported graph composition.');
  return {name:entry.name,front:entry.front_man,roles,programs,outputs,steps:graph.max_steps};
}

function matchEntry(manifest,name) {
  requireThat(Array.isArray(manifest?.networks) && object(manifest.llm_router)
    && object(manifest.peer_policy) && manifest.networks.length <= 32,'Invalid agent manifest.');
  const seen = new Set();
  for (const entry of manifest.networks) {
    requireThat(identifier(entry?.name) && identifier(entry.front_man) && description(entry.hocon)
      && !seen.has(entry.name),'Invalid or duplicate manifest entry.');
    seen.add(entry.name);
  }
  const entry = manifest.networks.find(v => v.name === name);
  requireThat(entry,'No exact network match in this manifest.');
  return entry;
}

export function permitted(home,url,allow) {
  const local = home.hostname === '127.0.0.1' || home.hostname === 'localhost';
  const allowed = url.origin === home.origin || (allow.includes(url.origin)
    && (local ? url.hostname==='127.0.0.1' && url.protocol==='http:' :
      home.protocol==='https:' && url.protocol==='https:' && url.hostname!=='127.0.0.1'));
  return allowed && !url.username && !url.password && !url.search && !url.hash
    && (url.protocol === 'https:' || (local && url.protocol === 'http:'));
}

export function reader({home,allow=[],approve,fetcher=fetch,onEvent=()=>{},maxFiles=6,timeout=4000,pins}) {
  let remaining = Math.min(6,maxFiles);
  return async function read(url,purpose) {
    requireThat(--remaining >= 0,'Artifact request budget exhausted.');
    requireThat(permitted(home,url,allow),'Origin outside the allowed list. No request sent.');
    const pin = pins && Object.hasOwn(pins,url.href) ? pins[url.href] : null;
    if (pins) requireThat(/^[a-f0-9]{64}$/.test(pin || ''),'Missing artifact fingerprint.');
    if (url.origin !== home.origin) {
      const ok = await approve?.({origin:url.origin,path:url.pathname,purpose});
      onEvent(`${ok === true ? 'Approved' : 'Declined'} · ${url.origin} · ${purpose}`);
      requireThat(ok === true,'Contact declined. No further requests were sent.');
    }
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(),Math.min(timeout,6000));
    onEvent(`GET ${url.origin}${url.pathname}`);
    try {
      const response = await fetcher(url.href,{
        method:'GET',mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        cache:'no-store',signal:controller.signal
      });
      requireThat(response.ok && !response.redirected,'Artifact unavailable or redirected.');
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      // Some static hosts deliver raw JSON as text. Require the exact pinned bytes.
      requireThat(type === 'application/json' || (pin && type === 'text/plain'),
        'Expected JSON from the static host.');
      const bytes = await response.arrayBuffer();
      requireThat(bytes.byteLength <= 64000,'Artifact exceeds the local size limit.');
      if (pin) {
        const sum = await crypto.subtle.digest('SHA-256',bytes);
        const actual = Array.from(new Uint8Array(sum),n=>n.toString(16).padStart(2,'0')).join('');
        requireThat(actual === pin,url.pathname.endsWith('/router.json')
          ? 'The local model differs from its manifest.' : 'The forecast file changed. Skipping this estimate.');
      }
      return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Artifact request timed out.');
      if (error instanceof SyntaxError) throw new Error('Malformed JSON artifact.');
      throw error;
    } finally { clearTimeout(deadline); }
  };
}

export async function loadGraph(ref,read,kind) {
  requireThat(identifier(ref.pathname.split('/').at(-1)) && !ref.search && !ref.hash,
    'Use the exact network name as the last URL component.');
  const name = ref.pathname.split('/').at(-1);
  const base = new URL('./',ref);
  const manifest = await read(new URL('agent-manifest.json',base),'Read the network manifest');
  const entry = matchEntry(manifest,name);
  if (kind === 'route') {
    requireThat(manifest.llm_router.transport === 'in-browser' && manifest.llm_router.model === MODEL
      && manifest.llm_router.mock===false && manifest.llm_router.weights==='./router.json'
      && /^[a-f0-9]{64}$/.test(manifest.llm_router.sha256)
      && object(manifest.peer_policy.sha256) && manifest.peer_policy.mode === 'allowlist' && Array.isArray(manifest.allowed_peers)
      && Array.isArray(manifest.peer_policy.deny_origins)
      && manifest.actions?.module === './actions.js' && equal(manifest.actions.agentTools,['size_options']),'Local router or origin policy unavailable.');
  }
  const graph = await read(new URL(entry.hocon,base),'Read the data-only agent definition');
  if(kind==='route') requireThat(graph.llm_config?.model_name===MODEL,'Top network and local router disagree.');
  return {manifest,entry,definition:graph,network:compile(entry,graph,kind)};
}
