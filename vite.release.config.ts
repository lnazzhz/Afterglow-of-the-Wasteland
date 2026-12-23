import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * GitHub Pages 自定义域：仓库根目录放一个 CNAME 文件（内容只有你的域名，比如
 * game.example.com），构建时会原样打进 docs/。没有这个文件就不产生任何影响。
 * 这一步是必须的：emptyOutDir 每次构建都会清空 docs/，手工放进去的 CNAME 会丢。
 */
function copyCname(): Plugin {
  return {
    name: 'copy-cname',
    generateBundle() {
      const src = join(process.cwd(), 'CNAME')
      if (existsSync(src)) {
        this.emitFile({ type: 'asset', fileName: 'CNAME', source: readFileSync(src, 'utf-8') })
      }
    },
  }
}

// 发布配置：产物是单个 docs/index.html（CSS/JS/数据全部内联），无网络依赖。
export default defineConfig({
  plugins: [vue(), viteSingleFile(), copyCname()],
  build: {
    outDir: 'docs',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 100_000_000,
  },
})
