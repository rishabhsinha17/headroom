// A small recurrent decoder. Training and serving share exactly this forward pass.
// Each token contributes a learned row of gate biases (one-hot input embedding).
import { requireThat } from './contract.js';

export const MODEL='headroom-tool-gru-v2';
export const actions=['cost','latency','capacity','clarify','consult','size','contrast','baseline',
  'probe','read','evaluate','quantile','finish'];
export const stop=new Set('i a me how does do the can we which find our as are an my will should if by you please for would give is to in option per want than on be of could need most more less least higher high highest lower low lowest it this fleet make show what choose plan planning get keep out small largest minimum maximum minimize maximize increase reduce which one from when'.split(' '));
export const words = text => (text.toLowerCase().match(/[a-z0-9]+/g)??[]).filter(t=>!stop.has(t));
export const WIDTH=24;
export const SIZE=actions.length;
export const sigmoid = x => 1/(1+Math.exp(-x));
export function layout(V) {
  const H=WIDTH;
  const hidden=3*H*V;
  const output=hidden+3*H*H;
  const bias=output+SIZE*H;
  return {H,hidden,output,bias,length:bias+SIZE};
}
export function cell(m,h,x) {
  const {H,hidden,w}=m;
  const z=new Float64Array(H), r=new Float64Array(H), q=new Float64Array(H);
  const masked=new Float64Array(H), next=new Float64Array(H);
  for(let j=0;j<H;j++) {
    let a=w[x*H*3+j], b=w[x*H*3+H+j];
    for(let k=0;k<H;k++){
      a+=w[hidden+j*H+k]*h[k];
      b+=w[hidden+(H+j)*H+k]*h[k];
    }
    z[j]=sigmoid(a);r[j]=sigmoid(b);masked[j]=r[j]*h[j];
  }
  for(let j=0;j<H;j++) {
    let a=w[x*H*3+2*H+j];
    for(let k=0;k<H;k++) a+=w[hidden+(2*H+j)*H+k]*masked[k];
    q[j]=Math.tanh(a);
    next[j]=z[j]*h[j]+(1-z[j])*q[j];
  }
  return {x,h,z,r,q,masked,next};
}
export function probabilities(m,h){
  const {H,w,output,bias}=m;
  const p=new Float64Array(SIZE);
  for(let j=0;j<SIZE;j++){
    p[j]=w[bias+j];
    for(let k=0;k<H;k++)p[j]+=w[output+j*H+k]*h[k];
  }
  const max=Math.max(...p);
  let total=0;
  for(let j=0;j<SIZE;j++){p[j]=Math.exp(p[j]-max);total+=p[j];}
  for(let j=0;j<SIZE;j++)p[j]/=total;
  return p;
}

export function loadModel(file) {
  requireThat(file?.model===MODEL && file.format==='gru24-i16le' &&
    Array.isArray(file.tokens) && file.tokens.length<290 && file.tokens.every(w=>typeof w==='string')
    && new Set(file.tokens).size===file.tokens.length && Number.isFinite(file.scale) && file.scale>0 && file.scale<1,
    'Invalid local model.');
  const vocab=new Map(file.tokens.map((s,i)=>[s,i]));
  const m=layout(vocab.size);
  const bytes=Uint8Array.from(atob(file.weights),c=>c.charCodeAt(0));
  requireThat(bytes.length===m.length*2,'Incomplete local model.');
  const view=new DataView(bytes.buffer);
  m.w=Float64Array.from({length:m.length},(_,i)=>view.getInt16(2*i,true)*file.scale);
  function session(onPrediction=()=>{}){
    let h=new Float64Array(WIDTH);
    function feed(token) {
      requireThat(vocab.has(token),'Unknown model input.');
      h=cell(m,h,vocab.get(token)).next;
    }
    return (observations,choices,threshold=.92)=>{
      for(const token of observations)feed(token);
      const p=probabilities(m,h);
      const confidence=Math.max(...p);
      const action=actions[p.indexOf(confidence)];
      onPrediction({action,confidence});
      // Decode over the whole vocabulary before checking legality. No substitution
      // of a scripted action when a prediction is uncertain or out of sequence.
      requireThat(confidence>=threshold && choices.includes(action),
        choices.includes('clarify')?'Choose one priority or give an explicit preference.':'Model did not produce an allowed action.');
      feed('>'+action);
      return action;
    };
  }
  return {session,known:w=>vocab.has(w),parameters:m.length};
}
