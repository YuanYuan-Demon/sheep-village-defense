import type { Plan } from './plan-state.ts';

type MapCatalog = Readonly<Record<string, { name: string }>>;
type TerrainCatalog = Readonly<Record<string, unknown>>;
type MapGroup = { label: string; ids: string[]; toggle: HTMLButtonElement; list: HTMLDivElement };
type MapPickerOptions = {
  document: Document; maps: MapCatalog; terrainData: TerrainCatalog;
  getPlan: () => Plan; chooseMap: (id: string) => void;
};
export function createMapPicker({ document, maps, terrainData, getPlan, chooseMap }: MapPickerOptions) {
  const $ = (id: string): HTMLElement => {
    const element = document.getElementById(id);
    if (!element) throw Error('Missing map picker element: ' + id);
    return element;
  };
  const frontlineGroups: [string, string[]][] = [
    ['第一大图', ['m1', 'm2', 'm2A', 'm2B', 'm3', 'm4B', 'm4A', 'm5', 'm6', 'm0A', 'm0B']],
    ['第二大图', ['m7', 'm8A', 'm8B', 'm8C', 'm9A', 'm9B', 'm9C', 'm10', 'm11', 'm0C', 'm0E', 'm0D', 'm0F', 'm0Y']],
    ['第三大图', ['m12A', 'm12B', 'm13A', 'm13B', 'm14A', 'm15', 'm14B', 'm16', 'm0G', 'm0H', 'm0I', 'm0J']],
    ['第四大图', ['m888', 'm17', 'm18', 'm4Bw4', 'm6w4', 'm9Cw4', 'm11w4', 'm2Bw4']],
  ];

  const mapGroupControls: MapGroup[] = [];
  const mapOptionButtons = new Map<string, HTMLButtonElement>();

  function mapLabel(id: string): string {
    return maps[id].name + (terrainData[id] ? '' : ' · 需地形');
  }

  function setMapGroupOpen(group: MapGroup, open: boolean) {
    group.list.hidden = !open;
    group.toggle.setAttribute('aria-expanded', String(open));
  }

  function syncMapPicker() {
    const id = getPlan().scenario.map;
    $('map-value').textContent = mapLabel(id);
    for (const [key, button] of mapOptionButtons) {
      button.setAttribute('aria-pressed', String(key === id));
    }
  }

  function setMapPickerOpen(open: boolean, restoreFocus = false) {
    $('map-menu').hidden = !open;
    $('map').setAttribute('aria-expanded', String(open));
    if (open) {
      for (const group of mapGroupControls) {
        setMapGroupOpen(group, group.ids.includes(getPlan().scenario.map));
      }
      mapOptionButtons.get(getPlan().scenario.map)?.focus();
    } else if (restoreFocus) {
      $('map').focus();
    }
  }


  function initMapPicker() {
    const remaining = new Set(Object.keys(maps));
    const sections: HTMLDivElement[] = [];
    mapGroupControls.length = 0;
    mapOptionButtons.clear();
    function appendGroup(label: string, ids: readonly string[]) {
      const available = ids.filter(id => remaining.delete(id));
      if (!available.length) return;
      const section = document.createElement('div');
      section.className = 'map-group';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'map-group-toggle';
      toggle.textContent = label + '（' + available.length + '）';
      const list = document.createElement('div');
      list.className = 'map-group-list';
      list.id = 'map-group-' + sections.length;
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', label);
      toggle.setAttribute('aria-controls', list.id);
      const group = { label, ids: available, toggle, list };
      toggle.addEventListener('click', () => setMapGroupOpen(group, list.hidden));
      for (const id of available) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cell-gem-option map-option';
        button.dataset.map = id;
        button.textContent = mapLabel(id);
        button.addEventListener('click', () => chooseMap(id));
        list.append(button);
        mapOptionButtons.set(id, button);
      }
      setMapGroupOpen(group, available.includes(getPlan().scenario.map));
      section.append(toggle, list);
      sections.push(section);
      mapGroupControls.push(group);
    }
    for (const [label, ids] of frontlineGroups) appendGroup(label, ids);
    appendGroup('其他关卡', [...remaining]);
    $('map-menu').replaceChildren(...sections);
    syncMapPicker();
    $('map').addEventListener('click', () => setMapPickerOpen($('map-menu').hidden));
    $('map-picker').addEventListener('keydown', event => {
      if (event.key === 'Escape' && !$('map-menu').hidden) {
        event.preventDefault();
        setMapPickerOpen(false, true);
      }
    });
    function closeOutside(event: Event) {
      if (!$('map-menu').hidden && !$('map-picker').contains(event.target as Node | null)) setMapPickerOpen(false);
    }
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    setMapPickerOpen(false);
  }

  return { initMapPicker, syncMapPicker, setMapPickerOpen, mapGroupControls };
}
