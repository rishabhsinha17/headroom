import {curve} from './actions.js';

export const dollars = cents => '$'+(cents/100).toFixed(2);
export const ms = value => value === null ? 'Overload' : value+' ms';
export const label = r => r.count+' × '+r.name;
export const objectives = {cost:'Lowest cost', latency:'Fastest', capacity:'Most headroom'};
export const examples = {
  default:{demand:120,limit:90,budget:100,reserve:true},
  tight:{demand:120,limit:90,budget:70,reserve:true},
  instant:{demand:55,limit:30,budget:120,reserve:true},
  busy:{demand:825,limit:65,budget:350,reserve:true}
};
export const clean = s => String(s).replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[c]);

export function whyExcluded(r) {
  const causes = [];
  if (r.gaps.budget) causes.push(dollars(r.gaps.budget)+' over budget');
  if (r.gaps.overload) causes.push(r.gaps.overload+' req/s above capacity');
  if (r.gaps.latency) causes.push(r.gaps.latency+' ms over limit');
  return causes.join(' and ');
}

export function reason(out,row) {
  const {best,spec,smaller,cheapest} = out;
  if (!row.feasible) return 'Excluded. This fleet is '+whyExcluded(row)+'.';
  if (row !== best) {
    const gap = row.cost-best.cost;
    return `Also fits. Compared with the pick, this fleet costs ${gap===0?'the same':dollars(Math.abs(gap))+'/h '+(gap>0?'more':'less')} and delivers ${ms(row.p95)} at peak.`;
  }
  const benefit = spec.objective === 'capacity' ? 'Maximum spare traffic'
    : spec.objective === 'latency' ? 'Lowest p95 latency' : 'Lowest hourly cost';
  if (best.cost > cheapest.cost) return `${benefit}. This costs ${dollars(best.cost-cheapest.cost)}/h more than ${label(cheapest)}, the cheapest qualifying fleet.`;
  if (smaller && !smaller.feasible) return `${benefit}. With one fewer replica, ${row.name} would be ${whyExcluded(smaller)}.`;
  return `${benefit} among ${out.passing} qualifying fleets. ${row.online} online at peak, with a ${spec.limit} ms limit.`;
}

export function metrics(row,out) {
  const blocks = [
    ['Online at peak',row.online,'of '+row.count,''],
    ['Peak p95', row.p95 ?? 'Overload',row.p95===null?'':'ms',row.p95===null || row.p95>out.spec.limit?'bad':''],
    ['Headroom', (row.spare>0?'+':'')+row.spare, 'req/s',row.spare<0?'bad':'good']
  ];
  return blocks.map(([name,value,unit,mood])=>
    `<div><small>${name}</small><b class="${mood}">${value}</b> <span>${unit}</span></div>`).join('');
}

export function rows(out,chosen) {
  return out.families.map(row=>{
    const picked = row === out.best;
    const state = picked?'Pick':row.feasible?'Fits':whyExcluded(row);
    const active = row === chosen;
    return `<tr class="${active?'active':''}">
      <th scope="row"><button data-id="${clean(row.id)}" aria-pressed="${active}">${clean(label(row))}</button></th>
      <td data-label="Online">${row.online} / ${row.count}</td>
      <td data-label="p95">${ms(row.p95)}</td>
      <td data-label="Headroom">${row.spare>0?'+':''}${row.spare} req/s</td>
      <td data-label="Cost / h">${dollars(row.cost)}</td>
      <td><span class="flag ${picked?'pick':row.feasible?'':'out'}">${state}</span></td></tr>`;
  }).join('');
}

export function repairs(out,input) {
  const {budget,limit,demand}=out.changes;
  const proposals = [];
  if (budget!=null) proposals.push(['budget', 'Raise budget to '+dollars(budget)+'/h', '+'+dollars(budget-input.budget)+'/h']);
  if (limit!=null) proposals.push(['limit', 'Relax p95 to '+limit+' ms', '+'+(limit-input.limit)+' ms']);
  if (demand!=null) proposals.push(['demand', 'Reduce peak to '+demand+' req/s', '−'+(input.demand-demand)+' req/s']);
  return proposals.map(([key,text,delta]) =>
    `<button data-fix="${key}">${text}<span>${delta} →</span></button>`).join('');
}

export function chart(data,row,spec,width,height) {
  const w = Math.max(235,Math.round(width)), h=Math.max(148,Math.round(height));
  const p = data.profiles.find(p=>p.id===row.id);
  const steps = curve(data,p,row.online);
  const cap = steps.at(-1).end;
  const right = w-5, left=51, bottom=h-25, top=33;
  const maxX = Math.max(cap,spec.demand);
  const maxY = Math.max(spec.limit,steps.at(-1).ms)*1.12;
  const x = value => left + (right-left)*value/maxX;
  const y = ms => bottom - ms/maxY*(bottom-top);
  const mark=x(spec.demand), yLimit=y(spec.limit);
  let path = '';
  let prev=0;
  for (const step of steps) {
    if (step.end===prev) continue;
    path += (prev===0?'M'+left+' ':'V')+y(step.ms)+'H'+x(step.end);
    prev=step.end;
  }
  const pinText = `${spec.demand} req/s · ${ms(row.p95)}`;
  const pinWidth = pinText.length*6.8+18;
  const center = Math.max(left+pinWidth/2,Math.min(right-pinWidth/2,mark));
  const grid = [0,.25,.5,.75,1].map(fraction =>
    `<path d="M${x(fraction*maxX)} ${top}V${bottom}" stroke="#416159" stroke-dasharray="2 5"/>`).join('');
  const axis = [0,.5,1].map(v =>
    `<text x="${x(v*maxX)}" y="${h-6}" text-anchor="${v===0?'start':v===1?'end':'middle'}">${Math.round(v*maxX)}${v===1?' req/s':''}</text>`).join('');
  const mid = Math.round(maxY/2);
  const desc = `${label(row)}. ${row.online} online at ${spec.demand} requests per second. ${ms(row.p95)} against a ${spec.limit} ms limit. Maximum compliant load ${row.ceiling} requests per second.`;
  return `<svg role="img" aria-label="${clean(desc)}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#d1f67c" stop-opacity=".29"/>
        <stop offset="1" stop-color="#d1f67c" stop-opacity=".025"/>
      </linearGradient>
      <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 8L8 0" stroke="#ffc289" stroke-opacity=".28"/></pattern>
    </defs>
    ${grid}
    ${Math.abs(y(mid)-yLimit)>16?`<path d="M${left} ${y(mid)}H${right}" stroke="#395750"/><text x="${left-8}" y="${y(mid)+4}" text-anchor="end">${mid}</text>`:''}
    ${path?`<path d="${path}V${bottom}H${left}Z" fill="url(#fill)"/><path d="${path}" fill="none" stroke="#d1f67c" stroke-width="3" stroke-linejoin="round"/>`:''}
    ${cap<spec.demand?`<rect x="${x(cap)}" y="${top}" width="${right-x(cap)}" height="${bottom-top}" fill="url(#hatch)"/>`:''}
    <path d="M${left} ${bottom}H${right}" stroke="#66827b"/>
    <path d="M${left} ${yLimit}H${right}" stroke="#ffc289" stroke-dasharray="6 5" stroke-width="1.6"/>
    <text x="${left-8}" y="${yLimit+4}" text-anchor="end" class="threshold">${spec.limit} ms</text>
    <path d="M${mark} 27V${bottom}" stroke="#f0f7e9" stroke-width="1.2" stroke-dasharray="3 3"/>
    ${row.p95===null?'':`<circle cx="${mark}" cy="${y(row.p95)}" r="10" fill="#dcffa4" opacity=".22"/><circle cx="${mark}" cy="${y(row.p95)}" r="5" fill="#e6ffb4" stroke="#173b33" stroke-width="2"/>`}
    <rect x="${center-pinWidth/2}" y="2" rx="6" width="${pinWidth}" height="23" fill="${row.spare<0?'#ffc289':'#d1f67c'}"/>
    <text x="${center}" y="17" text-anchor="middle" class="pin">${pinText}</text>
    ${axis}
  </svg>`;
}
// Nearest-rank explanation from the exact data-only network the caller loaded.
export function burstView(peer,out) {
  const ordered=peer.distribution.toSorted((a,b)=>a-b);
  const rank=Math.ceil(ordered.length*peer.percentile/100);
  const delta=ordered[rank-1];
  const step=360/ordered.length;
  const peak=Math.max(...ordered,110);
  const bars=ordered.map((value,i)=>{
    const height=12+74*(value-100)/(peak-100);
    const color=i===rank-1?'#d1f67c':i>=rank?'#ffc289':'#589883';
    return `<rect x="${10+i*step}" y="${115-height}" width="${step*.74}" height="${height}" rx="${Math.min(3,step*.3)}" fill="${color}"><title>${value}%</title></rect>`;
  }).join('');
  const caption=`The agent chose rank ${rank} of ${ordered.length} at the ${peer.percentile}th percentile. ${out.baselinePlan.demand} × ${delta/100} rounds up to ${out.peak.demand} req/s.`;
  const svg=`<svg role="img" aria-label="${clean(caption)}" viewBox="0 0 380 142">
    ${bars}
    <g font-size="12" fill="#dbe8e0">
    <text x="10" y="17">Synthetic launch windows</text>
    <text x="370" y="17" text-anchor="end" fill="#d1f67c">Chosen · ${delta}%</text>
    <text x="10" y="134">${ordered[0]}%</text><text x="370" y="134" text-anchor="end">${ordered.at(-1)}%</text>
    </g></svg>`;
  function summary(name,demand,pick) {
    return `<section><small>${name} · ${demand} req/s</small><b>${pick?clean(label(pick)):'No fleet fits'}</b>
    <span>${pick?dollars(pick.cost)+'/h · '+ms(pick.p95):'Outside limits'}</span></section>`;
  }
  return {svg,caption,compare:summary('Baseline',out.baselinePlan.demand,out.baselinePlan.best)
    +summary('Burst',out.peak.demand,out.best)};
}
