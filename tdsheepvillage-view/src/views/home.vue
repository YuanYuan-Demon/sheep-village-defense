<template>
  <div class="home-hero">
    <el-carousel
      :interval="4000"
      :type="isCompact ? '' : 'card'"
      :height="isCompact ? 'clamp(220px, 64vw, 360px)' : '600px'"
      :arrow="isCompact ? 'always' : 'hover'"
    >
      <el-carousel-item v-for="img in images" :key="img">
        <el-image class="hero-image" fit="cover" :src="img" />
      </el-carousel-item>
    </el-carousel>
    <div class="hero-content">
      <h1>欢迎来到保卫羊村小工具！</h1>
      <div class="hero-links">
        <router-link :to="{ name: 'notice' }" class="hero-link">🚀公告</router-link>
        <router-link :to="{ name: 'section' }" class="hero-link">🧰小工具</router-link>
        <router-link :to="{ name: 'wiki' }" class="hero-link">🌟百科</router-link>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useMediaQuery } from "@vueuse/core";
import { range } from "lodash-es";

const isCompact = useMediaQuery("(max-width: 767px)");
const images = range(1, 9).map((i) => import.meta.env.VITE_BASE_URL + `img/carousel/${i}.png`);
</script>

<style scoped>
.home-hero {
  position: relative;
  padding: 16px;
}

.hero-image {
  width: min(100%, 628px);
  height: 540px;
}

.hero-content {
  position: absolute;
  z-index: 10;
  inset: 128px 0 auto;
  padding: 32px;
  background: rgb(0 0 0 / 50%);
  text-align: center;
  color: #fed7aa;
}

.hero-content h1 {
  margin: 0 0 32px;
  font-size: 36px;
  font-weight: 400;
}

.hero-links {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 32px;
}

.hero-link {
  display: inline-grid;
  place-items: center;
  min-width: 120px;
  min-height: 40px;
  border-radius: var(--el-border-radius-base);
  background: var(--el-color-primary);
  color: var(--el-color-white);
  font: 500 14px sans-serif;
  text-decoration: none;
}

.hero-link:hover {
  background: var(--el-color-primary-light-3);
}

@media (max-width: 767px) {
  .home-hero {
    padding: 0;
  }

  .hero-image {
    width: 100%;
    height: 100%;
  }

  .hero-content {
    position: static;
    padding: 16px 12px;
    border-radius: var(--el-border-radius-base);
    background: var(--el-fill-color-light);
    color: var(--el-text-color-primary);
  }

  .hero-content h1 {
    margin-bottom: 16px;
    font-size: clamp(20px, 5vw, 28px);
  }

  .hero-links {
    flex-flow: row wrap;
    justify-content: center;
    gap: 8px;
  }

  .hero-link {
    flex: 1 0 auto;
    min-width: 76px;
    min-height: 44px;
    padding-inline: 8px;
    color: #422506;
  }
}
</style>
