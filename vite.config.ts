import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 说明：assets/data 下的 JSON 不经过 Vite 打包，运行时由 data/loader 读取。
// 门 3 多端交付时同样是纯静态产物，不需要后端。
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
