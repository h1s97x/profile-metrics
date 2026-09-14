# Node ≥ 22.18 原生支持 TypeScript 类型剥离，无需构建步骤即可直接运行 .ts
FROM node:22-alpine

# ca-certificates is required to call https://api.cnb.cool
RUN apk add --no-cache ca-certificates

WORKDIR /app

COPY package.json package-lock.json ./
# npm ci 保证按 lock 精确安装，构建可复现
RUN npm ci --omit=dev --no-audit --no-fund

COPY src ./src

# 使用绝对路径，避免 CNB 插件系统覆盖工作目录后找不到模块
ENTRYPOINT ["node", "/app/src/index.ts"]
