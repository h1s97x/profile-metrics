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
      template: "classic",
      plugins: ["base"],
      output: "cnb-metrics.svg",
      theme: "light",
      width: 480,
      padding: LAYOUT.padding.default,
      gap: LAYOUT.gap.default,
      mock: false,
      timeout: 15000,
    })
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
    assert.equal(await withEnv(cleanEnv({ PLUGIN_WIDTH: "wide" }), () => loadConfig().width), 480)
    assert.equal(await withEnv(cleanEnv({ PLUGIN_WIDTH: "" }), () => loadConfig().width), 480)
  })

  test("mock 接受常见布尔写法，无法识别时按 false 处理", async () => {
    for (const value of ["true", "on", "YES", "1"]) {
      assert.equal(await withEnv(cleanEnv({ PLUGIN_MOCK: value }), () => loadConfig().mock), true)
    }
    for (const value of ["false", "off", "no", "0", "maybe"]) {
      assert.equal(await withEnv(cleanEnv({ PLUGIN_MOCK: value }), () => loadConfig().mock), false)
    }
  })
})
