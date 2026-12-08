<template>
  <div>
    <select v-model="activeName" class="compact-navigation" aria-label="小工具">
      <option v-for="sec in sections" :key="sec" :value="sec">{{ sectionLabel(sec) }}</option>
    </select>
    <el-tabs v-model="activeName" class="section-tabs" type="card">
      <el-tab-pane v-for="sec in sections" :key="sec" :label="sectionLabel(sec)" :name="sec" />
    </el-tabs>
    <div class="content md:mx-8">
      <router-view v-slot="{ Component }">
        <keep-alive>
          <component :is="Component" />
        </keep-alive>
      </router-view>
    </div>
  </div>
  <dialog-export />
  <dialog-import />
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n";

import { sections } from "@/router/pages";
import DialogExport from "@/views/components/DialogExport.vue";
import DialogImport from "@/views/components/DialogImport.vue";

const router = useRouter();
const route = useRoute();
const { t } = useI18n();

const sectionLabel = (section: string) => t(`section.${section.replaceAll("-", "_")}`);
const activeName = computed({
  get: () => (sections.includes(String(route.name)) ? String(route.name) : sections[0]),
  set: (name: string | number) => {
    if (name !== route.name) void router.push({ name: String(name) });
  },
});
</script>

<style scoped>
@media (max-width: 767px) {
  .section-tabs {
    display: none;
  }
}
</style>
