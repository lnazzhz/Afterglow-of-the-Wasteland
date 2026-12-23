import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'

// 发布配置：产物是单个 docs/index.html（CSS/JS/数据全部内联），无网络依赖。
export default defineConfig({
  plugins: [vue(), viteSingleFile()],
  build: {
    outDir: 'docs',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 100_000_000,
  },
})
