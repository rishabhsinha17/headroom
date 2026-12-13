import { requireThat, keys, integer } from './contract.js';

export const MODEL = 'headroom-unigram-v1';
const labels = ['cost','latency','capacity'];
const ignored = new Set('i me my it want we the an a that is give get which option choose find most best by please and can you for with to make keep as possible on in per fleet how what do show would of low lowest high highest more less minimize maximize optimize reduce increase'.split(' '));
const tokens = s => (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(w => !ignored.has(w));

// One Laplace-smoothed unigram language model per objective. Uniform priors.
// Unknown/contradictory goals abstain. These scores never relax a constraint.
export function train(corpus) {
  requireThat(keys(corpus,['model',...labels]) && corpus.model === MODEL,'Unknown local model.');
  const vocab = new Set();
  const models = labels.map(label => {
    const examples = corpus[label];
    requireThat(Array.isArray(examples) && integer(examples.length,1,100)
      && examples.every(s => typeof s === 'string' && s.length <= 140),'Invalid training examples.');
    const words = examples.flatMap(tokens);
    const counts = new Map();
    for (const word of words) {
      counts.set(word,(counts.get(word) ?? 0)+1);
      vocab.add(word);
    }
    return {label,counts,total:words.length};
  });
  return function infer(sentence) {
    const words = tokens(sentence).filter(w => vocab.has(w));
    const scores = models.map(m => ({
      label:m.label,
      log:words.reduce((a,w) => a + Math.log(((m.counts.get(w) ?? 0)+1)/(m.total+vocab.size)),0),
      hits:words.filter(w => m.counts.has(w)).length
    })).sort((a,b) => b.log-a.log);
    const [first,second] = scores;
    const ambiguous = !words.length || second.hits > 0 || first.log-second.log < 0.35
      || /\d|\b(not|no|never|avoid|ignore|except|without|don't|higher cost|lower throughput|lower capacity|higher latency)\b/i.test(sentence.replace(/\bp95\b/ig,''));
    requireThat(!ambiguous,'Choose one priority. Try “cheapest”, “fastest” or “most headroom”. Use the fields for numbers.');
    return first.label;
  };
}

// Constrained streaming decoder. Operations are chosen from data-only programs.
// The model never evaluates instructions as code or grants tool permissions.
export async function* generate({program,args,infer}) {
  if (program.kind === 'quantile') {
    const sample = program.percentages.toSorted((a,b) => a-b);
    const percent = sample[Math.ceil(sample.length * program.percentile / 100)-1];
    yield {type:'delta',text:`${percent}% of baseline · ${sample.length} launch windows`};
    return {percent,demand:Math.ceil(args.demand*percent/100)};
  }
  if (program.kind === 'size') {
    const curves = yield {type:'mcp',name:program.tool,params:{}};
    const decision = yield {type:'action',name:program.action,params:args,curves};
    yield {type:'delta',text:`${decision.passing} of ${decision.count} fleets pass every constraint.`};
    return decision;
  }
  requireThat(program.kind === 'route','Unsupported model program.');
  const objective = infer(args.goal);
  yield {type:'delta',text:`Priority · ${objective}`};
  const peak = args.burst
    ? yield {type:'peer',name:program.peer,params:{demand:args.demand}}
    : {demand:args.demand,percent:100};
  const {limit,budget,reserve} = args;
  const decision = yield {type:'agent',name:program.delegate,params:{objective,demand:peak.demand,limit,budget,reserve}};
  // Changes are displayed as the user's original pre-surge baseline.
  const changes = {...decision.changes};
  if (changes.demand) {
    changes.demand = Math.floor(changes.demand*100/peak.percent);
    if (!changes.demand) delete changes.demand;
  }
  let baselinePlan = null;
  if (args.burst) {
    yield {type:'delta',text:'Recheck the original demand for comparison.'};
    const ordinary = yield {type:'agent',name:program.delegate,params:{objective,demand:args.demand,limit,budget,reserve}};
    baselinePlan = {demand:args.demand,best:ordinary.best};
  }

  // An independent delegation checks the very first baseline rate
  // where the selected fleet violates its SLO. Repeating an agent is not a cycle.
  let next = null;
  if (decision.best) {
    const baseline = Math.floor(decision.best.ceiling*100/peak.percent)+1;
    if (baseline <= 5000) {
      const demand = Math.ceil(baseline*peak.percent/100);
      yield {type:'delta',text:`Recheck at ${baseline} baseline req/s · ${demand} test req/s`};
      const beyond = yield {type:'agent',name:program.delegate,params:{objective,demand,limit,budget,reserve}};
      next = {baseline,demand,best:beyond.best,minimumBudget:beyond.changes.budget??null};
    }
  }
  yield {type:'delta',text:decision.best ? `${decision.best.count} × ${decision.best.name}` : 'No fleet fits.'};
  return {...decision,changes,peak,next,baselinePlan};
}
