import assert from "node:assert/strict"
import fs from "node:fs/promises"
import path from "node:path"
import { describe, test } from "node:test"

import { ROOT, runNode } from "./helpers.ts"

const DOCS = path.join(ROOT, "scripts", "docs.ts")

/** 会被公开发布的文档：TODO 漏在里面等于把未完成状态留给读者 */
const PUBLIC_DOCS = [
  "README.md", "SECURITY.md", "CODE_OF_CONDUCT.md", "CONTRIBUTING.md", "ARCHITECTURE.md",
]

describe("文档生成器", () => {
  // 参数表由 scripts/docs.ts 从插件 inputs 生成。
  // 这条用例等价于 npm run docs:check —— 改了 inputs 却忘了跑 npm run docs 时会失败。
  test("插件文档的参数表与 inputs 保持同步", () => {
    const { code, stdout, stderr } = runNode(DOCS, { args: ["--check"] })
    assert.equal(code, 0, `${stdout}\n${stderr}`)
    assert.match(stdout, /全部文档均为最新/)
  })
})

describe("action.yml 能被 GitHub Actions 加载", () => {
  // inputs 段（default 与 description 都会被模板化）里写 ${{ github.token }} 会让 Actions 在加载
  // action.yml 时直接报「Unrecognized named-value: 'github'」，整个 Action 无法使用
  // （实测两次：先是 default，再是 description）。表达式只能写在 runs.steps 的 env / run 里。
  test("inputs 段不含表达式", async () => {
    const content = await fs.readFile(path.join(ROOT, "action.yml"), "utf8")
    const inputs = content.slice(0, content.indexOf("\nruns:"))
    const bad = inputs.split("\n").filter(line => line.includes("${{"))
    assert.deepEqual(bad, [], `action.yml 的 inputs 段出现了表达式: ${bad.join(" | ")}`)
  })

  test("提交令牌由 step env 兜底注入", async () => {
    const content = await fs.readFile(path.join(ROOT, "action.yml"), "utf8")
    assert.match(content, /PROFILE_METRICS_COMMITTER_TOKEN: \$\{\{ inputs\.committer_token \|\| github\.token \}\}/)

    const run = await fs.readFile(path.join(ROOT, "action", "run.sh"), "utf8")
    assert.match(run, /PROFILE_METRICS_COMMITTER_TOKEN/)
  })

  // composite action 的 step 不会自动注入 INPUT_*：漏声明一项，那项输入就静默变成空值
  // （实测表现为「未检测到 GITHUB_TOKEN」+ 退回单卡片默认插件）。
  test("每个输入项都声明了 INPUT_* 环境变量", async () => {
    const content = await fs.readFile(path.join(ROOT, "action.yml"), "utf8")
    const inputs = content.slice(content.indexOf("\ninputs:"), content.indexOf("\nruns:"))
    const runs = content.slice(content.indexOf("\nruns:"))
    const declared = [...inputs.matchAll(/^ {2}([a-z0-9_]+):$/gm)].map(match => match[1])

    assert.ok(declared.includes("token") && declared.includes("config"), `解析到的输入项异常: ${declared.join(", ")}`)
    const missing = declared.filter(name =>
      !new RegExp(`^ {8}INPUT_${name.toUpperCase()}: \\$\\{\\{ inputs\\.${name} \\}\\}$`, "m").test(runs))
    assert.deepEqual(missing, [], `这些输入项没有声明 INPUT_* 环境变量: ${missing.join(", ")}`)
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

describe("仓库更名后的对外标识保持一致", () => {
  // 更名前的余留最难靠肉眼发现：文档里还写着旧镜像名，页面标题却已经换了。
  // 这里把「对外自称」固化下来 —— 旧名 cnb-metrics 不允许再出现在对外文档与入口里。
  const RENAME_FILES = [...PUBLIC_DOCS, "src/plugins/README.md", "src/templates/README.md", "src/index.ts"]

  test("包名、bin 与默认输出文件名都用新名", async () => {
    const pkg = JSON.parse(await fs.readFile(path.join(ROOT, "package.json"), "utf8"))
    assert.equal(pkg.name, "profile-metrics")
    assert.deepEqual(Object.keys(pkg.bin), ["profile-metrics"])
    assert.equal(pkg.description, "Profile card generator for GitHub and CNB, as a SVG image, without Puppeteer.")
  })

  test("对外文档与入口不再出现旧名 cnb-metrics", async () => {
    for (const file of RENAME_FILES) {
      const content = await fs.readFile(path.join(ROOT, file), "utf8")
      assert.ok(!content.includes("cnb-metrics"), `${file} 残留旧名 cnb-metrics`)
    }
  })
})
