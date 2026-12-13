'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
require('../src/data/data.js');

test('all 30 gem icons use embedded original Flash vector artwork', () => {
  const css = fs.readFileSync(path.join(__dirname, '../web/style.css'), 'utf8');
  for (const id of Object.keys(globalThis.BattleData.gems)) {
    const selector = '.gem-icon.gem-' + id.slice(0, -1) + '.gem-tier-' + id.at(-1) + ' { background-image: url("data:image/svg+xml,';
    const start = css.indexOf(selector);
    if (start < 0) throw new Error('Missing gem icon: ' + id);
    const svg = decodeURIComponent(css.slice(start + selector.length, css.indexOf('");', start)));
    if (!svg.startsWith('<svg ') || !svg.includes('<path ') || !svg.endsWith('</svg>')) throw new Error('Invalid SVG: ' + id);
  }
  if (css.includes('clip-path: polygon(')) throw new Error('Placeholder gem artwork remains');
});

function pickerRegression(source, gemNames) {
  const assert=(v,m)=>{if(!v)throw Error(m)};
  const start=source.indexOf('  const cellGemOptions = new Map();'), end=source.indexOf('  function renderScenario() {',start);
  const iconStart=source.indexOf('  function createGemIcon(id) {'), iconEnd=source.indexOf('  function gemButton(',iconStart);
  assert(start>=0 && end>start && iconStart>=0 && iconEnd>iconStart,'picker source');
  const nodes=new Map();
  const doc={activeElement:null,events:{},createElement:t=>new El(t),addEventListener(n,f){this.events[n]=f}};
  class El {
    constructor(t){this.tagName=t;this.children=[];this.attributes={};this.events={};this.disabled=false;this.hidden=false}
    append(...x){this.children.push(...x)}
    replaceChildren(...x){this.children=x}
    setAttribute(k,v){this.attributes[k]=String(v)}
    addEventListener(k,f){this.events[k]=f}
    contains(x){return x===this||this.children.some(c=>c instanceof El&&c.contains(x))}
    focus(){doc.activeElement=this}
    fire(k,e={}){if(!this.disabled)this.events[k]?.(e)}
  }
  const $=id=>{if(!nodes.has(id))nodes.set(id,new El('div'));return nodes.get(id)};
  $('cell-gem-picker').append($('cell-gem'),$('cell-gem-menu'));
  $('cell-gem').append($('cell-gem-value'));
  $('cell-gem-menu').hidden=true;
  const state={cells:{D3:{type:'shaota',gem:'lv2'},D4:{type:'shaota',gem:'lan3'},D5:{type:'wall'}}};
  let updates=0, ui;
  const update=()=>{updates++;const cell=state.cells[ui.selected()];ui.renderCellGemPicker(cell.type==='shaota',cell.gem)};
  ui=new Function('$','document','state','B','gemNames','gemColor','updateBoard',source.slice(iconStart,iconEnd)+source.slice(start,end)+"\nlet selected='D3'; initCellGemPicker(); return {renderCellGemPicker,cellGemOptions,chooseCellGem,select:key=>{selected=key;},selected:()=>selected};")($,doc,state,{towerTypes:['shaota']},gemNames,id=>id.slice(0,-1),update);
  const trigger=$('cell-gem'),menu=$('cell-gem-menu'),value=$('cell-gem-value'),option=id=>ui.cellGemOptions.get(id);
  ui.renderCellGemPicker(true,'lv2');
  assert(ui.cellGemOptions.size===31,'all 30 gems plus none');
  assert(value.children[0].className==='gem-icon gem-lv gem-tier-2'&&value.children[1]===gemNames.lv2,'current icon and name');
  assert(option('lan3').children[0].className==='gem-icon gem-lan gem-tier-3','option uses game icon class');
  assert(option('').children[0]==='无','none option');
  trigger.fire('click');
  assert(!menu.hidden&&trigger.attributes['aria-expanded']==='true'&&doc.activeElement===option('lv2'),'open focuses selected gem');
  let prevented=0;
  $('cell-gem-picker').fire('keydown',{key:'ArrowDown',preventDefault(){prevented++}});
  assert(prevented===1&&doc.activeElement===option('lv3'),'arrow navigation');
  option('lan3').fire('click');
  assert(state.cells.D3.gem==='lan3'&&updates===1&&menu.hidden&&doc.activeElement===trigger,'change and restore focus');
  assert(option('lan3').attributes['aria-pressed']==='true','selected option synchronized');
  trigger.fire('click'); option('lan3').fire('click');
  assert(updates===1,'same gem does not invalidate');
  trigger.fire('click'); option('').fire('click');
  assert(state.cells.D3.gem===''&&value.children[0]==='无'&&updates===2,'clear gem');
  trigger.fire('click'); $('cell-gem-picker').fire('keydown',{key:'Escape',preventDefault(){}});
  assert(menu.hidden&&doc.activeElement===trigger,'escape closes');
  trigger.fire('click'); doc.events.pointerdown({target:new El('outside')});
  assert(menu.hidden,'outside closes');
  trigger.fire('click'); doc.events.focusin({target:new El('outside')});
  assert(menu.hidden,'focus leaving closes');
  ui.select('D4');ui.renderCellGemPicker(true,'lan3');
  assert(value.children[1]===gemNames.lan3,'different tower restores value');
  trigger.fire('click');ui.select('D5');ui.renderCellGemPicker(false,'');ui.chooseCellGem('hong1');
  assert(trigger.disabled&&menu.hidden&&!state.cells.D5.gem&&updates===2,'non-tower disabled and guarded');
}

test('all supported buildings use original game artwork and icon picker', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '../web', name), 'utf8');
  const data = globalThis.BattleData;
  const css = read('style.css');
  for (const id of [...Object.keys(data.towers), 'wall', ...Object.keys(data.supports)]) {
    const prefix = '.building-icon.building-' + id + ' { background-image: url("data:image/svg+xml,';
    const start = css.indexOf(prefix);
    if (start < 0) throw new Error('Missing building icon: ' + id);
    const svg = decodeURIComponent(css.slice(start + prefix.length, css.indexOf('");', start)));
    if (!svg.startsWith('<svg ') || !svg.includes('<path ') || !svg.endsWith('</svg>')) throw new Error('Invalid building SVG: ' + id);
  }
  if (!read('app.js').includes('name.append(createBuildingIcon(cell.type), caption)')) throw new Error('Board building icon missing');
  if (!read('index.html').includes('id="cell-type-menu"')) throw new Error('Building picker missing');
});

function buildingPickerRegression(source,data){
  const assert=(condition,message)=>{if(!condition)throw Error(message)};
  const start=source.indexOf('  function createBuildingIcon(id) {'),end=source.indexOf('  function renderScenario() {',start);
  assert(start>=0&&end>start,'building picker source');
  const nodes=new Map(),doc={activeElement:null,events:{},createElement:t=>new El(t),addEventListener(n,f){this.events[n]=f}};
  class El{
    constructor(t){this.tagName=t;this.children=[];this.attributes={};this.events={};this.disabled=false;this.hidden=false}
    append(...x){this.children.push(...x)}
    replaceChildren(...x){this.children=x}
    setAttribute(k,v){this.attributes[k]=String(v)}
    addEventListener(k,f){this.events[k]=f}
    contains(x){return x===this||this.children.some(c=>c instanceof El&&c.contains(x))}
    focus(){doc.activeElement=this}
    fire(k,e={}){if(!this.disabled)this.events[k]?.(e)}
  }
  const $=id=>{if(!nodes.has(id))nodes.set(id,new El('div'));return nodes.get(id)};
  $('cell-type-picker').append($('cell-type'),$('cell-type-menu'));$('cell-type').append($('cell-type-value'));$('cell-type-menu').hidden=true;
  const state={cells:{D3:{type:'shaota',level:18,gem:'lv2'},D4:{type:'niulang'},D5:{type:'wall'}}};
  const B={towers:data.towers,towerTypes:Object.keys(data.towers),supports:data.supports,position:key=>[key,0],canBuild:(_,key)=>key!=='A1'};
  let updates=0,notice='',ui;
  const render=()=>ui.renderCellBuildingPicker(B.canBuild(state,ui.selected()),state.cells[ui.selected()]?.type||'');
  ui=new Function('$','document','state','B','updateBoard','renderEditor','showBoardNotice','supportLimit',source.slice(start,end)+"\nlet selected='D3'; initCellBuildingPicker(); return {renderCellBuildingPicker,cellBuildingOptions,chooseCellBuilding,select:key=>{selected=key;},selected:()=>selected};")($,doc,state,B,()=>{updates++;render()},render,msg=>{notice=msg},s=>s.name);
  const trigger=$('cell-type'),menu=$('cell-type-menu'),value=$('cell-type-value'),option=id=>ui.cellBuildingOptions.get(id);
  render();
  assert(ui.cellBuildingOptions.size===11,'all buildings plus empty');
  assert(value.children[0].className==='building-icon building-shaota'&&value.children[1]===data.towers.shaota.name,'current tower icon');
  for(const id of [...B.towerTypes,'wall',...Object.keys(B.supports)])assert(option(id).children[0].className==='building-icon building-'+id,'option icon '+id);
  trigger.fire('click');assert(!menu.hidden&&doc.activeElement===option('shaota'),'opens and focuses current');
  $('cell-type-picker').fire('keydown',{key:'End',preventDefault(){}});assert(doc.activeElement===option(Object.keys(B.supports).at(-1)),'keyboard end');
  option('paota').fire('click');
  assert(state.cells.D3.type==='paota'&&state.cells.D3.level===Math.min(18,data.towers.paota.lev_max)&&state.cells.D3.gem==='lv2'&&updates===1&&menu.hidden&&doc.activeElement===trigger,'tower switch preserves level and gem');
  trigger.fire('click');option('paota').fire('click');assert(updates===1,'same selection no update');
  trigger.fire('click');option('niulang').fire('click');assert(notice&&state.cells.D3.type==='paota'&&updates===1,'support limit enforced');
  trigger.fire('click');option('wall').fire('click');assert(state.cells.D3.type==='wall'&&!('gem'in state.cells.D3)&&updates===2,'wall removes gem');
  trigger.fire('click');option('').fire('click');assert(!state.cells.D3&&updates===3&&value.children[0]==='空地','clear to empty');
  trigger.fire('click');doc.events.pointerdown({target:new El('outside')});assert(menu.hidden,'outside closes');
  trigger.fire('click');$('cell-type-picker').fire('keydown',{key:'Escape',preventDefault(){}});assert(menu.hidden&&doc.activeElement===trigger,'escape closes');
  ui.select('D4');render();assert(value.children[0].className==='building-icon building-niulang','auxiliary icon sync');
  ui.select('A1');render();ui.chooseCellBuilding('shaota');assert(trigger.disabled&&!state.cells.A1&&updates===3,'blocked cell guard');
}

test('building picker: icons, switching, support limits, empty and blocked cells', () => {
  buildingPickerRegression(fs.readFileSync(path.join(__dirname, '../web/app.js'), 'utf8'), globalThis.BattleData);
});
