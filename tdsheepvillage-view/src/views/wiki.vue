<template>
  <div ref="rootRef">
    <el-container class="wiki">
      <select
        :value="activeDoc"
        class="compact-navigation"
        aria-label="百科章节"
        @change="selectDoc(($event.target as HTMLSelectElement).value)"
      >
        <optgroup label="玩家机制百科">
          <option v-for="doc in docs" :key="doc.key" :value="doc.key">{{ doc.label }}</option>
        </optgroup>
        <optgroup label="其他">
          <option value="legacy">旧版百科（2021 笔记）</option>
        </optgroup>
      </select>
      <el-aside class="wiki-aside" width="230px">
        <el-menu :default-active="activeDoc" class="wiki-menu" @select="selectDoc">
          <el-menu-item-group title="玩家机制百科">
            <el-menu-item v-for="doc in docs" :key="doc.key" :index="doc.key">{{ doc.label }}</el-menu-item>
          </el-menu-item-group>
          <el-menu-item-group title="其他">
            <el-menu-item index="legacy">旧版百科（2021 笔记）</el-menu-item>
          </el-menu-item-group>
        </el-menu>
      </el-aside>

      <el-main class="wiki-main">
        <el-card shadow="never">
          <div class="wiki-content" @click="handleContentClick">
            <component :is="currentComponent" />
          </div>
        </el-card>
      </el-main>
    </el-container>
  </div>
</template>

<script setup lang="ts">
import type { Component } from "vue";

import LegacyWiki from "@/assets/docs/wiki.md";

interface WikiDoc {
  key: string;
  label: string;
  file: string;
}

const docs: WikiDoc[] = [
  { key: "overview", label: "总览", file: "README.md" },
  { key: "basics", label: "基础规则与操作", file: "01-basics.md" },
  { key: "waves", label: "波次与狼群", file: "02-waves.md" },
  { key: "towers", label: "防御塔", file: "03-towers.md" },
  { key: "gems", label: "宝石与塔技能", file: "04-gems.md" },
  { key: "traps-walls", label: "陷阱、墙与地图机关", file: "05-traps-walls.md" },
  { key: "monster-skills", label: "狼的技能与状态", file: "06-monster-skills.md" },
  { key: "combat-math", label: "战斗计算", file: "07-combat-math.md" },
  { key: "terrain", label: "地图与地形", file: "08-terrain.md" },
  { key: "economy", label: "经济与成长", file: "09-economy.md" },
  { key: "modes", label: "模式与社交", file: "10-modes.md" },
  { key: "reference", label: "数值速查", file: "11-reference.md" },
];

const wikiModules = import.meta.glob<{ default: Component }>("@/assets/docs/wiki/*.md", { eager: true });

const components: Record<string, Component> = { legacy: LegacyWiki };
for (const doc of docs) {
  const mod = Object.entries(wikiModules).find(([path]) => path.endsWith(`/${doc.file}`))?.[1];
  if (mod) components[doc.key] = mod.default;
}

const fileToKey = new Map(docs.map((doc) => [doc.file, doc.key]));

const route = useRoute();
const router = useRouter();

const activeDoc = computed(() => {
  const key = route.params.doc as string | undefined;
  return key && (key in components || key === "legacy") ? key : "overview";
});

const currentComponent = computed(() => components[activeDoc.value] ?? components.overview);

const selectDoc = (key: string) => {
  if (key === activeDoc.value) return;
  router.push(key === "overview" ? { name: "wiki" } : { name: "wiki", params: { doc: key } });
};

/** Route Markdown links to sibling wiki pages instead of leaving the SPA. */
const handleContentClick = (event: MouseEvent) => {
  const anchor = (event.target as HTMLElement | null)?.closest("a");
  if (!anchor) return;

  const href = anchor.getAttribute("href");
  if (!href || /^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith("//")) return;

  const file = href.split("#")[0]?.split("/").pop();
  const key = file ? fileToKey.get(file) : undefined;
  if (!key) return;

  event.preventDefault();
  selectDoc(key);
};

const rootRef = ref<HTMLElement | null>(null);

watch(
  activeDoc,
  async () => {
    await nextTick();
    window.scrollTo({ top: 0 });

    const aside = rootRef.value?.querySelector<HTMLElement>(".wiki-aside");
    const item = rootRef.value?.querySelector<HTMLElement>(".wiki-menu .el-menu-item.is-active");
    if (!aside || !item) return;

    const asideBox = aside.getBoundingClientRect();
    const itemBox = item.getBoundingClientRect();
    if (itemBox.top < asideBox.top) aside.scrollTop -= asideBox.top - itemBox.top;
    else if (itemBox.bottom > asideBox.bottom) aside.scrollTop += itemBox.bottom - asideBox.bottom;
  },
  { immediate: true }
);
</script>

<style scoped>
.wiki {
  align-items: flex-start;
}

.wiki-aside {
  position: sticky;
  top: 0;
  max-height: calc(100vh - 80px);
  overflow-y: auto;
  flex-shrink: 0;
}

.wiki-menu {
  border-right: none;
}

.wiki-main {
  min-width: 0;
  padding: 0 0 0 20px;
}

.wiki-content {
  font-size: 15px;
  line-height: 1.75;
  color: var(--el-text-color-primary);
  overflow-wrap: break-word;
}

.wiki-content :deep(.markdown-body) {
  padding: 0;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  --bgColor-default: transparent;
  --bgColor-muted: var(--el-fill-color-lighter);
  --bgColor-neutral-muted: var(--el-fill-color-light);
  --bgColor-attention-muted: var(--el-color-warning-light-9);
  --fgColor-default: var(--el-text-color-primary);
  --fgColor-muted: var(--el-text-color-secondary);
  --fgColor-accent: var(--el-color-primary);
  --borderColor-default: var(--el-border-color);
  --borderColor-muted: var(--el-border-color-lighter);
  --borderColor-neutral-muted: var(--el-border-color-lighter);
  --borderColor-accent-emphasis: var(--el-color-primary);
}

.wiki-content :deep(h1) {
  margin: 0 0 20px;
  font-size: 26px;
  line-height: 1.3;
}

.wiki-content :deep(h2) {
  margin: 32px 0 12px;
  padding-bottom: 6px;
  font-size: 21px;
  line-height: 1.35;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.wiki-content :deep(h3) {
  margin: 22px 0 8px;
  font-size: 17px;
}

.wiki-content :deep(h4) {
  margin: 18px 0 6px;
  font-size: 15px;
}

.wiki-content :deep(p),
.wiki-content :deep(ul),
.wiki-content :deep(ol),
.wiki-content :deep(table),
.wiki-content :deep(pre),
.wiki-content :deep(blockquote) {
  margin: 12px 0;
}

.wiki-content :deep(ul),
.wiki-content :deep(ol) {
  padding-left: 1.6em;
}

.wiki-content :deep(li) {
  margin: 4px 0;
}

.wiki-content :deep(a) {
  color: var(--el-color-primary);
  text-decoration: none;
}

.wiki-content :deep(a:hover) {
  text-decoration: underline;
}

.wiki-content :deep(table) {
  display: block;
  width: 100%;
  border-collapse: collapse;
  overflow-x: auto;
}

.wiki-content :deep(th),
.wiki-content :deep(td) {
  padding: 6px 12px;
  border: 1px solid var(--el-border-color);
  text-align: left;
}

.wiki-content :deep(th) {
  background: var(--el-fill-color-light);
  font-weight: 600;
}

.wiki-content :deep(tr:nth-child(2n)) {
  background: var(--el-fill-color-lighter);
}

.wiki-content :deep(code) {
  padding: 2px 5px;
  border-radius: 4px;
  background: var(--el-fill-color-light);
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.9em;
}

.wiki-content :deep(pre) {
  padding: 12px 16px;
  overflow-x: auto;
  background: var(--el-fill-color-light);
  border-radius: 6px;
}

.wiki-content :deep(pre code) {
  padding: 0;
  background: transparent;
}

.wiki-content :deep(blockquote) {
  margin-left: 0;
  padding: 4px 16px;
  border-left: 4px solid var(--el-border-color);
  background: var(--el-fill-color-lighter);
  color: var(--el-text-color-regular);
}

.wiki-content :deep(hr) {
  margin: 24px 0;
  border: none;
  border-top: 1px solid var(--el-border-color-lighter);
}

.wiki-content :deep(img) {
  max-width: 100%;
}

.wiki-content :deep(.markdown-alert) {
  margin: 12px 0;
  padding: 8px 16px;
  border-left: 4px solid;
  border-radius: 4px;
  background: var(--el-fill-color-lighter);
}

.wiki-content :deep(.markdown-alert > :first-child) {
  margin-top: 0;
}

.wiki-content :deep(.markdown-alert > :last-child) {
  margin-bottom: 0;
}

.wiki-content :deep(.markdown-alert-title) {
  font-weight: 600;
}

.wiki-content :deep(.markdown-alert-note) {
  border-left-color: #2f81f7;
}

.wiki-content :deep(.markdown-alert-note .markdown-alert-title) {
  color: #2f81f7;
}

.wiki-content :deep(.markdown-alert-tip) {
  border-left-color: #3fb950;
}

.wiki-content :deep(.markdown-alert-tip .markdown-alert-title) {
  color: #3fb950;
}

.wiki-content :deep(.markdown-alert-important) {
  border-left-color: #a371f7;
}

.wiki-content :deep(.markdown-alert-important .markdown-alert-title) {
  color: #a371f7;
}

.wiki-content :deep(.markdown-alert-warning) {
  border-left-color: #d29922;
}

.wiki-content :deep(.markdown-alert-warning .markdown-alert-title) {
  color: #d29922;
}

.wiki-content :deep(.markdown-alert-caution) {
  border-left-color: #f85149;
}

.wiki-content :deep(.markdown-alert-caution .markdown-alert-title) {
  color: #f85149;
}

@media (max-width: 767px) {
  .wiki {
    flex-direction: column;
  }

  .wiki-aside {
    display: none;
  }

  .wiki-main {
    width: 100%;
    padding: 0;
  }

  .wiki-content :deep(h1) {
    font-size: 23px;
  }

  .wiki-content :deep(.katex-display) {
    overflow-x: auto;
  }
}
</style>
