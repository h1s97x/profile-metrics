/**
 * base 插件 —— 用户基础信息卡。
 *
 * 数据来源：GET /users/{username}
 * 可用字段：nickname/username/avatar/bio/company/location/site/created_at/
 *          follower_count/follow_count/repo_count/public_repo_count/stars_count/group_count/verified
 *
 * 注意：上游 metrics 的 base 依赖 GraphQL 一次拿全，CNB 侧该接口已包含所需统计，无需额外请求。
 */

const HEIGHT = 180

export default {
  name: "base",
  partial: "base",
  height: () => HEIGHT,

  // 参数自描述：读取 PLUGIN_BASE_INLINE_AVATAR
  inputs: {
    inline_avatar: {
      type: "boolean",
      default: true,
      description: "头像转 base64 内联，避免跨域与外链失效",
    },
  },

  async prepare({ api, config, utils, options }) {
    const user = await api.user(config.username)

    const stats = [
      { label: "followers", value: user.follower_count ?? 0 },
      { label: "following", value: user.follow_count ?? 0 },
      { label: "repositories", value: user.public_repo_count ?? user.repo_count ?? 0 },
      { label: "stars", value: user.stars_count ?? 0 },
      { label: "groups", value: user.group_count ?? 0 },
    ].filter(({ value }) => Number.isFinite(value))

    const avatar = options.inline_avatar
      ? await utils.toDataUri(user.avatar, { timeout: config.timeout })
      : user.avatar

    return {
      name: user.nickname || user.username,
      login: user.username,
      avatar,
      bio: user.bio || "",
      meta: utils.compact([user.company, user.location, user.site]).join(" · "),
      joined: utils.formatDate(user.created_at),
      verified: Boolean(user.verified),
      stats: stats.map(({ label, value }) => ({ label, value: utils.formatNumber(value) })),
    }
  },
}
