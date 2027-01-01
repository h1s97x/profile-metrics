import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { loadConfig } from "../src/config.ts"
import { LAYOUT } from "../src/renderer.ts"
import { cleanEnv, withEnv } from "./helpers.ts"

describe("loadConfig", () => {
  test("未配置时使用默认值", async () => {
    const config = await withEnv(cleanEnv(), () => loadConfig())
    // 布局默认值取自 renderer 导出的同一份常量，避免两处各写一份
    assert.deepEqual(config, {
      username: "",
      token: "",
      endpoint: "https://api.cnb.cool",
      // 无平台变量时回落 cnb，保持既有行为
      platform: "cnb",
      graphqlEndpoint: "https://api.github.com/graphql",
      template: "classic",
      plugins: ["base"],
      // 未配置 cards 即单卡片模式，沿用 plugins / output
      cards: [],
      output: "profile-metrics.svg",
      outputDir: "profile-metrics",
      alignHeight: true,
      theme: "light",
      preset: "github",
      accent: "",
      // 不写 themes 时只产出一版，沿用 theme
      themes: ["light"],
      // 本地/测试环境没有仓库上下文，推不出 raw 地址前缀
      rawBase: "",
      width: 390,
      padding: LAYOUT.padding.default,
      gap: LAYOUT.gap.default,
      mock: false,
      timeout: 15000,
    })
  })

  test("themes 接受 light/dark 去重，非法值报错", async () => {
    assert.deepEqual(
      await withEnv(cleanEnv({ PLUGIN_THEMES: "light, dark, LIGHT" }), () => loadConfig().themes),
      ["light", "dark"],
    )
    await assert.rejects(
      () => withEnv(cleanEnv({ PLUGIN_THEMES: "light,sepia" }), () => loadConfig()),
      /themes 里有不支持的主题 "sepia"（可用: light, dark）/,
    )
    // 只写 themes 不写 theme：单主题回落到 theme 的默认值 light
    assert.deepEqual(await withEnv(cleanEnv({ PLUGIN_THEMES: "dark" }), () => loadConfig().themes), ["dark"])
    assert.equal(await withEnv(cleanEnv({ PLUGIN_THEME: "dark" }), () => loadConfig().theme), "dark")
  })

  test("rawBase 由仓库上下文推算，PLUGIN_RAW_BASE 可覆盖", async () => {
    const env = { CNB_API_ENDPOINT: "https://api.cnb.cool", CNB_REPO_SLUG: "h1s97x/h1s97x", CNB_BRANCH: "main" }
    assert.equal(
      await withEnv(cleanEnv(env), () => loadConfig().rawBase),
      "https://cnb.cool/h1s97x/h1s97x/-/git/raw/main/profile-metrics/",
    )
    // 显式覆盖时补全结尾斜杠（流水线把成品挪到 assets/ 时指过去）
    assert.equal(
      await withEnv(cleanEnv({ CNB_REPO_SLUG: "a/b", PLUGIN_RAW_BASE: "https://example.com/raw" }), () => loadConfig().rawBase),
      "https://example.com/raw/",
    )
    // 输出目录是绝对路径时不拼进地址
    assert.equal(
      await withEnv(cleanEnv({ ...env, PLUGIN_OUTPUT_DIR: "C:/tmp/out" }), () => loadConfig().rawBase),
      "https://cnb.cool/h1s97x/h1s97x/-/git/raw/main/",
    )
  })

  test("preset 与 accent 原样读入", async () => {
    const config = await withEnv(cleanEnv({ PLUGIN_PRESET: "tokyonight", PLUGIN_ACCENT: "#ff8800" }), () => loadConfig())
    assert.equal(config.preset, "tokyonight")
    assert.equal(config.accent, "#ff8800")
  })

  test("padding / gap 在合法区间内生效", async () => {
    assert.equal(await withEnv(cleanEnv({ PLUGIN_PADDING: "32" }), () => loadConfig().padding), 32)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_GAP: "4" }), () => loadConfig().gap), 4)
  })

  test("padding / gap 超出区间被夹住，非数字回落默认", async () => {
    // 布局参数夹一下即可，不必为此中断整张卡片 —— 与插件参数（报错）不同
    assert.equal(await withEnv(cleanEnv({ PLUGIN_PADDING: "999" }), () => loadConfig().padding), LAYOUT.padding.max)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_PADDING: "-5" }), () => loadConfig().padding), LAYOUT.padding.min)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_GAP: "999" }), () => loadConfig().gap), LAYOUT.gap.max)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_PADDING: "wide" }), () => loadConfig().padding), LAYOUT.padding.default)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_PADDING: "" }), () => loadConfig().padding), LAYOUT.padding.default)
  })

  test("username 优先取 PLUGIN_USERNAME，其次 CNB 内置变量", async () => {
    assert.equal(
      await withEnv(cleanEnv({ PLUGIN_USERNAME: "alice", CNB_BUILD_USER: "bob" }), () => loadConfig().username),
      "alice",
    )
    assert.equal(
      await withEnv(cleanEnv({ CNB_BUILD_USER: "bob", CNB_REPO_SLUG: "carol/carol" }), () => loadConfig().username),
      "bob",
    )
    // 同名仓库 <owner>/<owner> 的 owner 即用户名
    assert.equal(
      await withEnv(cleanEnv({ CNB_REPO_SLUG: "carol/carol" }), () => loadConfig().username),
      "carol",
    )
  })

  test("token 可用 PLUGIN_TOKEN 覆盖流水线内置 CNB_TOKEN", async () => {
    assert.equal(
      await withEnv(cleanEnv({ PLUGIN_TOKEN: "t1", CNB_TOKEN: "t2" }), () => loadConfig().token),
      "t1",
    )
    assert.equal(await withEnv(cleanEnv({ CNB_TOKEN: "t2" }), () => loadConfig().token), "t2")
  })

  test("endpoint 取流水线内置 CNB_API_ENDPOINT", async () => {
    assert.equal(
      await withEnv(cleanEnv({ CNB_API_ENDPOINT: "http://api.internal" }), () => loadConfig().endpoint),
      "http://api.internal",
    )
  })

  test("plugins 按逗号分隔并去掉空白，空值回落默认", async () => {
    assert.deepEqual(
      await withEnv(cleanEnv({ PLUGIN_PLUGINS: "base, calendar , stacks" }), () => loadConfig().plugins),
      ["base", "calendar", "stacks"],
    )
    assert.deepEqual(await withEnv(cleanEnv({ PLUGIN_PLUGINS: "" }), () => loadConfig().plugins), ["base"])
  })

  test("width 非数字时回落默认，避免 NaN 进入模板", async () => {
    assert.equal(await withEnv(cleanEnv({ PLUGIN_WIDTH: "640" }), () => loadConfig().width), 640)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_WIDTH: "wide" }), () => loadConfig().width), 390)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_WIDTH: "" }), () => loadConfig().width), 390)
  })

  test("cards 决定卡片顺序，每张卡的插件各自读取", async () => {
    const config = await withEnv(cleanEnv({
      PLUGIN_CARDS: "general, repos ",
      PLUGIN_CARD_GENERAL_PLUGINS: "base,calendar",
      PLUGIN_CARD_REPOS_PLUGINS: "repositories,stacks",
    }), () => loadConfig())

    assert.deepEqual(config.cards, [
      { name: "general", plugins: ["base", "calendar"] },
      { name: "repos", plugins: ["repositories", "stacks"] },
    ])
  })

  test("未配置插件的卡片保留为空列表，由入口跳过并告警", async () => {
    // 卡片名合法但没写 card_<名>_plugins：配置层只负责解析，是否报错交给入口决定，
    // 这样 loadConfig 仍是纯函数，单条配置写错不至于让整份配置解析失败
    const config = await withEnv(cleanEnv({ PLUGIN_CARDS: "general" }), () => loadConfig())
    assert.deepEqual(config.cards, [{ name: "general", plugins: [] }])
  })

  test("卡片名同时是输出文件名，含路径分隔符时立即报错", async () => {
    // 这是少数会抛错的全局参数：写错会把文件写到目录之外
    for (const name of ["../escape", "a/b", "-lead", ".hidden"]) {
      await assert.rejects(
        withEnv(cleanEnv({ PLUGIN_CARDS: name }), () => loadConfig()),
        /不合法/,
        `卡片名 "${name}" 应被拒绝`,
      )
    }
  })

  test("output_dir / align_height 可覆盖", async () => {
    const config = await withEnv(cleanEnv({
      PLUGIN_OUTPUT_DIR: "assets/cards",
      PLUGIN_ALIGN_HEIGHT: "off",
    }), () => loadConfig())
    assert.equal(config.outputDir, "assets/cards")
    assert.equal(config.alignHeight, false)
  })

  test("mock 接受常见布尔写法，无法识别时按 false 处理", async () => {
    for (const value of ["true", "on", "YES", "1"]) {
      assert.equal(await withEnv(cleanEnv({ PLUGIN_MOCK: value }), () => loadConfig().mock), true)
    }
    for (const value of ["false", "off", "no", "0", "maybe"]) {
      assert.equal(await withEnv(cleanEnv({ PLUGIN_MOCK: value }), () => loadConfig().mock), false)
    }
  })

  test("platform 显式指定优先，非法值报错", async () => {
    assert.equal(await withEnv(cleanEnv({ PLUGIN_PLATFORM: "github" }), () => loadConfig().platform), "github")
    assert.equal(await withEnv(cleanEnv({ PLUGIN_PLATFORM: "CNB" }), () => loadConfig().platform), "cnb")
    await assert.rejects(
      () => withEnv(cleanEnv({ PLUGIN_PLATFORM: "gitlab" }), () => loadConfig()),
      /platform 取值无效: "gitlab"（可选: cnb, github）/,
    )
  })

  test("未指定 platform 时按环境变量推断：CNB 优先，其次 GitHub", async () => {
    // 两类变量同时存在时沿用 CNB：既有用户在 Actions 里跑时数据源不该被悄悄换掉
    assert.equal(
      await withEnv(cleanEnv({ CNB_TOKEN: "t", GITHUB_ACTIONS: "true" }), () => loadConfig().platform),
      "cnb",
    )
    assert.equal(
      await withEnv(cleanEnv({ GITHUB_ACTIONS: "true" }), () => loadConfig().platform),
      "github",
    )
    assert.equal(await withEnv(cleanEnv(), () => loadConfig().platform), "cnb")
  })

  test("GitHub 平台取 GITHUB_ 内置变量作为用户名、令牌与服务地址", async () => {
    const config = await withEnv(cleanEnv({
      PLUGIN_PLATFORM: "github",
      GITHUB_REPOSITORY: "octo/octo",
      GITHUB_TOKEN: "ght",
      GITHUB_API_URL: "https://ghe.example.com/api/v3",
      GITHUB_GRAPHQL_URL: "https://ghe.example.com/api/graphql",
    }), () => loadConfig())

    assert.equal(config.username, "octo")
    assert.equal(config.token, "ght")
    assert.equal(config.endpoint, "https://ghe.example.com/api/v3")
    assert.equal(config.graphqlEndpoint, "https://ghe.example.com/api/graphql")
  })

  test("PLUGIN_TOKEN / PLUGIN_USERNAME 仍然优先于平台内置变量", async () => {
    const config = await withEnv(cleanEnv({
      PLUGIN_PLATFORM: "github",
      PLUGIN_USERNAME: "alice",
      PLUGIN_TOKEN: "pat",
      GITHUB_REPOSITORY: "octo/octo",
      GITHUB_TOKEN: "ght",
    }), () => loadConfig())

    assert.equal(config.username, "alice")
    assert.equal(config.token, "pat")
  })

  test("GitHub 平台的 rawBase 走 raw.githubusercontent.com，PR ref 不拼地址", async () => {
    const base = { PLUGIN_PLATFORM: "github", GITHUB_REPOSITORY: "octo/octo", PLUGIN_OUTPUT_DIR: "cards" }

    assert.equal(
      await withEnv(cleanEnv({ ...base, GITHUB_REF: "refs/heads/main" }), () => loadConfig().rawBase),
      "https://raw.githubusercontent.com/octo/octo/main/cards/",
    )
    // PR 的 refs/pull/*/merge 不是稳定分支，推不出对外地址
    assert.equal(
      await withEnv(cleanEnv({ ...base, GITHUB_REF: "refs/pull/12/merge" }), () => loadConfig().rawBase),
      "",
    )
    // 没有分支 ref 时用 GITHUB_REF_NAME 兜底
    assert.equal(
      await withEnv(cleanEnv({ ...base, GITHUB_REF_NAME: "dev" }), () => loadConfig().rawBase),
      "https://raw.githubusercontent.com/octo/octo/dev/cards/",
    )
  })

  test("PLUGIN_ENDPOINT / PLUGIN_GRAPHQL_ENDPOINT 可覆盖两个平台的服务地址", async () => {
    const config = await withEnv(cleanEnv({
      PLUGIN_PLATFORM: "github",
      PLUGIN_ENDPOINT: "https://ghe.example.com/api/v3",
      PLUGIN_GRAPHQL_ENDPOINT: "https://ghe.example.com/api/graphql",
    }), () => loadConfig())

    assert.equal(config.endpoint, "https://ghe.example.com/api/v3")
    assert.equal(config.graphqlEndpoint, "https://ghe.example.com/api/graphql")
  })
})
