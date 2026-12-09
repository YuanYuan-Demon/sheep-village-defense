'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
require('./data.js');

function regression(source, gemNames, gemColors) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const begin = source.indexOf('  function createGemIcon(id) {');
  const end = source.indexOf('  function renderScenario() {', begin);
  check(begin >= 0 && end > begin, 'gem budget implementation not found');
  class Element {
    constructor(tag) { this.tagName=tag; this.children=[]; this.dataset={}; this.attributes={}; this.events={}; this.hidden=false; this.disabled=false; this.textContent=''; }
    append(...children) { this.children.push(...children); }
    setAttribute(name,value) { this.attributes[name]=String(value); }
    addEventListener(name,fn) { this.events[name]=fn; }
    querySelectorAll(tag) { return this.children.filter(child=>child.tagName===tag); }
    contains(el) { return this === el || this.children.some(child=>child instanceof Element && child.contains(el)); }
    focus() { document.activeElement=this; }
    click() { if (!this.disabled) this.events.click?.(); }
  }
  const nodes=new Map();
  const $=id=>{if(!nodes.has(id)) nodes.set(id,new Element('div')); return nodes.get(id);};
  const document={createElement:tag=>new Element(tag),activeElement:null};
  $('gem-picker').hidden=true;
  const state={limits:{gems:{hong2:2,lan2:99}}};
  let invalidations=0, saves=0;
  const ui=new Function('$','document','state','gemNames','gemColors','gemColor','invalidate','save',source.slice(begin,end)+'\ninitGemBudget(); return { renderGemBudget, gemBudgetRows, gemCatalogButtons, changeGemBudget };')($,document,state,gemNames,gemColors,id=>id.slice(0,-1),()=>invalidations++,()=>saves++);
  const row=id=>ui.gemBudgetRows.get(id);
  const add=id=>ui.gemCatalogButtons.get(id);
  check(ui.gemBudgetRows.size===30 && ui.gemCatalogButtons.size===30,'all 30 gem types');
  check([...ui.gemBudgetRows.values()].filter(r=>!r.element.hidden).length===2,'only nonzero budgets visible');
  check(row('hong2').quantity.textContent===2 && row('lan2').quantity.textContent===99,'existing quantities restored');
  check($('gem-budget-total').textContent==='共 101 颗','total count restored');
  check(row('lan2').plus.disabled && add('lan2').disabled,'99 cap enforced in both controls');
  ui.changeGemBudget('lan2',1);
  check(state.limits.gems.lan2===99 && invalidations===0 && saves===0,'overflow is no-op');
  $('gem-add-toggle').click();
  check(!$('gem-picker').hidden && $('gem-add-toggle').attributes['aria-expanded']==='true','picker expands');
  $('gem-color-filters').children.find(e=>e.dataset.color==='lv').click();
  check([...ui.gemCatalogButtons].filter(([,e])=>!e.hidden).every(([id])=>id.startsWith('lv')) && [...ui.gemCatalogButtons.values()].filter(e=>!e.hidden).length===5,'color filter shows five tiers');
  check(add('lv2').children[0].className.includes('gem-tier-2'),'tier and color icon');
  check(add('lv2').type==='button' && row('lv2').plus.type==='button','controls do not submit form');
  add('lv2').click();
  check(state.limits.gems.lv2===1 && !row('lv2').element.hidden,'add reveals budget row');
  row('lv2').plus.click();
  check(state.limits.gems.lv2===2,'plus updates quantity');
  row('lv2').minus.click();
  row('lv2').minus.focus();
  row('lv2').minus.click();
  check(state.limits.gems.lv2===0 && row('lv2').element.hidden && document.activeElement===$('gem-add-toggle'),'zero hides row and restores focus');
  ui.changeGemBudget('lv2',-1);
  check(invalidations===4 && saves===4,'only actual changes invalidate and save');
  state.limits.gems={zi5:3};
  ui.renderGemBudget();
  check(!row('zi5').element.hidden && row('zi5').quantity.textContent===3 && row('hong2').element.hidden,'import refreshes rows');
  state.limits.gems={};
  ui.renderGemBudget();
  check(!$('gem-budget-empty').hidden && $('gem-budget-total').textContent==='共 0 颗','empty state restored');
  $('gem-add-toggle').click();
  check($('gem-picker').hidden && $('gem-add-toggle').attributes['aria-expanded']==='false','picker collapses');
}

test('compact gem budget: add, remove, cap, filter, restore and empty state', () => {
  const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
  regression(app, globalThis.BattleData.gems, globalThis.BattleData.gemColors);
});

test('offline calculator embeds the updated budget UI', () => {
  const read = name => fs.readFileSync(path.join(__dirname, name), 'utf8');
  const offline = read('对战计算器-离线版.html');
  if (!offline.includes(read('app.js').trim()) || !offline.includes(read('style.css').trim()) || !offline.includes('id="gem-add-toggle"')) throw new Error('Offline budget UI is out of sync');
});


test('all 30 gem icons use embedded original Flash vector artwork', () => {
  const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
  for (const id of Object.keys(globalThis.BattleData.gems)) {
    const selector = '.gem-icon.gem-' + id.slice(0, -1) + '.gem-tier-' + id.at(-1) + ' { background-image: url("data:image/svg+xml,';
    const start = css.indexOf(selector);
    if (start < 0) throw new Error('Missing gem icon: ' + id);
    const svg = decodeURIComponent(css.slice(start + selector.length, css.indexOf('");', start)));
    if (!svg.startsWith('<svg ') || !svg.includes('<path ') || !svg.endsWith('</svg>')) throw new Error('Invalid SVG: ' + id);
  }
  if (css.includes('clip-path: polygon(')) throw new Error('Placeholder gem artwork remains');
});
