<template>
  <el-container direction="vertical">
    <el-header class="site-header">
      <app-header />
    </el-header>

    <el-main class="site-main">
      <router-view v-slot="{ Component }">
        <!-- <transition name="fade-transform" mode="out-in"> -->
        <keep-alive>
          <component :is="Component" />
        </keep-alive>
        <!-- </transition> -->
      </router-view>
      <!-- <keep-alive><router-view /></keep-alive> -->
    </el-main>
  </el-container>
</template>

<script setup lang="ts">
import { useDark } from "@vueuse/core";
import { THEME_KEY } from "vue-echarts";

const isDark = useDark();
const theme = computed(() => (isDark.value ? "dark" : "light"));

provide(THEME_KEY, theme);
</script>

<style scoped>
.site-header {
  height: auto;
}

.site-main {
  min-width: 0;
}

@media (max-width: 767px) {
  .site-header {
    padding: 0;
  }

  .site-main {
    padding: 12px;
  }
}
</style>
