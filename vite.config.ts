import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'

// 说明：assets/data 下的 JSON 会内联进产物（assembleTables 直接吃静态导入）。
// 发布用 vite.release.config.ts，产物是单个 docs/index.html：电脑双击可玩，手机浏览器打开可玩。
export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': new URL('./src', import.meta.url).pathname,
    },
  },
  server: {
    port: 5199,
  },
})
