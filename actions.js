import { requireThat, keys, integer, validate, filters } from './contract.js';

export function checkFleet(data) {
  requireThat(keys(data,['source','version','profiles','loadPercent']) && data.source === 'synthetic'
    && typeof data.version === 'string' && data.version.length > 0
    && Array.isArray(data.profiles) && integer(data.profiles.length,1,40)
    && Array.isArray(data.loadPercent) && data.loadPercent.at(-1) === 100
    && data.loadPercent.every((p,i,a) => integer(p,1,100) && (!i || p > a[i-1])), 'Invalid synthetic fleet.');
  const ids = new Set();
  for (const p of data.profiles) {
    requireThat(keys(p,['name','id','cents','rps','p95']) && typeof p.name === 'string' && p.name.trim()
      && typeof p.id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(p.id) && !ids.has(p.id)
      && integer(p.cents,1,1000) && integer(p.rps,1,10000) && Array.isArray(p.p95)
      && p.p95.length === data.loadPercent.length && p.p95.every((v,i,a) => integer(v,1,5000)
        && (!i || v >= a[i-1])), 'Invalid profile, duplicate ID or nonmonotonic latency curve.');
    ids.add(p.id);
  }
  return data;
}

const cmp = (x,y) => x === y ? 0 : x < y ? -1 : 1;
const rankings = {
  cost: ['cost','p95','-ceiling','id','count'],
  latency: ['p95','cost','-ceiling','id','count'],
  capacity: ['-ceiling','cost','p95','id','count']
};

function byObjective(objective) {
  return (a,b) => {
    for (const key of rankings[objective]) {
      const delta = key === '-ceiling' ? cmp(b.ceiling,a.ceiling) : cmp(a[key],b[key]);
      if (delta) return delta;
    }
    return 0;
  };
}

export function curve(data,p,online) {
  return data.loadPercent.map((percent,i) => ({
    end: Math.floor(p.rps * online * percent / 100), ms:p.p95[i]
  }));
}

function evaluate(data, p, count, request) {
  const {demand, limit, budget, reserve} = request;
  const online = count - Number(reserve);
  const steps = curve(data,p,online);
  const p95 = steps.find(s => demand <= s.end)?.ms ?? null;
  const healthy = curve(data,p,count).find(s => demand <= s.end)?.ms ?? null;
  const ceiling = steps.filter(s => s.ms <= limit).at(-1)?.end ?? 0;
  const cost = p.cents * count;
  const gaps = {};
  if (cost > budget) gaps.budget = cost - budget;
  if (p95 === null) gaps.overload = demand - online * p.rps;
  else if (p95 > limit) gaps.latency = p95 - limit;
  return { id:p.id, name:p.name, count, online, cost, p95, healthy, ceiling,
    spare:ceiling-demand, gaps, feasible:!Object.keys(gaps).length };
}

// For each axis, hold the other two constraints fixed and take the best
// attainable boundary over every fleet. Never weaken the outage requirement.
function singleChanges(rows, spec) {
  const minCost = Math.min(...rows.filter(r => r.spare >= 0).map(r => r.cost));
  const minLatency = Math.min(...rows.filter(r => r.cost <= spec.budget && r.p95 !== null).map(r => r.p95));
  const maxDemand = Math.max(0,...rows.filter(r => r.cost <= spec.budget).map(r => r.ceiling));
  const changes = {};
  if (minCost <= 2000) changes.budget = minCost;
  if (Number.isFinite(minLatency)) changes.limit = minLatency;
  if (maxDemand > 0) changes.demand = maxDemand;
  return changes;
}

export function solve(data,spec) {
  validate(filters,spec);
  checkFleet(data);
  const all = data.profiles.flatMap(p =>
    Array.from({length:12},(_,i) => evaluate(data,p,i+1,spec)));
  const compare = byObjective(spec.objective);
  const feasible = all.filter(r => r.feasible).sort(compare);
  const best = feasible[0] ?? null;
  const families = data.profiles.map(p => {
    const group = all.filter(row => row.id === p.id);
    return feasible.find(row => row.id === p.id) ?? group.find(row => row.spare >= 0)
      ?? group.filter(row => row.cost <= spec.budget).at(-1) ?? group[0];
  }).sort((a,b) => Number(b.feasible)-Number(a.feasible) ||
    (a.feasible ? compare(a,b) : a.cost-b.cost || cmp(a.id,b.id)));
  return {
    status: best ? 'recommended' : 'infeasible',
    spec, best, families, count:all.length, passing:feasible.length,
    changes:best ? {} : singleChanges(all,spec),
    smaller:best && best.count > 1 ? all.find(r => r.id === best.id && r.count === best.count-1) : null,
    cheapest:feasible.toSorted(byObjective('cost'))[0] ?? null
  };
}

// The planner supplies an MCP snapshot. A compatible external registry
// can register the same local action and read the site's bundled sample.
export function registerActions(registry, readData = async () => {
  const file = new URL('./fleet.json', import.meta.url);
  requireThat(file.origin === globalThis.location?.origin, 'Action must run on its owning origin.');
  const response = await fetch(file,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
  requireThat(response.ok,'The local curve sample is unavailable.');
  return checkFleet(await response.json());
}) {
  registry.register({
    name:'size_options', description:'Compare synthetic fleets without deploying them.',
    inputSchema:filters, effect:'read', availability:'local-only',
    execute: async params => {
      validate(filters,params);
      return solve(await readData(),params);
    }
  });
}

export function callAction(name,params,data) {
  const actions = new Map();
  registerActions({register:entry=>actions.set(entry.name,entry)},()=>data);
  const selected=actions.get(name);
  requireThat(selected?.effect === 'read' && selected.availability === 'local-only','Unavailable site action.');
  validate(selected.inputSchema,params);
  return selected.execute(params);
}
