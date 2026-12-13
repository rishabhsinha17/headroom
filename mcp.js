import { validate, requireThat, emptySchema, keys, object } from './contract.js';
import { checkFleet } from './actions.js';

const protocolVersion = '2025-11-25';
const info = {name:'headroom', version:'1.0.0'};
const reader = { name:'read_curves', description:'Read synthetic latency and price curves.', inputSchema:emptySchema,
  annotations:{readOnlyHint:true} };

// Custom MCP transport. The server and client exchange JSON-RPC frames, never
// executable values or live object references. No listener or network connection.
export function localTransport(fleet) {
  const snapshot = JSON.stringify(checkFleet(fleet));
  let phase = 'new';
  return async raw => {
    const {jsonrpc,id,method,params} = JSON.parse(raw);
    const reply = body => JSON.stringify({jsonrpc:'2.0',id,...body});
    const error = (code,message) => reply({error:{code,message}});
    if (jsonrpc !== '2.0') return error(-32600,'Invalid envelope');
    if (method === 'initialize' && phase === 'new') {
      if (params?.protocolVersion !== protocolVersion) return error(-32602,'Unsupported protocol');
      phase = 'negotiated';
      return reply({result:{protocolVersion,capabilities:{tools:{listChanged:false}},serverInfo:{...info,name:'curves'}}});
    }
    if (method === 'notifications/initialized' && phase === 'negotiated' && id === undefined) {
      phase = 'ready';
      return;
    }
    if (phase !== 'ready') return error(-32000,'Initialization required');
    if (method === 'ping') return reply({result:{}});
    if (method === 'tools/list') return reply({result:{tools:[reader]}});
    if (method !== 'tools/call') return error(-32601,'Unknown method');
    if (!keys(params,['name','arguments']) || params.name !== reader.name)
      return error(-32602,'Unknown tool');
    try { validate(reader.inputSchema,params.arguments); }
    catch { return error(-32602,'Invalid curve request'); }
    return reply({result:{content:[{type:'text',text:snapshot}],structuredContent:JSON.parse(snapshot),isError:false}});
  };
}

export async function readCurves(transport, tool, before = () => {}) {
  let serial = 0;
  async function request(method,params) {
    before(method);
    const id = ++serial;
    const result = JSON.parse(await transport(JSON.stringify({jsonrpc:'2.0',method,params,id})));
    requireThat(result?.jsonrpc === '2.0' && result.id === id && !result.error && object(result.result),
      `MCP ${method} failed or mismatched the request.`);
    return result.result;
  }
  const hello = await request('initialize',{protocolVersion,capabilities:{},clientInfo:info});
  requireThat(hello.protocolVersion === protocolVersion && object(hello.capabilities?.tools),'MCP negotiation failed.');
  before('notifications/initialized');
  await transport(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}));
  const list = await request('tools/list',{});
  requireThat(Array.isArray(list.tools) && list.tools.length === 1 && list.tools[0].name === tool
    && tool === reader.name, 'The curve reader is unavailable.');
  validate(list.tools[0].inputSchema,{});
  const output = await request('tools/call',{name:tool,arguments:{}});
  requireThat(!output.isError && output.content?.[0]?.type === 'text'
    && output.content[0].text === JSON.stringify(output.structuredContent),'MCP returned inconsistent evidence.');
  return checkFleet(output.structuredContent);
}
