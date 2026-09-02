import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { describe, test } from "node:test"

import { ROOT, runNode } from "./helpers.js"

const DOCS = path.join(ROOT, "scripts", "docs.mjs")

/** 会被公开发布的文档：TODO 漏在里面等于把未完成状态留给读者 */
const PUBLIC_DOCS = [
  "README.md", "SECURITY.md", "CODE_OF_CONDUCT.md", "CONTRIBUTING.md", "ARCHITECTURE.md",
]

describe("文档生成器", () => {
  // 参数表由 scripts/docs.mjs 从插件 inputs 生成。
  // 这条用例等价于 npm run docs:check —— 改了 inputs 却忘了跑 npm run docs 时会失败。
  test("插件文档的参数表与 inputs 保持同步", () => {
    const { code, stdout, stderr } = runNode(DOCS, { args: ["--check"] })
    assert.equal(code, 0, `${stdout}\n${stderr}`)
    assert.match(stdout, /全部文档均为最新/)
  })
})

describe("对外文档没有遗留的占位符", () => {
  // 仓库初始的 SECURITY.md 与 CODE_OF_CONDUCT.md 都留着 TODO 联系方式，
  // 发布前若忘了替换，等于告诉读者「这里还没写完」；
  // 更糟的是漏洞报告者会找不到私有渠道，只能开公开 Issue。
  for (const file of PUBLIC_DOCS) {
    test(`${file} 不含未完成的标记`, async () => {
      const content = await fs.readFile(path.join(ROOT, file), "utf8")
      const marks = content.match(/\b(?:TODO|FIXME|XXX|维护者需补充)\b/g)
      assert.equal(marks, null, `${file} 残留占位符: ${[...new Set(marks ?? [])].join(", ")}`)
    })
  }

  test("安全与行为准则文档都提供了可用的联系方式", async () => {
    for (const file of ["SECURITY.md", "CODE_OF_CONDUCT.md"]) {
      const content = await fs.readFile(path.join(ROOT, file), "utf8")
      assert.match(content, /[\w.+-]+@[\w-]+\.[\w.]+/, `${file} 缺少联系邮箱`)
      assert.ok(!content.includes("<!--"), `${file} 残留 HTML 注释占位符`)
    }
  })
})
