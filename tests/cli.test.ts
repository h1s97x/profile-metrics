import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, describe, test } from "node:test"

import { cleanEnv, parseSetOutput, runCli } from "./helpers.ts"

/** 每次跑在独立临时目录，产物不落进仓库 */
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "profile-metrics-cli-"))
  after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const svgHeight = (svg: string): number => Number(/<svg[^>]*\bheight="(\d+)"/.exec(svg)?.[1])

describe("CLI：成功路径", () => {
  test("mock 模式渲染全部插件，输出变量与产物一致", () => {
    const output = path.join(tempDir(), "profile-metrics.svg")
    const { code, stdout } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_PLUGINS: "base,calendar,stacks",
        PLUGIN_OUTPUT: output,
      }),
    })

    assert.equal(code, 0)
    const svg = fs.readFileSync(output, "utf8")
    assert.ok(svg.startsWith("<svg"))
    assert.ok(svg.trimEnd().endsWith("</svg>"))
    for (const name of ["base", "calendar", "stacks"]) {
      assert.ok(svg.includes(`class="plugin-${name}"`), `缺少 ${name} 区块`)
    }
    // 插件失败才出现告警块；CI 的冒烟测试也依赖这一点
    // 只匹配标签：style.css 里也有 .plugin-warnings 选择器
    assert.ok(!svg.includes('<g class="plugin-warnings"'))

    const outputs = parseSetOutput(stdout)
    // 单卡片模式：svg_path 与每张卡的 svg_path_<卡片名> 指向同一份产物
    assert.deepEqual(outputs, {
      svg_path: output,
      svg_paths: output,
      svg_width: "390",
      svg_height: String(svgHeight(svg)),
      svg_path_profile_metrics: output,
    })
    assert.ok(Number(outputs.svg_height) > 0)
  })

  test("theme 与 width 生效，未启用的插件不出现", () => {
    const output = path.join(tempDir(), "dark.svg")
    const { code } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_PLUGINS: "base",
        PLUGIN_THEME: "dark",
        PLUGIN_WIDTH: "600",
        PLUGIN_OUTPUT: output,
      }),
    })

    assert.equal(code, 0)
    const svg = fs.readFileSync(output, "utf8")
    assert.match(svg, /fill="#0d1117"/)
    assert.match(svg, /width="600"/)
    assert.ok(!svg.includes('class="plugin-calendar"'))
  })

  test("输出目录不存在时自动创建", () => {
    const output = path.join(tempDir(), "nested", "deep", "profile-metrics.svg")
    const { code } = runCli({
      env: cleanEnv({ PLUGIN_USERNAME: "someone", PLUGIN_MOCK: "true", PLUGIN_OUTPUT: output }),
    })
    assert.equal(code, 0)
    assert.ok(fs.existsSync(output))
  })
})

describe("CLI：配置错误", () => {
  test("未知插件时立即失败并列出可用项", () => {
    const { code, stderr } = runCli({
      env: cleanEnv({ PLUGIN_USERNAME: "someone", PLUGIN_MOCK: "true", PLUGIN_PLUGINS: "base,nope" }),
    })
    assert.equal(code, 1)
    assert.match(stderr, /未知插件: nope/)
    // 不写死完整列表，避免每次新增插件都要改断言
    assert.match(stderr, /可用插件: [\w, ]*stacks/)
  })

  test("未知模板时立即失败并列出可用项", () => {
    const { code, stderr } = runCli({
      env: cleanEnv({ PLUGIN_USERNAME: "someone", PLUGIN_MOCK: "true", PLUGIN_TEMPLATE: "nope" }),
    })
    assert.equal(code, 1)
    assert.match(stderr, /未知模板 "nope"/)
  })

  test("缺少 username 时立即失败，避免拿到空数据还生成卡片", () => {
    const { code, stderr } = runCli({ env: cleanEnv({ PLUGIN_MOCK: "true" }) })
    assert.equal(code, 1)
    assert.match(stderr, /缺少参数 username/)
  })
})

describe("CLI：插件失败隔离", () => {
  test("单个插件失败时其余插件照常渲染，退出码仍为 0", () => {
    const output = path.join(tempDir(), "partial.svg")
    const { code, stderr } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_PLUGINS: "base,calendar",
        PLUGIN_CALENDAR_METRIC: "bogus",
        PLUGIN_OUTPUT: output,
      }),
    })

    assert.equal(code, 0)
    const svg = fs.readFileSync(output, "utf8")
    assert.ok(svg.includes('<g class="plugin-warnings"'))
    assert.ok(svg.includes('class="plugin-base"'))
    assert.ok(!svg.includes('class="plugin-calendar"'))
    // 失败原因与可用参数都要打印到日志，方便对着改
    assert.match(stderr, /calendar\.metric 取值无效/)
    assert.match(stderr, /PLUGIN_CALENDAR_METRIC \(string, 默认: "commits"\)/)
  })

  test("全部插件都失败时不再产出半成品", () => {
    const { code, stderr } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_PLUGINS: "calendar",
        PLUGIN_CALENDAR_METRIC: "bogus",
        PLUGIN_OUTPUT: path.join(tempDir(), "none.svg"),
      }),
    })
    assert.equal(code, 1)
    assert.match(stderr, /没有可渲染的卡片/)
  })
})

describe("CLI：多卡片模式", () => {
  // 拼图的产出：每张卡一个 SVG，外加行间占位图与可直接粘进 README 的片段
  test("一次运行产出多张卡片，等高对齐且每张卡都带斜体页脚", () => {
    const dir = tempDir()
    const names = ["general", "repos", "people"]
    const { code } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_CARDS: names.join(","),
        PLUGIN_CARD_GENERAL_PLUGINS: "base,calendar",
        PLUGIN_CARD_REPOS_PLUGINS: "repositories,stacks",
        PLUGIN_CARD_PEOPLE_PLUGINS: "people",
        PLUGIN_OUTPUT_DIR: dir,
      }),
    })

    assert.equal(code, 0)
    const svgs = names.map(name => fs.readFileSync(path.join(dir, `${name}.svg`), "utf8"))
    for (const svg of svgs) assert.ok(svg.startsWith("<svg"))

    // 等高：并排时高度不齐会让拼图参差
    const heights = svgs.map(svgHeight)
    assert.equal(new Set(heights).size, 1, `高度不一致: ${heights.join(", ")}`)

    // 时间戳只印一次，否则拼图里会重复 N 遍
    for (const svg of svgs) {
      assert.ok(svg.includes("Last updated"), "每张卡都应带页脚时间戳")
      assert.ok(svg.includes("cm-italic"), "页脚统一用斜体")
    }

    const embed = fs.readFileSync(path.join(dir, "embed.md"), "utf8")
    assert.match(embed, /align="left"/)
    assert.match(embed, /align="right"/)
    assert.match(embed, /placeholder\.svg/)
    assert.ok(fs.existsSync(path.join(dir, "placeholder.svg")))
  })

  test("卡片级参数覆盖全局参数，且失败只影响该卡片", () => {
    const dir = tempDir()
    const { code, stdout, stderr } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_CARDS: "general,repos",
        PLUGIN_CARD_GENERAL_PLUGINS: "calendar",
        PLUGIN_CARD_REPOS_PLUGINS: "calendar",
        // 全局合法，只有 general 卡被覆盖成非法值
        PLUGIN_CALENDAR_METRIC: "commits",
        PLUGIN_CARD_GENERAL_CALENDAR_METRIC: "bogus",
        PLUGIN_OUTPUT_DIR: dir,
        PLUGIN_ALIGN_HEIGHT: "off",
      }),
    })

    assert.equal(code, 0)
    // 覆盖确实生效：全局值是合法的 commits，只有读到卡片级覆盖才会失败。
    // 失败的插件不会登记取数任务，因此只剩 repos 那一份
    assert.match(stderr, /calendar\.metric 取值无效/)
    assert.match(stdout, /2 张卡片 · 1 次取数/)
    assert.ok(!fs.existsSync(path.join(dir, "general.svg")), "全部插件失败的卡片不应产出半成品")
    const repos = fs.readFileSync(path.join(dir, "repos.svg"), "utf8")
    assert.ok(!repos.includes('<g class="plugin-warnings"'))
  })

  test("同一插件被多张卡片共用时只取一次数", () => {
    const dir = tempDir()
    const { code, stdout } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_CARDS: "a,b",
        PLUGIN_CARD_A_PLUGINS: "calendar,base",
        PLUGIN_CARD_B_PLUGINS: "calendar",
        PLUGIN_OUTPUT_DIR: dir,
      }),
    })
    assert.equal(code, 0)
    assert.match(stdout, /2 张卡片 · 2 次取数/)
  })
})

describe("CLI：深浅双版与主题", () => {
  test("themes=light,dark 时每张卡出两版，embed 用 <picture> 自动切深色", () => {
    const dir = tempDir().replace(/\\/g, "/")
    const { code, stdout } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_CARDS: "general,contrib",
        PLUGIN_CARD_GENERAL_PLUGINS: "base,calendar",
        PLUGIN_CARD_CONTRIB_PLUGINS: "streaks",
        PLUGIN_THEMES: "light,dark",
        PLUGIN_OUTPUT_DIR: dir,
        PLUGIN_RAW_BASE: "https://cnb.cool/h1s97x/h1s97x/-/git/raw/main/assets",
      }),
    })

    assert.equal(code, 0)
    for (const file of ["general-light.svg", "general-dark.svg", "contrib-light.svg", "contrib-dark.svg"]) {
      assert.ok(fs.existsSync(path.join(dir, file)), `缺少 ${file}`)
    }
    const light = fs.readFileSync(path.join(dir, "general-light.svg"), "utf8")
    const dark = fs.readFileSync(path.join(dir, "general-dark.svg"), "utf8")
    assert.match(light, /class="profile-metrics theme-light preset-github"/)
    assert.match(dark, /class="profile-metrics theme-dark preset-github"/)
    assert.ok(light.includes('fill="#ffffff"'))
    assert.ok(dark.includes('fill="#0d1117"'))
    // 同一张卡的深浅两版高度一致，<picture> 切换时不会跳动
    assert.equal(svgHeight(light), svgHeight(dark))

    const embed = fs.readFileSync(path.join(dir, "embed.md"), "utf8")
    assert.match(embed, /<picture>/)
    assert.match(
      embed,
      /<source media="\(prefers-color-scheme: dark\)" srcset="https:\/\/cnb\.cool\/h1s97x\/h1s97x\/-\/git\/raw\/main\/assets\/general-dark\.svg">/,
    )
    assert.match(embed, /<img align="left" width="390" src="[^"]*general-light\.svg">/)

    const outputs = parseSetOutput(stdout)
    assert.equal(outputs.svg_path_general_light, `${dir}/general-light.svg`)
    assert.equal(outputs.svg_path_general_dark, `${dir}/general-dark.svg`)
    assert.equal(outputs.svg_path_contrib_light, `${dir}/contrib-light.svg`)
    assert.equal(outputs.svg_path_contrib_dark, `${dir}/contrib-dark.svg`)
    assert.ok(!("svg_path_general" in outputs), "多主题时不应再输出不带主题的 svg_path_<卡片名>")
  })

  test("单卡片双主题：文件名加 -<主题> 后缀", () => {
    const dir = tempDir().replace(/\\/g, "/")
    const output = `${dir}/card.svg`
    const { code, stdout } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_PLUGINS: "base",
        PLUGIN_THEMES: "light,dark",
        PLUGIN_PRESET: "tokyonight",
        PLUGIN_OUTPUT: output,
      }),
    })

    assert.equal(code, 0)
    const light = fs.readFileSync(`${dir}/card-light.svg`, "utf8")
    const dark = fs.readFileSync(`${dir}/card-dark.svg`, "utf8")
    assert.match(light, /preset-tokyonight/)
    assert.ok(light.includes('fill="#e1e2e7"'))
    assert.ok(dark.includes('fill="#1a1b26"'))
    assert.ok(!fs.existsSync(output), "单主题文件名不应出现")
    const outputs = parseSetOutput(stdout)
    assert.equal(outputs.svg_path_card_light, `${dir}/card-light.svg`)
    assert.equal(outputs.svg_path_card_dark, `${dir}/card-dark.svg`)
  })

  test("双主题但推算不出 raw 地址前缀时只写浅色 <img> 并告警", () => {
    const dir = tempDir()
    const { code, stderr } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_CARDS: "a,b",
        PLUGIN_CARD_A_PLUGINS: "base",
        PLUGIN_CARD_B_PLUGINS: "streaks",
        PLUGIN_THEMES: "light,dark",
        PLUGIN_OUTPUT_DIR: dir,
      }),
    })

    assert.equal(code, 0)
    assert.match(stderr, /PLUGIN_RAW_BASE/)
    const embed = fs.readFileSync(path.join(dir, "embed.md"), "utf8")
    assert.ok(!embed.includes("<picture>"))
    assert.match(embed, /<img align="left" width="390" src="[^"]*a-light\.svg">/)
  })

  test("主题列表写错时立即失败", () => {
    const { code, stderr } = runCli({
      env: cleanEnv({ PLUGIN_USERNAME: "someone", PLUGIN_MOCK: "true", PLUGIN_THEMES: "light,sepia" }),
    })
    assert.equal(code, 1)
    assert.match(stderr, /themes 里有不支持的主题 "sepia"（可用: light, dark）/)
  })

  test("自定义 accent 与预设从环境变量透传到 SVG", () => {
    const output = path.join(tempDir(), "accent.svg")
    const { code } = runCli({
      env: cleanEnv({
        PLUGIN_USERNAME: "someone",
        PLUGIN_MOCK: "true",
        PLUGIN_PLUGINS: "base,calendar",
        PLUGIN_PRESET: "gruvbox",
        PLUGIN_THEME: "dark",
        PLUGIN_ACCENT: "#e0357a",
        PLUGIN_OUTPUT: output,
      }),
    })

    assert.equal(code, 0)
    const svg = fs.readFileSync(output, "utf8")
    assert.match(svg, /preset-gruvbox/)
    assert.ok(svg.includes('fill="#282828"'))
    assert.match(svg, /\.cm-accent \{ fill: #e0357a; \}/)
    assert.ok(!svg.includes("foreignObject"))
  })
})
