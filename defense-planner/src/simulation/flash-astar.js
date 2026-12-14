'use strict';
(() => {
// The caller supplies a directed grid graph and the current shared costMap.
const position = key => [key.charCodeAt(0)-65, Number(key.slice(1))-1];
const cell = (x,y) => String.fromCharCode(65+x)+(y+1);
function orderedNeighbors(adjacent, key) {
  const [x,y]=position(key);
  if(adjacent.length<=1) return adjacent; // directed portal entrance has one edge
  const order=[cell(x+1,y),cell(x-1,y),cell(x,y+1),cell(x,y-1)];
  const result=order.filter(k=>adjacent.includes(k));
  if(result.length!==adjacent.length) throw Error('Unexpected non-grid or duplicate neighbors at '+key);
  return result;
}
function find(edges,start,goal,{costMap=new Map(),hasTeleport=false,maxTries=15000,neighbors}={}) {
  if(!(edges instanceof Map)||!(costMap instanceof Map)||typeof hasTeleport!=='boolean'||
      !Number.isSafeInteger(maxTries)||maxTries<1||(neighbors!==undefined&&typeof neighbors!=='function')) throw Error('Invalid Flash A* inputs');
  if(!edges.has(start)||!edges.has(goal)) return null;
  if(start===goal) return {path:[goal],cost:0};
  const [gx,gy]=position(goal);
  // AS3 int arithmetic: truncate toward zero and keep signed 32-bit semantics.
  const score=(key,g)=>{
    if(hasTeleport) return g;
    const [x,y]=position(key);
    return (g+Math.sqrt((gx-x)**2+(gy-y)**2)*100)|0;
  };
  const nodes=new Map(),closed=new Set(),heap=[null];
  const swap=(i,j)=>{const a=heap[i],b=heap[j];heap[i]=b;heap[j]=a;a.index=j;b.index=i;};
  const up=node=>{
    let i=node.index;
    while(i>1){const p=Math.floor(i/2);if(heap[i].score>=heap[p].score)break;swap(i,p);i=p;}
  };
  const down=()=>{
    let i=1;
    while(true){
      let next=i;
      if(i*2<heap.length&&heap[next].score>heap[i*2].score)next=i*2;
      if(i*2+1<heap.length&&heap[next].score>heap[i*2+1].score)next=i*2+1;
      if(next===i)break;
      swap(i,next);i=next;
    }
  };
  const open=(key,g,f,parent)=>{
    const node={key,g,score:f,parent,index:heap.length};
    nodes.set(key,node);heap.push(node);up(node);return node;
  };
  const pop=()=>{
    const top=heap[1],last=heap.pop();
    if(heap.length>1){heap[1]=last;last.index=1;down();}
    closed.add(top.key);return top;
  };
  const finish=node=>{
    const path=[];
    for(let n=node;n.parent;n=n.parent)path.push(n.key);
    return {path:path.reverse(),cost:node.g};
  };
  open(start,0,0,null);
  let tries=0;
  while(heap.length>1){
    if(++tries>maxTries)return null;
    const top=pop();
    for(const key of orderedNeighbors(neighbors ? neighbors(top.key) : edges.get(top.key),top.key)){
      if(!edges.has(key))throw Error('Edge points outside graph: '+key);
      if(closed.has(key))continue;
      const extra=costMap.get(key)??0;
      if(!Number.isInteger(extra)||extra< -2147483648||extra>2147483647)throw Error('Invalid int costMap value: '+key);
      const g=(top.g+100+extra)|0, f=score(key,g);
      const previous=nodes.get(key);
      if(previous){
        if(g<previous.g){previous.g=g;previous.score=f;previous.parent=top;up(previous);}
      }else{
        const node=open(key,g,f,top);
        // Original find returns on first discovery, not when the goal is popped.
        if(key===goal)return finish(node);
      }
    }
  }
  return null;
}
function bestExit(graph,start,options) {
  let best=null;
  for(const exit of graph.exits){
    const route=find(graph.edges,start,exit,options);
    if(route&&(!best||route.cost<best.cost))best={...route,exit};
  }
  return best;
}
const api = {find,bestExit};
if (typeof module !== 'undefined' && module.exports && typeof require === 'function') module.exports = api;
else globalThis.FlashAStar = api;
})();
