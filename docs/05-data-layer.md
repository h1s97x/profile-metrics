# 05 · 数据层

数据层由三个**同构**的实现组成：CNB 客户端 `src/api.ts`、GitHub 适配器 `src/github.ts` 与假数据源 `src/mock.ts`。
三者都满足 `Api` 接口，插件不需要知道自己用的是哪一个。
请求级缓存与调用统计抽到 `src/http.ts`，两个真实实现共用（只有服务地址、请求头、报错前缀不同）。

```
config.mock ── true ──> createMockApi()        （离线，不发起任何请求）
             └─ false ─> platform = cnb     ──> createApi({ endpoint, token, timeout })
                          platform = github ──> createGithubApi({ endpoint, graphqlEndpoint, token, timeout })
```

---

## `src/api.ts` —— CNB Open API 客户端

### 数据模型

| 接口 | 说明 |
| --- | --- |
| `RepoLanguages` | `{ language, color }`，两项都可能为空字符串 |
| `Repo` | 仓库对象。`/repos`、`/pinned-repos`、`/stared-repos` 三者**同构**，后两者额外带 `pinned` / `pinned_time` / `stared` / `star_time` / `access`。字段多为可选（接口可能缺字段），并有 `[key: string]: unknown` 索引签名 |
| `ApiUser` | 用户详情：`nickname` / `avatar` / `bio` / `company` / `location` / `site` / `created_at` / `follower_count` / `follow_count` / `repo_count` / `public_repo_count` / `stars_count` / `group_count` / `verified` …；GitHub 侧另有 `hireable` / `twitter` / `contributed_repo_count` / `group_list`（接口给了才写） |
| `ApiGroup` | 团队项：`{ name, slug, repos? }` —— GitHub organization / CNB group |
| `CalendarEntry` | 单日活跃：`commit_count` / `pr_count` / `issues_count` / `score` / `valid_cr_count` / `valid_pr_count` |
| `Calendar` | `Record<YYYYMMDD, CalendarEntry>`，**只含「有活动」的日期** |
| `Person` | 粉丝 / 关注项：仅 `nickname` / `username` / `is_following` / `freeze`（**不含 avatar**） |
| `ActivityRepoDetail` | `Omit<Repo, "web_url" \| "access">` |
| `ActivityCommit` | `detail` **只有 `path`**；`time` 是数字而非时间戳 |
| `ActivityRepoEntry` | `{ create_at, detail, exposed_repo_path, repo_unaccessible, visibility_level, freeze }` |
| `Activities` | 活跃详情聚合：`repo_count` / `group_count` / `pull_request_count` / `issues_count` / `commit_count` / `code_review_count` / `private_score` / `repos[]` / `groups[]` / `commits[]` / `pull_requests[]` / `issues[]` / `code_reviews[]` |
| `Api` | 客户端接口（见下） |

### `Api` 接口

| 方法 | 对应端点 | 说明 |
| --- | --- | --- |
| `request(pathname, options?)` | 任意 | 底层请求，插件可扩展调用未封装的接口 |
| `user(username)` | `GET /users/{username}` | 用户详情 |
| `calendar(username, year?)` | `GET /users/{username}/calendar` | 活跃点日历，可选 `year` |
| `activities(username, date?)` | `GET /users/{username}/activities` | 动态活跃详情，`date` 格式 `yyyyMM` 或 `yyyyMMdd` |
| `pinnedRepos(username)` | `GET /users/{username}/pinned-repos` | 置顶仓库 |
| `followers(username?, page?, pageSize?)` | `GET /users/{username}/followers` | 粉丝列表，分页 |
| `following(username?, page?, pageSize?)` | `GET /users/{username}/following` | 关注列表，分页 |
| `repos(username, { limit?, pageSize?, orderBy? })` | `GET /users/{username}/repos` | **分页拉取**直到达到 `limit` |
| `starredRepos(username?, page?, pageSize?)` | `GET /users/{username}/stared-repos` | star 过的仓库，分页 |
| `usage?()` | — | 各接口的调用次数；可选，`mock` 不实现 |

> 多个插件共用一个端点是常态：
> `calendar` / `contributions` / `habits` / `score` / `streaks` / `achievements` 都读 `/calendar`，
> `repositories` 与 `stacks` 都读 `/repos`，`base` / `people` / `groups` 都读 `/users/{username}`。
> 因此「不同插件」不等于「不同请求」，见下面的请求级缓存。

### `createApi({ endpoint, token, timeout = 15000 }): Api`

构造客户端。`endpoint` 由 `CNB_API_ENDPOINT`（流水线内置）、`PLUGIN_ENDPOINT`（显式覆盖）
或默认值 `https://api.cnb.cool` 提供。

### 请求级缓存与调用统计

```typescript
193:210:src/api.ts
  async function request(pathname: string, options: ApiRequestOptions = {}): Promise<any> {
    const url = buildUrl(pathname, options.query).toString()
    const entry = stats.get(pathname) ?? { pathname, calls: 0, fetches: 0 }
    entry.calls += 1

    let pending = cache.get(url)
    if (!pending) {
      entry.fetches += 1
      // 失败不入缓存：否则一次超时会让后续所有调用方拿到同一个错误对象
      pending = uncachedRequest(pathname, options).catch(error => {
        cache.delete(url)
        throw error
      })
      cache.set(url, pending)
    }
    stats.set(pathname, entry)
    return pending
  }
```

> 命名上把带缓存的版本叫 `request`（真正发请求的版本叫 `uncachedRequest`），
> 这样各便捷方法（`calendar` / `repos` …）引用的都是带缓存的版本，
> 以后新增方法不会漏掉缓存。

多个插件常打到同一个接口：`calendar` / `contributions` / `habits` / `score` / `streaks`
全是 `/users/{u}/calendar`，`repositories` 与 `stacks` 全是 `/users/{u}/repos`。
多卡片模式下它们又很容易被分到不同卡片，因此对外暴露的 `request` 是带缓存的版本：

- 按**完整 URL**（含 query）缓存 Promise；失败**不入缓存**，否则一次超时会让后续调用方拿到同一个错误
- 只在本次运行内有效 —— 渲染是一次性的，没有跨运行缓存的意义
- `usage()` 返回每个 pathname 的 `calls`（逻辑调用）与 `fetches`（真实网络请求）；
  入口据此打印统计，`fetches > 1` 表示参数不同导致缓存未命中，会提示合并卡片

### `request()` —— 底层实现

```typescript
173:190:src/api.ts
  async function uncachedRequest(pathname: string, { query = {} }: ApiRequestOptions = {}): Promise<any> {
    const url = buildUrl(pathname, query)

    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(timeout),
    })

    if (!response.ok) {
      const body = await response.text().catch(() => "")
      throw new Error(`CNB API ${response.status} ${response.statusText} — ${pathname} ${body.slice(0, 200)}`)
    }
    if (response.status === 204) return null
    return response.json()
  }
```

要点：

- 鉴权：`Authorization: Bearer ${token}`，无 token 时不带该头（CNB Open API 必须鉴权，否则 401）
- 超时：`AbortSignal.timeout(timeout)`，默认 15000ms
- 错误：非 2xx 抛错，消息含状态码与**前 200 字符**的响应体（不含请求头，避免泄露令牌）
- 204 → 返回 `null`（调用方需自行兜底，各插件都用 `?? {}` / `?? []`）

### `repos()` —— 唯一带分页的方法

```typescript
240:251:src/api.ts
    async repos(username: string, { limit = 100, pageSize = 100, orderBy = "last_updated_at" } = {}) {
      const out: Repo[] = []
      for (let page = 1; out.length < limit; page++) {
        const batch = await request(`/users/${encodeURIComponent(username)}/repos`, {
          query: { page, page_size: Math.min(pageSize, limit - out.length), desc: true, order_by: orderBy },
        })
        if (!Array.isArray(batch) || batch.length === 0) break
        out.push(...batch)
        if (batch.length < pageSize) break
      }
      return out.slice(0, limit)
    },
```

串行分页（每页最多 100），`page_size` 会按剩余额度收窄，最后 `slice(0, limit)` 保证不超量。

### 令牌所需 scope

个人令牌**默认没有任何账号权限**，需手动勾选两项只读 scope：

| scope | 覆盖接口 | 用于 |
| --- | --- | --- |
| `account-profile:r` | `/users/{username}` | `base` |
| `account-engage:r` | `/calendar`、`/repos`、`/activities`、`/pinned-repos`、`/stared-repos`、`/followers`、`/following` | `calendar`、`stacks`、`pinned` |

流水线内的 `CNB_TOKEN`（可信事件，含 `crontab`）默认就带这两项，因此无需配置。

---

## `src/github.ts` —— GitHub 适配器

`createGithubApi({ endpoint, graphqlEndpoint, token, timeout })`，同样满足 `Api`。
**目标是让插件零改动**：把 GitHub 的返回归一成 CNB 口径，缺的字段留空而不是编造。
取数方式对齐上游 [lowlighter/metrics](https://github.com/lowlighter/metrics)（GraphQL + REST 的分工一致）。

### 取数分工：GraphQL 拿「只有它有」的，REST 拿「分页列表」

| `Api` 方法 | GitHub 取数 | 说明 |
| --- | --- | --- |
| `user` | GraphQL `user(login:)` | 资料 + follower / following / repo / star 计数 + `organizations.totalCount`（→ `group_count`）+ `organizations(first: 20).nodes`（→ `group_list`）+ `isHireable` / `twitterUsername` / `repositoriesContributedTo.totalCount` |
| `calendar` | GraphQL `contributionsCollection(from,to).contributionCalendar` | 贡献日历；**区间上限一年**，超一年按 366 天切片分多次请求 |
| `contributions` | GraphQL `contributionsCollection` 的 `total*Contributions` | 区间总计：`commits` / `pull_requests` / `code_reviews` / `issues` |
| `languageCommits` | GraphQL `contributionsCollection.commitContributionsByRepository(maxRepositories: 100)` | 可选能力（`Api.languageCommits?`）：最近 N 天按语言的提交数（按仓库主语言累加）。只有 GitHub 实现，CNB 侧不实现，habits 检测不到就**不出语言图** |
| `pinnedRepos` | GraphQL `pinnedItems(types: REPOSITORY, first: $limit)` | **REST 没有置顶仓库端点**，只能走 GraphQL |
| `repos` | REST `GET /users/{u}/repos` | 分页拉取（`type=owner`、`sort`、`direction`）；语言色查本地色表；跳过 `disabled: true` 的仓库（GraphQL 仓库计数与个人主页都不算它们） |
| `starredRepos` | REST `GET /users/{u}/starred` | 需 `Accept: application/vnd.github.star+json` 才拿得到 `starred_at` |
| `followers` / `following` | REST `/users/{u}/followers`、`/users/{u}/following`（不给用户名时 `/user/...`） | 归一成 `Person` |
| `activities` | 复用区间总计 + 按 `created_at` 排序的仓库列表 + `user` | 只给计数与「区间内新建的仓库」，`commits` / `pull_requests` / `issues` / `code_reviews` / `groups` 数组留空 |
| `request` | 任意 **REST** 路径 | 插件可扩展调用；GraphQL 查询是适配器内部的 `graphql()`，不对外暴露 |

### 归一与「不伪造」

| 点 | 处理 |
| --- | --- |
| 日历口径 | GitHub 只有「贡献数」，写进 `commit_count`；`score` 等 CNB 专有字段不填，插件按 `capabilities` 降级标签 |
| `capabilities` | `{ dailyMetrics: ["commits", "all"], contributionTotals: true }` —— 插件据此降级，**不看平台名** |
| `verified` | GitHub 无此概念，**不写入该字段**（`base` 按 false 渲染） |
| `private_score` | 恒为 `0`（GitHub 不区分私有活跃分） |
| `second_languages` | REST 只给主语言名，不给字节与次语言，字段缺省 |
| 语言色 | REST 不给颜色，查 `src/github-colors.ts` 的 linguist 色表（`languageColor()`）；未知语言留空由插件兜底 |
| `last_updated_at` | 取 `pushed_at`（`updated_at` 改个设置也会变，口径不符） |
| `open_issue_count` | REST 列表的 `open_issues_count` 把 PR 也算在内，比 CNB 口径大；置顶仓库走 GraphQL `issues(states: OPEN)`，只数 issue（`Repository` 上**没有** `openIssues` 字段，用它会让整个查询报错）。列表接口拿到的值带 `issue_count_includes_prs: true` 标记，插件据此**不展示** issue 数，直到 `enrichRepos` 补齐精确值 |
| `open_pull_request_count` | REST 列表接口不给；`enrichRepos` 用一次批量 GraphQL（`nodes(ids: $ids)` + `pullRequests(states: OPEN)`）按 `node_id` 补齐。补齐失败只告警、不抛错，此时插件不展示 PR 数 |
| `is_fork` | 只有 GraphQL 的 `isFork` 给得出；CNB 仓库对象没有该字段 → 恒 `false`，标题行不换 fork 图标 |
| `enrichRepos` | 可选能力（`Api.enrichRepos?`）：只有 GitHub 实现，CNB 侧不实现，插件检测不到就跳过 |
| `hireable` / `twitter` / `contributed_repo_count` | 来自 GraphQL `isHireable` / `twitterUsername` / `repositoriesContributedTo.totalCount`，**接口给了才写字段**：`twitterUsername` 为 null、贡献仓库数为 0 时不写，base 插件就不渲染这一项。CNB 的用户接口没有这三项 → 字段缺席，插件不猜默认值 |
| `group_list` | 来自 GraphQL `organizations(first: 20).nodes`（`{ login, name }` → `{ slug, name }`），`nodes` 为空时不写该字段。含**私有成员身份**，公开的 REST `/users/{u}/orgs` 看不到；groups 插件优先用它，字段缺席时退回列表端点。CNB 的用户接口没有这一项 → 字段缺席，插件退回 `/users/{u}/groups` |
| license | `spdx_id` 为 `NOASSERTION` 时回落 `name` |
| `Person.is_following` | 恒 `false`（CNB 语义不对称，`people` 插件一律用交集判定） |
| 仓库排序 | REST 只支持 `created` / `updated` / `pushed`，没有按 star 数排序 |

### `src/http.ts` —— 两个实现共用的请求层

`createCache()` 提供请求级缓存与 `usage()` 统计，`createJsonRequester({ endpoint, timeout, label, cache, headers })`
负责拼 URL、发请求、统一报错、缓存与统计。CNB 与 GitHub 只在**服务地址、请求头、报错前缀**上不同。

- 缓存键包含 headers：同一 URL 换 `Accept` 算另一个请求（star 列表就靠这个区分）
- 失败的请求**不进缓存**（重试能恢复）
- GraphQL 走 `cache.run("/graphql <操作>", ...)`，与 REST 共用同一份缓存与统计

---

## `src/mock.ts` —— 假数据源

`createMockApi(): Api`，用于 `PLUGIN_MOCK=true` 的本地调试与全部离线测试。
**不发任何网络请求**（`request` 直接返回 `null`）。

### 设计原则：与真实接口保持一致

若 mock 与真实返回结构不符，会出现「本地正常、线上报错」。
以下差异均已**有意**处理并写在注释里：

| 点 | mock 的处理 |
| --- | --- |
| 日历 key 格式 | `YYYYMMDD` 无连字符，且**只生成有活动的日期**（缺失日期由插件补零） |
| 日历「有活动」语义 | 若随机出的所有字段都是 0，补一个 `score = 0.1`，避免断言时好时坏 |
| `avatar` | 用内联 data URI（真实接口可能返回 `""`）；用空串会让卡片固定显示占位图，反而掩盖问题。插件仍必须假设 avatar 为空 |
| 仓库对象 | `mockRepo()` 单一工厂，`/repos`、`/pinned-repos`、`/stared-repos` 共用，避免三处手写各自漂移 |
| starred 仓库 | `path` 的 owner 是**别人**，`access` 为 `"Unknown"` 而非 `"Owner"` —— 否则插件按 path 归属做的判断会失真 |
| 零值时间 | 未置顶 / 未 star 时写 `0001-01-01T00:00:00Z`（`ZERO_TIME`），与真实接口一致 |
| 粉丝 / 关注 | 只有 4 个字段，**不含 avatar** |
| 活跃详情 | 含 `private_score`；`commits[].detail` 只有 `path`、`time` 是数字；`repos[].detail` 删除 `web_url` 与 `access` |
| 语言结构 | 用 `languages` / `second_languages` 对象，且包含空字符串用例（第 10 条 spec 全为空） |

### 固定数据集

| 工厂 | 内容 |
| --- | --- |
| `mockUser(username)` | 固定 follower 128 / following 64 / repo 42 / public_repo 30 / stars 512 / groups 3 / verified 1 |
| `mockCalendar()` | 滚动 365 天，周末 ~35%、工作日 ~65% 概率有活动 |
| `mockRepos(username)` | `repo-1..10` |
| `mockPinnedRepos(username)` | `pinned-1..3`，`pinned` / `stared` 均为 `true` |
| `mockStarredRepos(username)` | `starred-1..4`，owner 为 `upstream-1..4` |
| `mockPeople(prefix, count)` | followers 5 人 / following 3 人 |
| `mockActivities(username)` | 3 个仓库、5 条 commit、PR/Issue/CR 计数固定 |

`REPO_SPECS` 是 `[主语言, 主色, 次语言, 次色, star 数]` 的二维表，
共 10 条（第 10 条全为空字符串），被上述三个仓库工厂共用。

```typescript
167:179:src/mock.ts
/** [主语言, 主色, 次语言, 次色, star 数] */
const REPO_SPECS: Array<[string, string, string, string, number]> = [
  ["TypeScript", "#3178c6", "JavaScript", "#f1e05a", 12],
  ["Python", "#3572A5", "", "", 8],
  ["Go", "#00ADD8", "Shell", "#89e051", 5],
  ["Rust", "#dea584", "", "", 4],
  ["JavaScript", "#f1e05a", "CSS", "#563d7c", 3],
  ["TypeScript", "#3178c6", "", "", 3],
  ["Shell", "#89e051", "", "", 2],
  ["Python", "#3572A5", "Dockerfile", "#384d54", 2],
  ["HTML", "#e34c26", "", "", 1],
  ["", "", "", "", 0],
]
```

> **新增 mock 数据前请重新核对接口。** 上述结论已固化为断言，见 `tests/mock.test.ts`。

---

## `Api` 接口的扩展方式

插件若需要调用尚未封装的端点，有两种方式：

1. 用 `api.request(pathname, { query })` 直接调用（无需改客户端；GitHub 适配器的 `request` 只走 REST）
2. 在 `Api` 接口与 `createApi()` / `createGithubApi()` / `createMockApi()` 中同时新增方法（保持三个实现同构）

测试中还有第三种：`tests/helpers.ts` 的 `makeApi(overrides)` 基于 mock 覆盖单方法，
用于构造确定性场景（如「头像拉取失败」）。

```typescript
110:111:tests/helpers.ts
/** 基于 mock 数据源覆盖部分方法，用于构造确定性场景 */
export const makeApi = (overrides: Partial<Api> = {}): Api => ({ ...createMockApi(), ...overrides })
```

## 相关文档

- [插件体系](./07-plugin-system.md)
- [测试与 CI](./10-testing-and-ci.md)
- [运行与部署](./11-run-and-deploy.md)
