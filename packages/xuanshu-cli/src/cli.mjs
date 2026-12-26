#!/usr/bin/env node
/**
 * 玄枢 `xuanshu` 无头 CLI 可执行入口。
 *
 * 硬约束：每次调用 `stdout` 仅输出单个合法 JSON 对象；任何日志/警告一律导向 `stderr`。
 */
import { runCli } from './index.mjs'

console.log = (...args) => console.error(...args)
console.info = (...args) => console.error(...args)
console.debug = (...args) => console.error(...args)

const result = await runCli(process.argv.slice(2))
process.stdout.write(`${JSON.stringify(result.envelope)}\n`)
process.exitCode = result.exitCode
