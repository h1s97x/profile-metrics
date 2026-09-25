import assert from "node:assert/strict"
import { describe, test } from "node:test"

import { cardEnv, describeInputs, pluginOptions } from "../src/inputs.ts"
import type { InputDeclaringPlugin } from "../src/inputs.ts"
import { captureConsole } from "./helpers.ts"

/** 覆盖四种参数类型，校验逻辑与真实插件一致 */
const plugin: InputDeclaringPlugin = {
  name: "demo",
  inputs: {
    count: { type: "number", default: 3, min: 1, max: 10, description: "数量" },
    flag: { type: "boolean", default: false, description: "开关" },
    tags: { type: "array", default: [], description: "标签" },
    mode: { type: "string", default: "a", values: ["a", "b"], description: "模式" },
    plain: { type: "string", default: "x", description: "文本" },
  },
}

describe("pluginOptions", () => {
  test("未配置时取 inputs 的默认值", () => {
    assert.deepEqual(pluginOptions(plugin, {}), {
      count: 3, flag: false, tags: [], mode: "a", plain: "x",
    })
  })

  test("按 PLUGIN_<插件名>_<参数名> 读取并转换类型", () => {
    const options = pluginOptions(plugin, {
      PLUGIN_DEMO_COUNT: "7",
      PLUGIN_DEMO_FLAG: "yes",
      PLUGIN_DEMO_TAGS: "a, b ,c",
      PLUGIN_DEMO_MODE: "b",
      PLUGIN_DEMO_PLAIN: "hello",
    })
    assert.deepEqual(options, {
      count: 7, flag: true, tags: ["a", "b", "c"], mode: "b", plain: "hello",
    })
  })

  test("空字符串按未配置处理，取默认值", () => {
    const options = pluginOptions(plugin, { PLUGIN_DEMO_COUNT: "", PLUGIN_DEMO_TAGS: "" })
    assert.equal(options.count, 3)
    assert.deepEqual(options.tags, [])
  })

  test("数字非法时报出参数名与收到值", () => {
    assert.throws(
      () => pluginOptions(plugin, { PLUGIN_DEMO_COUNT: "many" }),
      /demo\.count 需要数字，收到 "many"/,
    )
  })

  test("布尔非法时报出参数名", () => {
    assert.throws(
      () => pluginOptions(plugin, { PLUGIN_DEMO_FLAG: "perhaps" }),
      /demo\.flag 需要布尔值，收到 "perhaps"/,
    )
    // 常见写法都要能识别
    assert.equal(pluginOptions(plugin, { PLUGIN_DEMO_FLAG: "off" }).flag, false)
    assert.equal(pluginOptions(plugin, { PLUGIN_DEMO_FLAG: "1" }).flag, true)
  })

  test("超出范围时报错并提示边界", () => {
    assert.throws(() => pluginOptions(plugin, { PLUGIN_DEMO_COUNT: "0" }), /不能小于 1/)
    assert.throws(() => pluginOptions(plugin, { PLUGIN_DEMO_COUNT: "11" }), /不能大于 10/)
  })

  test("枚举取值非法时列出可选值", () => {
    assert.throws(
      () => pluginOptions(plugin, { PLUGIN_DEMO_MODE: "bogus" }),
      /demo\.mode 取值无效: "bogus"（可选: a, b）/,
    )
  })

  test("拼写错误的参数被忽略并告警，不静默生效", async () => {
    const { output, result } = await captureConsole(["warn"], () =>
      pluginOptions(plugin, { PLUGIN_DEMO_COUNT: "5", PLUGIN_DEMO_TYPO: "1" }))

    assert.equal(result.count, 5)
    assert.ok(!("typo" in result))
    const logs = output.join("\n")
    assert.match(logs, /未声明的参数/)
    assert.match(logs, /PLUGIN_DEMO_TYPO/)
    // 同时列出该插件支持的参数，便于对照修正
    assert.match(logs, /PLUGIN_DEMO_COUNT/)
  })

  test("插件名中的非法字符归一为下划线", () => {
    const dashed: InputDeclaringPlugin = { name: "my-plugin", inputs: { limit: { type: "number", default: 1 } } }
    assert.equal(pluginOptions(dashed, { PLUGIN_MY_PLUGIN_LIMIT: "4" }).limit, 4)
  })

  test("其他插件的同名参数不会串台", () => {
    const other: InputDeclaringPlugin = { name: "other", inputs: { count: { type: "number", default: 9 } } }
    assert.equal(pluginOptions(plugin, { PLUGIN_OTHER_COUNT: "42" }).count, 3)
    assert.equal(pluginOptions(other, { PLUGIN_OTHER_COUNT: "42" }).count, 42)
  })

  test("没有 inputs 的插件返回空参数对象", () => {
    assert.deepEqual(pluginOptions({ name: "bare" }, { PLUGIN_BARE_X: "1" }), {})
  })
})

describe("describeInputs", () => {
  test("列出环境变量名、类型与默认值（用于失败时的提示）", () => {
    const lines = describeInputs(plugin)
    assert.equal(lines[0], "PLUGIN_DEMO_COUNT (number, 默认: 3)")
    assert.ok(lines.some(line => line.startsWith("PLUGIN_DEMO_TAGS (array, 默认: [])")))
    assert.ok(lines.some(line => line.startsWith('PLUGIN_DEMO_MODE (string, 默认: "a")')))
  })

  test("没有 inputs 时返回空数组", () => {
    assert.deepEqual(describeInputs({ name: "bare" }), [])
  })
})

describe("cardEnv", () => {
  const env = {
    PLUGIN_DEMO_COUNT: "5",
    PLUGIN_CARD_GENERAL_DEMO_COUNT: "9",
    PLUGIN_CARD_REPOS_DEMO_COUNT: "2",
  }

  test("卡片级参数覆盖全局同名参数", () => {
    const options = pluginOptions(plugin, cardEnv("general", env))
    assert.equal(options.count, 9)
  })

  test("未覆盖时回落到全局参数与默认值", () => {
    // repos 卡覆盖了 count，其余沿用全局；全局没配的取默认值
    const options = pluginOptions(plugin, cardEnv("repos", env))
    assert.equal(options.count, 2)
    assert.equal(options.mode, "a")

    const other = pluginOptions(plugin, cardEnv("nobody", env))
    assert.equal(other.count, 5)
  })

  test("卡片名为空串时不覆盖，避免把全局值抹成默认", () => {
    const options = pluginOptions(plugin, cardEnv("empty", {
      PLUGIN_DEMO_COUNT: "5",
      PLUGIN_CARD_EMPTY_DEMO_COUNT: "",
    }))
    assert.equal(options.count, 5)
  })

  test("卡片前缀不会触发「未声明参数」告警", async () => {
    // 覆盖视图是 env 的副本：PLUGIN_CARD_X_DEMO_* 不以 PLUGIN_DEMO_ 开头，
    // 否则每张卡都会被当成拼写错误刷一遍日志
    const { output, result } = await captureConsole(["warn"], () =>
      pluginOptions(plugin, cardEnv("general", { PLUGIN_CARD_GENERAL_DEMO_COUNT: "9" })))
    assert.equal(result.count, 9)
    assert.deepEqual(output, [])
  })
})
