// @ts-check
// Directed grid A* model recovered from the original Flash implementation.

/** @typedef {string} GridKey */
/** @typedef {[number, number]} GridPosition */
/** @typedef {Map<GridKey, GridKey[]>} DirectedEdges */
/** @typedef {Map<GridKey, number>} PathCostMap */
/** @typedef {(key: GridKey) => GridKey[]} NeighborProvider */

/**
 * @typedef {object} FindOptions
 * @property {PathCostMap} [costMap]
 * @property {boolean} [hasTeleport]
 * @property {number} [maxTries]
 * @property {NeighborProvider} [neighbors]
 */

/**
 * @typedef {object} AStarRoute
 * @property {GridKey[]} path
 * @property {number} cost
 */

/**
 * @typedef {object} ExitGraph
 * @property {DirectedEdges} edges
 * @property {GridKey[]} exits
 */

/** @typedef {AStarRoute & { exit: GridKey }} BestExitRoute */

/**
 * @typedef {object} OpenNode
 * @property {GridKey} key
 * @property {number} g
 * @property {number} score
 * @property {OpenNode | null} parent
 * @property {number} index
 */

/**
 * @typedef {object} FlashAStarApi
 * @property {(edges: DirectedEdges, start: GridKey, goal: GridKey, options?: FindOptions) => AStarRoute | null} find
 * @property {(graph: ExitGraph, start: GridKey, options?: FindOptions) => BestExitRoute | null} bestExit
 */

/** @param {GridKey} key @returns {GridPosition} */
const position = key => [key.charCodeAt(0)-65, Number(key.slice(1))-1];
/** @param {number} x @param {number} y @returns {GridKey} */
const cell = (x,y) => String.fromCharCode(65+x)+(y+1);

/**
 * @param {GridKey[]} adjacent
 * @param {GridKey} key
 * @returns {GridKey[]}
 */
function orderedNeighbors(adjacent, key) {
  const [x,y]=position(key);
  if(adjacent.length<=1) return adjacent; // directed portal entrance has one edge
  const order=[cell(x+1,y),cell(x-1,y),cell(x,y+1),cell(x,y-1)];
  const result=order.filter(k=>adjacent.includes(k));
  if(result.length!==adjacent.length) throw Error('Unexpected non-grid or duplicate neighbors at '+key);
  return result;
}

/**
 * @param {DirectedEdges} edges
 * @param {GridKey} start
 * @param {GridKey} goal
 * @param {FindOptions} [options]
 * @returns {AStarRoute | null}
 */
function find(edges,start,goal,options={}) {
  const {costMap=new Map(),hasTeleport=false,maxTries=15000,neighbors}=options;
  if(!(edges instanceof Map)||!(costMap instanceof Map)||typeof hasTeleport!=='boolean'||
      !Number.isSafeInteger(maxTries)||maxTries<1||(neighbors!==undefined&&typeof neighbors!=='function')) throw Error('Invalid Flash A* inputs');
  if(!edges.has(start)||!edges.has(goal)) return null;
  if(start===goal) return {path:[goal],cost:0};
  const [gx,gy]=position(goal);
  // AS3 int arithmetic: truncate toward zero and keep signed 32-bit semantics.
  /** @param {GridKey} key @param {number} g @returns {number} */
  const score=(key,g)=>{
    if(hasTeleport) return g;
    const [x,y]=position(key);
    return (g+Math.sqrt((gx-x)**2+(gy-y)**2)*100)|0;
  };
  /** @type {Map<GridKey, OpenNode>} */
  const nodes=new Map();
  const closed=new Set();
  /** @type {(OpenNode | null)[]} */
  const heap=[null];
  /** @param {number} i @param {number} j */
  const swap=(i,j)=>{
    const a=/** @type {OpenNode} */ (heap[i]);
    const b=/** @type {OpenNode} */ (heap[j]);
    heap[i]=b;heap[j]=a;a.index=j;b.index=i;
  };
  /** @param {OpenNode} node */
  const up=node=>{
    let i=node.index;
    while(i>1){const p=Math.floor(i/2);if(/** @type {OpenNode} */ (heap[i]).score>=/** @type {OpenNode} */ (heap[p]).score)break;swap(i,p);i=p;}
  };
  const down=()=>{
    let i=1;
    while(true){
      let next=i;
      if(i*2<heap.length&&/** @type {OpenNode} */ (heap[next]).score>/** @type {OpenNode} */ (heap[i*2]).score)next=i*2;
      if(i*2+1<heap.length&&/** @type {OpenNode} */ (heap[next]).score>/** @type {OpenNode} */ (heap[i*2+1]).score)next=i*2+1;
      if(next===i)break;
      swap(i,next);i=next;
    }
  };
  /**
   * @param {GridKey} key
   * @param {number} g
   * @param {number} f
   * @param {OpenNode | null} parent
   * @returns {OpenNode}
   */
  const open=(key,g,f,parent)=>{
    const node={key,g,score:f,parent,index:heap.length};
    nodes.set(key,node);heap.push(node);up(node);return node;
  };
  const pop=()=>{
    const top=/** @type {OpenNode} */ (heap[1]);
    const last=/** @type {OpenNode} */ (heap.pop());
    if(heap.length>1){heap[1]=last;last.index=1;down();}
    closed.add(top.key);return top;
  };
  /** @param {OpenNode} node @returns {AStarRoute} */
  const finish=node=>{
    const path=[];
    let current=node;
    while(current.parent){path.push(current.key);current=current.parent;}
    return {path:path.reverse(),cost:node.g};
  };
  open(start,0,0,null);
  let tries=0;
  while(heap.length>1){
    if(++tries>maxTries)return null;
    const top=pop();
    const adjacent=neighbors
      ? neighbors(top.key)
      : /** @type {GridKey[]} */ (edges.get(top.key));
    for(const key of orderedNeighbors(adjacent,top.key)){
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

/**
 * @param {ExitGraph} graph
 * @param {GridKey} start
 * @param {FindOptions} [options]
 * @returns {BestExitRoute | null}
 */
function bestExit(graph,start,options) {
  /** @type {BestExitRoute | null} */
  let best=null;
  for(const exit of graph.exits){
    const route=find(graph.edges,start,exit,options);
    if(route&&(!best||route.cost<best.cost))best={...route,exit};
  }
  return best;
}

/** @type {FlashAStarApi} */
const api = { find, bestExit };
export { api as default, api as FlashAStar, api as 'module.exports' };
