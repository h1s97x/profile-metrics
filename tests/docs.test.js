import assert from "node:assert/strict"
import path from "node:path"
import { describe, test } from "node:test"

import { ROOT, runNode } from "./helpers.js"

const DOCS = path.join(ROOT, "scripts", "docs.mjs")

describe("文档生成器", () => {
  // 参数表由 scripts/docs.mjs 从插件 inputs 生成。
  // 这条用例等价于 npm run docs:check —— 改了 inputs 却忘了跑 npm run docs 时会失败。
  test("插件文档的参数表与 inputs 保持同步", () => {
    const { code, stdout, stderr } = runNode(DOCS, { args: ["--check"] })
    assert.equal(code, 0, `${stdout}\n${stderr}`)
    assert.match(stdout, /全部文档均为最新/)
  })
})
