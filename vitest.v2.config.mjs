import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = dirname(fileURLToPath(import.meta.url))
const CORE_SRC = join(ROOT, 'packages', 'xuanshu-core', 'src')

/**
 * 玄枢 v2 测试配置：只跑 packages/xuanshu-core、xuanshu-server、xuanshu-web 下的测试，
 * 与 v1 的 vitest.config.mjs（及 tests/test-inventory.json 基线）互不干扰。
 *
 * alias 确保在 junctioned worktree 内测试时，@xuanshu/core 指向当前工作树源码而非主仓空包。
 */
export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  resolve: {
    alias: {
      '@xuanshu/core/home': join(CORE_SRC, 'home.mjs'),
      '@xuanshu/core/db': join(CORE_SRC, 'db.mjs'),
      '@xuanshu/core/constants': join(CORE_SRC, 'constants.mjs'),
      '@xuanshu/core': join(CORE_SRC, 'index.mjs'),
    },
  },
  test: {
    include: [
      'packages/xuanshu-core/test/**/*.test.mjs',
      'packages/xuanshu-cli/test/**/*.test.mjs',
      'packages/xuanshu-server/test/**/*.test.mjs',
      'packages/xuanshu-desktop/test/**/*.test.mjs',
      'packages/xuanshu-web/test/**/*.test.{mjs,ts,tsx}',
    ],
    exclude: ['**/node_modules/**', '.upstream/**', '.scratch/**'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
})
