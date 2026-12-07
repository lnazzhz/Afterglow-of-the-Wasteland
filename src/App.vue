<script setup lang="ts">
// 门 1a 占位页。正式 UI 采用 C 分页结构（见 design/gdd/02-技术架构.md 第 8 节），
// 五个路由：overview / character / base / explore / radio。
// W1 阶段只验证工程跑得起来，五页在 W7 接入。
const week = 'W1'
const routePlan = ['总览', '角色', '基地', '探索', '电台']
</script>

<template>
  <main style="font-family: monospace; padding: 24px; line-height: 1.7">
    <h1>废土 · 门 1a</h1>
    <p>当前进度：{{ week }} — 骨架与模拟器</p>
    <p>计划路由（W7 接入）：</p>
    <ul>
      <li v-for="r in routePlan" :key="r">{{ r }}</li>
    </ul>
    <p style="opacity: .7">
      数值与规则全部在 <code>assets/data/*.json</code>；模拟器在 <code>sim/</code>，
      用 <code>node sim/runner.ts</code> 运行。
    </p>
  </main>
</template>
