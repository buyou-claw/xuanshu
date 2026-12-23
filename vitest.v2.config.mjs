import { defineConfig } from 'vitest/config'

/**
 * 玄枢 v2 测试配置：只跑 packages/xuanshu-core、xuanshu-server、xuanshu-web 下的测试，
 * 与 v1 的 vitest.config.mjs（及 tests/test-inventory.json 基线）互不干扰。
 */
export default defineConfig({
  esbuild: {
    jsx: 'automatic',
  },
  test: {
    include: [
      'packages/xuanshu-core/test/**/*.test.mjs',
      'packages/xuanshu-server/test/**/*.test.mjs',
      'packages/xuanshu-web/test/**/*.test.{mjs,ts,tsx}',
    ],
    exclude: ['**/node_modules/**', '.upstream/**', '.scratch/**'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
})
