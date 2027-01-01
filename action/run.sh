#!/usr/bin/env bash
# profile-metrics 的 GitHub Action 包装脚本（composite action 的唯一 step）。
#
# 做的事：
#   1. 把 action.yml 的输入项映射成容器里的 PLUGIN_* 环境变量
#      （命名对齐上游 lowlighter/metrics：plugin_<插件>[_<参数>] -> PLUGIN_<插件>_<参数>）
#   2. 拉取 GHCR 预构建镜像（失败或 use_prebuilt_image=false 时本地构建）
#   3. docker run 渲染卡片，把 `##[set-output k=v]` 翻译进 $GITHUB_OUTPUT
#   4. 按 output_action 决定是否提交并推送产物
#
# 与上游的差异：上游用 `docker run --env-file .env` 传参，这里改用 `-e NAME`
# （值留在当前 shell 的环境里，不进 argv，也不需要解析 env 文件）——
# 多行的 config 输入用 env 文件无法表达。

set -euo pipefail

log() { printf '[profile-metrics] %s\n' "$*"; }
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

is_true() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    true | on | yes | 1) return 0 ;;
  esac
  return 1
}

is_false() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    false | off | no | 0) return 0 ;;
  esac
  return 1
}

upper() { printf '%s' "$1" | tr '[:lower:]' '[:upper:]'; }
lower() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }

# 环境变量名归一：与 src/inputs.ts 的 normalize 一致（只留字母数字，其余转下划线）
env_name() { upper "$1" | tr -c 'A-Z0-9' '_'; }

# 读取 INPUT_<NAME>；输入项未声明或未填时为空串
input() {
  local key="INPUT_$(upper "$1")"
  printf '%s' "${!key-}"
}

ACTION_PATH="${PROFILE_METRICS_ACTION_PATH:-${GITHUB_ACTION_PATH:-}}"
[ -n "$ACTION_PATH" ] || fail "缺少 action 路径（PROFILE_METRICS_ACTION_PATH）"

PLUGINS="${PROFILE_METRICS_PLUGINS:-}"
WORKDIR="${GITHUB_WORKSPACE:-$PWD}"

# 要传给容器的环境变量名（值已 export，用 `docker run -e NAME` 继承）
ENV_NAMES=()

# 空值视为未设置：composite action 会把所有输入项都注入成 INPUT_*，
# 不跳过的话「没填」会覆盖掉程序内的默认值。
export_var() {
  local name="$1" value="$2"
  [ -n "$value" ] || return 0
  export "$name=$value"
  ENV_NAMES+=("$name")
}

# ---- 1. 输入项 -> PLUGIN_* -------------------------------------------------

export_var PLUGIN_TOKEN "$(input token)"
export_var PLUGIN_USERNAME "$(input user)"
export_var PLUGIN_TEMPLATE "$(input template)"
export_var PLUGIN_PLATFORM "$(input platform)"
export_var PLUGIN_MOCK "$(input use_mocked_data)"
export_var PLUGIN_OUTPUT_DIR "$(input output_dir)"
export_var PLUGIN_THEME "$(input theme)"
export_var PLUGIN_THEMES "$(input themes)"
export_var PLUGIN_PRESET "$(input preset)"
export_var PLUGIN_ACCENT "$(input accent)"
export_var PLUGIN_WIDTH "$(input width)"
export_var PLUGIN_RAW_BASE "$(input raw_base)"

filename="$(input filename)"
if [ -n "$filename" ]; then
  if [[ "$filename" == *"*"* ]]; then
    filename="${filename//\*/svg}"
  elif [[ "${filename##*/}" != *.* ]]; then
    filename="${filename}.svg"
  fi
  export_var PLUGIN_OUTPUT "$filename"
fi

# 启用开关：plugin_<插件> 为真值才进列表
enabled=()
for plugin in $PLUGINS; do
  if is_true "$(input "plugin_${plugin}")"; then
    enabled+=("$plugin")
  fi
done

# 顺序：config_order 里列出的按其顺序，其余保持声明顺序
order="$(input config_order)"
if [ ${#enabled[@]} -gt 0 ] && [ -n "$order" ]; then
  ordered=()
  IFS=',' read -ra wanted <<<"$order"
  for name in "${wanted[@]}"; do
    name="$(printf '%s' "$name" | tr -d '[:space:]')"
    [ -n "$name" ] || continue
    for candidate in "${enabled[@]}"; do
      if [ "$candidate" = "$name" ]; then ordered+=("$name"); fi
    done
  done
  for candidate in "${enabled[@]}"; do
    seen=0
    for name in "${ordered[@]:-}"; do
      if [ "$name" = "$candidate" ]; then seen=1; fi
    done
    if [ "$seen" = 0 ]; then ordered+=("$candidate"); fi
  done
  enabled=("${ordered[@]}")
fi

if [ ${#enabled[@]} -gt 0 ]; then
  joined=""
  for name in "${enabled[@]}"; do
    joined="${joined:+$joined,}$name"
  done
  export_var PLUGIN_PLUGINS "$joined"
  log "插件: $joined"
fi

# 插件参数：INPUT_PLUGIN_<插件>_<参数> -> PLUGIN_<插件>_<参数>
while IFS= read -r key; do
  [ -n "$key" ] || continue
  rest="$(lower "${key#INPUT_PLUGIN_}")"

  matched=""
  for plugin in $PLUGINS; do
    case "$rest" in
      "${plugin}_"*)
        # 取最长匹配，避免插件名互为前缀时误判
        if [ ${#plugin} -gt ${#matched} ]; then matched="$plugin"; fi
        ;;
    esac
  done
  [ -n "$matched" ] || continue

  option="${rest#"${matched}_"}"
  [ -n "$option" ] || continue
  value="${!key}"
  [ -n "$value" ] || continue
  export_var "PLUGIN_$(env_name "$matched")_$(env_name "$option")" "$value"
done < <(compgen -v | grep '^INPUT_PLUGIN_' || true)

# config 兜底：每行一条 KEY=VALUE，键可省略 PLUGIN_ 前缀
config="$(input config)"
if [ -n "$config" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      '' | '#'*) continue ;;
      *=*) ;;
      *) fail "config 里有一行不是 KEY=VALUE：$line" ;;
    esac
    key="$(printf '%s' "${line%%=*}" | tr -d '[:space:]')"
    value="${line#*=}"
    key="$(env_name "$key")"
    case "$key" in
      PLUGIN_*) ;;
      *) key="PLUGIN_$key" ;;
    esac
    export_var "$key" "$value"
  done <<<"$config"
fi

# 平台内置变量透传：GitHub Actions / CNB 的仓库与分支信息、时区
while IFS= read -r key; do
  [ -n "$key" ] || continue
  case "$key" in
    # 这些是 runner 上的文件路径，容器里不存在（index.ts 写不进去会告警）
    GITHUB_OUTPUT | GITHUB_ENV | GITHUB_PATH | GITHUB_STEP_SUMMARY | GITHUB_EVENT_PATH | GITHUB_ACTION_PATH) continue ;;
  esac
  ENV_NAMES+=("$key")
done < <(compgen -e | grep -E '^(GITHUB_|ACTIONS_|CI$|TZ$|CNB_)' || true)

# ---- 2. 镜像 ---------------------------------------------------------------

IMAGE="ghcr.io/h1s97x/profile-metrics:latest"

if is_false "$(input use_prebuilt_image)"; then
  log "use_prebuilt_image=false，本地构建镜像"
  IMAGE="profile-metrics:local"
  docker build -t "$IMAGE" "$ACTION_PATH"
elif ! docker pull "$IMAGE"; then
  log "拉取 $IMAGE 失败，改为本地构建"
  IMAGE="profile-metrics:local"
  docker build -t "$IMAGE" "$ACTION_PATH"
fi

# ---- 3. 渲染 ---------------------------------------------------------------

args=(run --init --rm --user "$(id -u):$(id -g)" --volume "$WORKDIR:/work" --workdir /work)
for name in "${ENV_NAMES[@]}"; do
  args+=(-e "$name")
done
args+=("$IMAGE")

output_file="$(mktemp)"
status=0
docker "${args[@]}" >"$output_file" 2>&1 || status=$?

# 容器里的 `##[set-output k=v]` 是 CNB 流水线的写法，Actions 早已弃用：
# 翻译进 $GITHUB_OUTPUT，并从日志里滤掉，避免读者以为它生效了。
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  sed -n 's/^##\[set-output \([^=]*\)=\(.*\)$/\1=\2/p' "$output_file" >>"$GITHUB_OUTPUT"
fi
grep -v '^##\[set-output ' "$output_file" || true
rm -f "$output_file"

[ "$status" -eq 0 ] || fail "渲染失败（docker 退出码 $status）"

# ---- 4. 提交产物 -----------------------------------------------------------

commit_outputs() {
  git -C "$WORKDIR" rev-parse --git-dir >/dev/null 2>&1 \
    || fail "output_action=commit 需要先 actions/checkout"

  local paths=("${PLUGIN_OUTPUT:-profile-metrics.svg}")
  if [ -n "${PLUGIN_OUTPUT_DIR:-}" ]; then paths+=("$PLUGIN_OUTPUT_DIR"); fi

  local staged=0
  for target in "${paths[@]}"; do
    if [ -e "$WORKDIR/$target" ]; then
      git -C "$WORKDIR" add -- "$target"
      staged=1
    fi
  done

  if [ "$staged" -eq 0 ] || git -C "$WORKDIR" diff --cached --quiet; then
    log "产物没有变化，无需提交"
    return 0
  fi

  local current branch token url host auth message
  current="$(git -C "$WORKDIR" rev-parse --abbrev-ref HEAD)"
  branch="$(input committer_branch)"
  if [ -n "$branch" ] && [ "$branch" != "$current" ]; then
    fail "committer_branch=$branch 与当前分支 $current 不一致：请先 checkout 该分支"
  fi

  token="$(input committer_token)"
  # 输入项留空时用 step env 里注入的 workflow 令牌（action.yml 的 inputs.default 不能写表达式）
  [ -n "$token" ] || token="${PROFILE_METRICS_COMMITTER_TOKEN:-}"
  [ -n "$token" ] || token="${GITHUB_TOKEN:-}"
  [ -n "$token" ] || fail "缺少 committer_token"

  url="$(git -C "$WORKDIR" remote get-url origin)"
  host="$(printf '%s' "$url" | sed -n 's#^https\?://\([^/]*\)/.*#\1#p')"
  [ -n "$host" ] || fail "origin 不是 HTTPS 地址，无法用令牌推送：$url"

  message="$(input committer_message)"
  [ -n "$message" ] || message="Update profile metrics"

  git -C "$WORKDIR" \
    -c user.name="github-actions[bot]" \
    -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit -m "$message"

  # 令牌只出现在 extraheader 里，不写进 remote URL（否则会留在 .git/config）
  auth="$(printf 'x-access-token:%s' "$token" | base64 | tr -d '\n')"
  git -C "$WORKDIR" \
    -c "http.https://$host/.extraheader=AUTHORIZATION: basic $auth" \
    push origin "HEAD:refs/heads/$current"
  log "已推送到 $current"
}

case "$(lower "$(input output_action)")" in
  none | "") log "output_action=none，不提交产物" ;;
  commit) commit_outputs ;;
  *) fail "output_action 取值无效：$(input output_action)（可选：none / commit）" ;;
esac
