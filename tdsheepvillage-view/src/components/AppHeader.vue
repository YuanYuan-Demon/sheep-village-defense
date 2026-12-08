<template>
  <el-menu
    class="site-navigation"
    router
    :default-active="activeIndex"
    mode="horizontal"
    background-color="#ff9900"
    text-color="#fefefe"
    active-text-color="#ffd9a1"
    :ellipsis="false"
  >
    <el-menu-item v-for="(it, i) in menuItems" :key="it" :index="i.toString()" :route="{ name: it }">
      <template v-if="it === 'home'">
        <span class="home-label">{{ $t("page.home") }}</span>
        <span class="home-label-short">{{ $t("page.home_short") }}</span>
      </template>
      <template v-else>{{ $t(`page.${it}`) }}</template>
    </el-menu-item>

    <div class="header-actions">
      <el-button circle :icon="UploadFilled" aria-label="上传文件" @click="configUploadDialogRef?.show()" />
      <el-switch v-model="isDark" :active-action-icon="Sunny" :inactive-action-icon="Sunny" aria-label="深色模式" />
      <el-dropdown trigger="click" @command="changeLocale">
        <el-button circle text aria-label="语言">
          <el-icon :size="24"><i-mdi-Translate /></el-icon>
        </el-button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="zh-CN">中文</el-dropdown-item>
            <el-dropdown-item command="en-US">English</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </el-menu>

  <ConfigUploadDialog ref="configUploadDialogRef" />
</template>

<script setup lang="ts">
import { Sunny, UploadFilled } from "@element-plus/icons-vue";
import { useDark } from "@vueuse/core";

import i18n, { type Locale } from "@/i18n";
import { pages } from "@/router/pages";

import ConfigUploadDialog from "./ConfigUploadDialog.vue";

const route = useRoute();
const isDark = useDark();

const menuItems = pages;
const activeIndex = computed(() =>
  menuItems.findIndex((page) => route.matched.some((record) => record.name === page)).toString()
);

const configUploadDialogRef = ref<InstanceType<typeof ConfigUploadDialog>>();

const changeLocale = (locale: Locale) => {
  i18n.global.locale.value = locale;
};
</script>

<style scoped>
.home-label-short {
  display: none;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-inline-start: auto;
  padding-inline: 10px;
}

@media (max-width: 767px) {
  .home-label {
    display: none;
  }

  .home-label-short {
    display: inline;
  }

  .site-navigation {
    --el-menu-horizontal-height: 44px;
    flex-wrap: wrap;
    height: auto;
  }

  .site-navigation > .el-menu-item {
    --el-menu-text-color: #422506;
    --el-menu-active-color: #422506;
    flex: 1;
    height: 44px;
    padding-inline: 8px;
  }

  .site-navigation > .el-menu-item.is-active {
    font-weight: 600;
  }

  .header-actions {
    box-sizing: border-box;
    justify-content: flex-end;
    width: 100%;
    min-height: 44px;
  }

  .header-actions .el-button {
    width: 40px;
    height: 40px;
  }

  .header-actions .el-switch {
    height: 44px;
  }
}
</style>
