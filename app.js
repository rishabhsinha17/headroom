import {start} from './runtime.js';
import {dollars,ms,label,objectives,examples,reason,metrics,rows,repairs,chart,burstView} from './view.js';
import {receipt,replay} from './receipt.js';

const el = id => document.getElementById(id);
const inputs=['demand','limit','budget'].map(el);
const choice = () => document.querySelector('input[name=goal]:checked').value;
const selectGoal = value => {document.querySelector(`input[name=goal][value="${value}"]`).checked=true;};
let app, peer, current, selected, pending=0, busy=false, verification=0;
let previousPeak=null;
function append(id,text) {
  const li=document.createElement('li');
  li.textContent=text;
  el(id).append(li);
  if(el(id).children.length>40) el(id).firstElementChild.remove();
}
function contact(text) {
  append('contacts',text);
}
function note(message='') {
  el('alert').textContent=message;
  el('alert').hidden=!message;
}
function announce(message) {el('announce').textContent=message;}
function waiting(title,body,retry=false) {
  current=selected=null;
  el('show-burst').hidden=true;
  el('hero').hidden=el('no-fit').hidden=el('compare').hidden=el('growth').hidden=true;
  el('save').disabled=true;
  el('waiting').hidden=false;
  el('wait-title').textContent=title;
  el('wait-body').textContent=body;
  el('retry').hidden=!retry;
  announce(title+' '+body);
}
function getRequest(goal=objectives[choice()]) {
  let valid=true;
  for(const f of inputs){
    const syntax = f.id==='budget' ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/;
    const ok = syntax.test(f.value) && f.validity.valid;
    f.setAttribute('aria-invalid',String(!ok));
    f.closest('.field').querySelector('.field-error').hidden=ok;
    if(!ok)valid=false;
  }
  if(!valid) return null;
  return {goal,demand:+el('demand').value,limit:+el('limit').value,
    budget:Math.round(+el('budget').value*100),reserve:el('reserve').checked,burst:Boolean(peer)};
}
function draw(){
  if(!current || !selected || el('hero').hidden) return;
  const plot=el('plot');
  plot.innerHTML=chart(app.data,selected,current.out.spec,plot.clientWidth,plot.clientHeight);
}
new ResizeObserver(draw).observe(el('plot'));

function showRow(row) {
  selected=row;
  const {out}=current;
  const inspecting=row!==out.best;
  el('growth').hidden=inspecting || !out.next;
  if(!el('growth').hidden) {
    const {baseline,demand,best,minimumBudget} = out.next;
    const load = current.input.burst ? ` (${demand} with the burst)` : '';
    el('growth-title').textContent=`This fleet reaches its limit at ${baseline-1} baseline req/s`;
    el('growth-body').textContent=`At ${baseline} req/s${load}, `+(best
      ? `switch to ${label(best)} at ${dollars(best.cost)}/h to meet the target.`
      : minimumBudget!=null
        ? `no fleet fits the budget. The minimum is ${dollars(minimumBudget)}/h.`
        : 'no fleet fits. Try relaxing another limit.');
    el('test-next').textContent=`Test ${baseline} req/s →`;
  }
  el('hero').hidden=!row;
  el('no-fit').hidden=Boolean(row);
  if (row) {
    el('hero').classList.toggle('inspection',inspecting);
    el('tag').textContent=inspecting ? row.feasible?'Alternative':'Outside limits' : 'Recommended fleet';
    el('winner').textContent=label(row);
    el('price').innerHTML=`<strong>${dollars(row.cost)} / h</strong><span>${dollars(row.cost*24)} per day</span>`;
    el('metrics').innerHTML=metrics(row,out);
    el('why').textContent=reason(out,row);
    el('back').hidden=!inspecting;
    el('back').textContent=out.best?'Back to pick':'Back to fixes';
    announce(`${el('tag').textContent}. ${label(row)}, ${dollars(row.cost)} per hour. ${ms(row.p95)}. ${row.spare} requests per second of headroom.`);
    draw();
  } else {
    const any=Object.keys(out.changes).length>0;
    el('no-fit-copy').textContent=any
      ? 'These are the smallest changes that work on their own. Choose one to rerun the plan.'
      : 'No single change to traffic, latency or budget will work. Adjust two limits or try another workload.';
    el('changes').innerHTML=repairs(out,current.input);
    el('repair-info').textContent=`Test traffic is ${out.spec.demand} req/s. ${out.spec.reserve?'One replica stays offline.':'Every replica is online.'} ${current.input.burst?'Peak edits apply before the burst.':''}`;
    announce('No fleet qualifies. '+el('no-fit-copy').textContent);
  }
  // Keep keyboard focus on the same row while changing its selection.
  for (const button of el('rows').querySelectorAll('button')) {
    const active = button.dataset.id===row?.id;
    button.setAttribute('aria-pressed',String(active));
    button.closest('tr').classList.toggle('active',active);
  }
}
function render(input,out){
  current={input,out};
  el('waiting').hidden=true;
  el('compare').hidden=false;
  el('save').disabled=false;
  el('rows').innerHTML=rows(out,out.best);
  el('summary').textContent=`${out.passing} of ${out.count} fleets qualify. Showing one option per profile.`;
  el('show-burst').hidden=!input.burst;
  el('burst-note').textContent=input.burst
    ? `${input.demand} → ${out.peak.demand} req/s · ${out.peak.percent}% of peak. The forecast runs locally.`
    : 'Use a second agent’s sample of 20 launch windows.';
  showRow(out.best);
}

async function update(question) {
  if(!app) return false;
  const token=++pending;
  const input=getRequest(question);
  note();
  if(!input){
    waiting('Check your workload','Correct the highlighted fields to see a new plan.');
    if(question) throw Error('Fix the highlighted workload fields before asking.');
    return false;
  }
  const trace=[];
  try {
    const out=await app.decide(input,{peer,stream:line=>trace.push(line)});
    if(token!==pending) return false;
    selectGoal(out.spec.objective);
    render(input,out);
    return true;
  } catch(e) {
    if(token!==pending) return false;
    if(question) throw e;
    waiting('Planner stopped',e.message,true);
    return false;
  } finally {
    if(token===pending){
      el('events').replaceChildren();
      trace.forEach(line=>append('events',line));
    }
  }
}
function setBurst(enabled){
  if(!enabled){peer=undefined;el('show-burst').hidden=true;}
  el('burst').setAttribute('aria-pressed',String(enabled));
  el('burst-label').textContent=enabled?'Remove traffic burst':'Test a traffic burst';
  el('bundled').hidden=true;
  if(!enabled) el('burst-note').textContent='Use a second agent’s sample of 20 launch windows.';
}
function consent({origin,path,purpose}){
  const dialog=el('consent');
  dialog.returnValue='';
  el('phase').textContent=path.endsWith('/agent-manifest.json')?'Request 1 of 2':'Request 2 of 2';
  el('contact-purpose').textContent=purpose+' from this origin.';
  el('destination').textContent=origin+path;
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='yes'),{once:true});
    dialog.showModal();
  });
}
async function toggleBurst(bundled=false){
  if(!app || busy) return;
  if(peer){ setBurst(false); await update(); return; }
  if(!getRequest()){ await update(); return; }
  busy=true;
  el('burst').disabled=el('bundled').disabled=true;
  el('burst-label').textContent='Connecting…';
  el('burst-note').textContent='Waiting for the forecast network.';
  note();
  const version=pending;
  try{
    const connection=await app.connect({ref:bundled?app.bundled:app.companion,approve:consent});
    if(version!==pending){ setBurst(false); note('The workload changed. Connect again to use the burst.'); return; }
    peer=connection;
    setBurst(true);
    await update();
  } catch(e) {
    setBurst(false);
    el('burst-note').textContent='Burst off. '+e.message+' The baseline plan is unchanged.';
    note('Burst unavailable. '+e.message);
    contact('Stopped · '+e.message);
    el('bundled').hidden=bundled || app.bundled===app.companion;
  } finally {
    busy=false;
    el('burst').disabled=el('bundled').disabled=false;
    el('burst').focus({preventScroll:true});
  }
}
function setValue(id,n) {
  el(id).value=id==='budget'?(n/100).toFixed(2):String(n);
}
function clearPrevious(){
  previousPeak=null;
  el('restore').hidden=true;
}
function preset(key) {
  clearPrevious();
  const spec=examples[key];
  setBurst(false);
  selectGoal('cost');
  for(const input of inputs) setValue(input.id,spec[input.id]);
  el('reserve').checked=spec.reserve;
  el('scenario').value='';
  return update();
}
function focusResults(){
  const panel=!el('waiting').hidden?el('waiting'):el('hero').hidden?el('no-fit'):el('hero');
  panel.tabIndex=-1;
  panel.focus({preventScroll:true});
  panel.scrollIntoView({block:'nearest'});
}
function open(id) {el(id).showModal();}
el('method').onclick=()=>open('info-dialog');
el('show-burst').onclick=()=>{
  if(!peer || !current?.out.baselinePlan)return;
  const {svg,caption,compare}=burstView(peer,current.out);
  el('forecast-origin').textContent='Network '+peer.name+' loaded from '+peer.origin+'. Calculated in this tab.';
  el('forecast-chart').innerHTML=svg;
  el('forecast-caption').textContent=caption;
  el('before-after').innerHTML=compare;
  open('forecast-detail');
};
el('open-trace').onclick=()=>open('trace-dialog');
el('ask').onclick=()=>{
  el('goal-error').hidden=true;
  el('question').value='';
  open('goal-dialog');
};
el('ask-form').onsubmit=async e=>{
  e.preventDefault();
  try {
    const question=el('question').value.trim();
    if(!question) throw Error('Enter one priority.');
    if(await update(question)) {
      el('goal-dialog').close();
      el('question').value='';
      announce('Priority changed to '+objectives[choice()]+'. '+(current.out.best?label(current.out.best):'No match.'));
    }
  } catch(error) {
    el('goal-error').hidden=false;
    el('goal-error').textContent=error.message;
    el('question').focus();
  }
};
for(const b of document.querySelectorAll('.suggestions button')) b.onclick=()=>{
  el('question').value=b.textContent;
  el('ask-form').requestSubmit();
};
el('jump').onclick=focusResults;
el('test-next').onclick=async()=>{
  if(!current?.out.next)return;
  previousPeak=current.input.demand;
  setValue('demand',current.out.next.baseline);
  el('undo').textContent=`← Restore previous peak of ${previousPeak} req/s`;
  el('restore').hidden=false;
  if(await update())focusResults();
};
el('undo').onclick=async()=>{
  if(previousPeak===null)return;
  setValue('demand',previousPeak);
  clearPrevious();
  if(await update())focusResults();
};
for (const input of inputs) input.addEventListener('input',()=>{clearPrevious();update();});
el('budget').addEventListener('change',()=>{
  if(el('budget').getAttribute('aria-invalid')==='false') el('budget').value=Number(el('budget').value).toFixed(2);
});
for (const b of document.querySelectorAll('[data-step]')) b.onclick=()=>{
  clearPrevious();
  const field=b.closest('.number').querySelector('input');
  const next=Math.min(+field.max,Math.max(+field.min,(field.valueAsNumber||0)+Number(b.dataset.step)));
  field.value=next.toFixed(field.id==='budget'?2:0);
  update();
};
el('priority').onchange=()=>{clearPrevious();update();};
el('reserve').onchange=()=>{clearPrevious();update();};
el('reset').onclick=()=>preset('default');
el('burst').onclick=()=>toggleBurst();
el('bundled').onclick=()=>toggleBurst(true);
el('scenario').onchange=async e=>{if(e.target.value && await preset(e.target.value))focusResults();};
el('rows').onclick=e=>{
  const b=e.target.closest('[data-id]');
  if(!b || !current)return;
  showRow(current.out.families.find(row=>row.id===b.dataset.id));
  if(el('results').getBoundingClientRect().top<0) focusResults();
};
el('back').onclick=()=>{showRow(current.out.best);focusResults();};
el('changes').onclick=async e=>{
  const key=e.target.closest('[data-fix]')?.dataset.fix;
  if(!key||!current) return;
  setValue(key,current.out.changes[key]);
  if(await update()) focusResults();
};
el('diagnose').onclick=async()=>{
  if(!app)return;
  const lines=await app.checks();
  el('diagnostics').replaceChildren(...lines.map(r=>{
    const p=document.createElement('p');
    p.textContent=`${r.pass?'PASS':'FAIL'} · ${r.name} — ${r.message}`;
    return p;
  }));
};
el('save').onclick=()=>{
  if(!current)return;
  const saved=receipt(app.data,current.input,current.out);
  const href=URL.createObjectURL(new Blob([JSON.stringify(saved,null,2)+'\n'],{type:'application/json'}));
  const a=document.createElement('a');
  a.download='headroom-plan.json';
  a.href=href;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(href),1500);
  announce('A JSON download of the full decision was requested.');
};
el('verify').onclick=()=>{
  verification++;
  el('verification').textContent='';
  el('receipt').value='';
  open('replay');
};
el('receipt').onchange=async e=>{
  const file=e.target.files[0];
  const id=++verification;
  if(!file)return;
  try{
    if(file.size>32000)throw Error('Choose a plan under 32 KB.');
    const out=await replay(app,await file.text());
    if(id===verification)el('verification').textContent='Reproduced all decision fields. '+(out.best?label(out.best)+' at '+dollars(out.best.cost)+'/h.':'No fleet qualified.');
  }catch(error){if(id===verification)el('verification').textContent='Could not verify. '+error.message;}
};
el('retry').onclick=()=>location.reload();
async function boot(){
  el('diagnose').disabled=el('ask').disabled=el('verify').disabled=true;
  try {
    app=await start({base:document.baseURI,onEvent:contact});
    el('diagnose').disabled=el('ask').disabled=el('verify').disabled=el('burst').disabled=false;
    await update();
  } catch(e) {
    contact('Stopped · '+e.message);
    waiting('The planner could not start',e.message+' Check the local server and JSON files.',true);
  }
}
boot();
