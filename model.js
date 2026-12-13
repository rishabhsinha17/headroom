import {requireThat} from './contract.js';
import {MODEL,words,loadModel} from './neural.js';
export {MODEL};
const clarify='Choose one priority or state an order, such as “cost over speed”. Keep numbers in the workload fields.';
const labels=['cost','latency','capacity','clarify'];
const excluded=/\d|\b(?:not|no|never|don't|dont|avoid|ignore|except|without|discard|send|buy|purchase|deploy|abandon|higher cost|lower capacity|lower throughput|higher latency|more expensive|less capacity|increase latency|increase cost)\b/i;
// Intent is unidirectional. The optimizer can reduce latency or cost or raise
// capacity, and must ask again when a request says the opposite.
const unsupported=/\b(?:(?:do|does|ca|wo|would|should|is|are|did|could)n['’]?t|slowest|slower|little about|less than|rather than|instead of|(?:more|higher|highest|max(?:imize)?|greater|increase|raise|worse) (?:the )?(?:costs?|prices?|bill|spend|fees?|latency|lag|delay|response time)|(?:less|low|lower|lowest|min(?:imize)?|reduce|decrease|cut) (?:the )?(?:capacity|throughput|headroom|speed|traffic|qps|rps|requests))\b/i;
const discourse=new Set('value choice improve optimize hour hourly handle biggest shortest smallest cut save and or plus vs'.split(' '));
const divider=/\s+(?:over|before|ahead of|(?:matters )?more than|first,? then)\s+/i;
export function tokenize(router,text){
  requireThat(!unsupported.test(text) && !excluded.test(text.replace(/\bp95\b/ig,'')),clarify);
  const parts=(' '+text.trim().replace(/[?!.]+$/,'')+' ').split(divider);
  requireThat(parts.length<=2,clarify);
  return parts.map(part=>{
    const xs=words(part).filter(router.known);
    // Check independent substantive words before trusting a high sequence
    // score on an ambiguous conjunction. Only the full clause can set a goal.
    const terms=new Set(xs.filter(x=>!discourse.has(x)));
    requireThat(terms.size && xs.length<=12,clarify);
    if(terms.size>1){
      const votes=new Set([...terms].map(t=>router.session()(['@plan',t,'@goal'],labels)));
      requireThat(votes.size===1 && !votes.has('clarify'),clarify);
    }
    return ['@plan',...xs,'@goal'];
  });
}

// Model-selected operations, with an independent legality check at each transition.
// A score is a decoder softmax value, not a calibrated probability of correctness.
export function inferGoal(router,text,report=()=>{}){
  const [first,second]=tokenize(router,text);
  const step=router.session(report);
  const objective=step(first,labels);
  requireThat(objective!=='clarify',clarify);
  let alternate;
  if(second){
    alternate=router.session(report)(second,labels);
    requireThat(alternate!=='clarify' && alternate!==objective,clarify);
  }
  return {step,objective,alternate};
}

const dollars=cents=>'$'+(cents/100).toFixed(2);
function contrast(a,b){
  const x=a.best,y=b.best;
  requireThat(x && y,'Comparison lost a feasible candidate.');
  if(x.id===y.id && x.count===y.count)
    return `Both priorities select ${x.count} × ${x.name}.`;
  return `For ${b.spec.objective} instead, ${y.count} × ${y.name} costs ${dollars(y.cost)}/h at ${y.p95} ms with ${y.spare} req/s spare. The ${a.spec.objective} pick costs ${dollars(x.cost)}/h at ${x.p95} ms with ${x.spare} spare.`;
}

export async function* generate({program,args,router,report}){
  if(program.kind==='quantile'){
    const step=router.session(report);
    const op=step(['@forecast'],['quantile']);
    requireThat(op==='quantile','Unsupported forecast operation.');
    const sample=program.percentages.toSorted((a,b)=>a-b);
    const percent=sample[Math.ceil(sample.length*program.percentile/100)-1];
    step(['@computed'],['finish']);
    yield {type:'summary',text:`${percent}% of baseline · ${sample.length} launch windows`};
    return {percent,demand:Math.ceil(args.demand*percent/100)};
  }
  if(program.kind==='size'){
    const step=router.session(report);
    let op=step(['@engineer'],['read']);
    let curves, result;
    for(let n=0;n<3;n++){
      if(op==='read'){
        curves=yield {type:'mcp',name:program.tool,params:{}};
        op=step(['@curves'],['evaluate']);
      }else if(op==='evaluate'){
        result=yield {type:'action',name:program.action,params:args,curves};
        op=step(['@evaluated'],['finish']);
      }else if(op==='finish'){
        yield {type:'summary',text:`${result.passing} of ${result.count} fleets pass every constraint.`};
        return result;
      }
    }
    throw Error('Incomplete sizing operation.');
  }
  requireThat(program.kind==='route','Unsupported model program.');
  const {step,objective,alternate}=inferGoal(router,args.goal,report);
  yield {type:'delta',text:`Priority · ${objective}${alternate?' over '+alternate:''}`};
  const mode=args.burst?'@burst':'@steady';
  const {limit,budget,reserve}=args;
  const size=(demand,goal=objective)=>({type:'agent',name:program.delegate,
    params:{objective:goal,demand,limit,budget,reserve}});
  let peak={demand:args.demand,percent:100},decision,baselinePlan=null,next=null;
  let fit,frontier;
  // Track obligations, not a next-call script. The model can satisfy these in
  // any order. It can neither repeat an action nor finish with work remaining.
  const remaining=new Set();
  const more=obs=>step(obs,remaining.size?[...remaining]:['finish']);
  // Never change a hard limit based on a model token. The router must request
  // the necessary data through the published graph before we accept a result.
  let op=step([mode],args.burst?['consult']:['size']);
  for(let n=0;n<7;n++){
    switch(op){
      case 'consult':
        peak=yield {type:'peer',name:program.peer,params:{demand:args.demand}};
        op=step(['@ratio'],['size']);
        break;
      case 'size': {
        decision=yield size(peak.demand);
        fit=Boolean(decision.best);
        frontier=fit?Math.floor(decision.best.ceiling*100/peak.percent)+1:null;
        if(args.burst)remaining.add('baseline');
        if(fit && frontier<=5000)remaining.add('probe');
        if(fit && alternate)remaining.add('contrast');
        op=more([mode,alternate?'@ranked':'@single',fit?'@fit':'@blocked']);
        break;
      }
      case 'contrast': {
        const other=yield size(peak.demand,alternate);
        remaining.delete('contrast');
        const explanation=contrast(decision,other);
        yield {type:'delta',text:explanation};
        op=more([mode,'@quoted']);
        break;
      }
      case 'baseline': {
        const ordinary=yield size(args.demand);
        baselinePlan={demand:args.demand,best:ordinary.best};
        remaining.delete('baseline');
        op=more([fit?'@fit':'@blocked']);
        break;
      }
      case 'probe': {
        if(frontier<=5000){
          const demand=Math.ceil(frontier*peak.percent/100);
          const beyond=yield size(demand);
          next={baseline:frontier,demand,best:beyond.best,minimumBudget:beyond.changes.budget??null};
        }
        remaining.delete('probe');
        op=more(['@tested']);
        break;
      }
      case 'finish': {
        const changes={...decision.changes};
        if(changes.demand){
          changes.demand=Math.floor(changes.demand*100/peak.percent);
          if(!changes.demand)delete changes.demand;
        }
        yield {type:'summary',text:decision.best?`${decision.best.count} × ${decision.best.name}`:'No fleet fits.'};
        // Comparison is conversational. Receipts store the primary constrained
        // decision only and never retain the free-text request.
        return {...decision,changes,peak,next,baselinePlan};
      }
      default: throw Error('Unexpected decoder output.');
    }
  }
  throw Error('Model did not finish in the allowed number of turns.');
}

export function createRouter(doc) {
  return loadModel(doc);
}
