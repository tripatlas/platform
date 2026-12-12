# syntax=docker/dockerfile:1.7
# ============================================================================
# TripAtlas 服务端镜像（服务端镜像构建约定）
#
# 【多阶段】builder 装依赖 + 编译；runtime 只带运行期依赖与编译产物。
# 【非 root】runtime 以 `node` 用户运行（容器安全基线）。
# 【镜像内无明文密钥】所有密钥经运行时环境变量 / secrets 注入；
#   本文件**不得**出现 `ENV JWT_SECRET=...` 之类（镜像不得内置密钥）。
# 【共享包镜像内源码构建】`@tripatlas/shared` 在镜像内以**源码**方式安装并编译
#   —— workspace 依赖不能靠宿主机预装产物。
# 【镜像 tag】不可变语义化 tag（`v1.2.0`）+ commit SHA；**禁止用 `latest` 作为部署依据**。
#
# ★★★ COPY 的目标路径一律写**绝对路径** ★★★
#   COPY 的目标路径是相对**当前 WORKDIR** 解析的，不是相对仓库根。
#   上一步把 WORKDIR 切到 /build/packages/shared 之后，再写 `./apps/server/...`
#   就会把文件落到 /build/packages/shared/apps/server/ —— 后面 `npm ci` 在
#   /build/apps/server 里找不到 package-lock.json，直接报
#   "The `npm ci` command can only install with an existing package-lock.json"。
#   绝对路径是唯一能杜绝这类「静默落错位置」的写法。
# ============================================================================

# ─────────────────────────── builder ───────────────────────────
FROM node:22-bookworm-slim AS builder
WORKDIR /build

# ① 基础 tsconfig（共享包与服务端都继承它）
COPY tsconfig.base.json /build/tsconfig.base.json

# ② 共享包：先只拷清单（保证依赖层缓存不被源码变动击穿），再拷源码并**在镜像内编译**
COPY packages/shared/package.json        /build/packages/shared/package.json
COPY packages/shared/tsconfig.json        /build/packages/shared/tsconfig.json
COPY packages/shared/tsconfig.build.json  /build/packages/shared/tsconfig.build.json
WORKDIR /build/packages/shared
RUN npm install --no-audit --no-fund --ignore-scripts
COPY packages/shared/src/     /build/packages/shared/src/
COPY packages/shared/scripts/ /build/packages/shared/scripts/
COPY packages/shared/README.md /build/packages/shared/README.md
RUN npm run build

# ③ 服务端：先拷清单 + lock（`npm ci` 需要完整清单），再拷源码
COPY apps/server/package.json        /build/apps/server/package.json
COPY apps/server/package-lock.json   /build/apps/server/package-lock.json
COPY apps/server/tsconfig.json       /build/apps/server/tsconfig.json
COPY apps/server/tsconfig.build.json /build/apps/server/tsconfig.build.json
WORKDIR /build/apps/server
# `file:../../packages/shared` 的软链目标必须**已经存在**（镜像内以源码构建的规则 1）——
# 共享包已在上面构建到 /build/packages/shared，这里只需保证目录在位，
# 让下面 `npm ci` 建立的 `node_modules/@tripatlas/shared` 软链不悬空。
# 【不要写 `cp -r /build/packages/shared /build/packages/shared`】——
# 那是在把目录拷进它自己，cp 会直接报 "cannot copy a directory ... into itself" 而构建失败。
RUN mkdir -p /build/packages/shared
RUN npm ci --no-audit --no-fund
COPY apps/server/src/ /build/apps/server/src/
# 【不拷 test/ 与测试配置】镜像最小化：`.dockerignore` 已排除 `**/test` 与 `**/*.test.ts`，
#   且 `tsconfig.build.json` 只编译 `src/**` —— 测试与 vitest/eslint 配置对产物毫无贡献。
RUN npm run build

# ─────────────────────────── runtime ───────────────────────────
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

# 运行期依赖（仅生产依赖，不含 devDependencies）
COPY apps/server/package.json        /app/apps/server/package.json
COPY apps/server/package-lock.json   /app/apps/server/package-lock.json
COPY packages/shared/package.json    /app/packages/shared/package.json
WORKDIR /app/apps/server
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
# 【工作目录回到 /app】运行期依赖装在 /app/apps/server/node_modules，
#   而入口脚本与 CMD 用的是 **/app 相对路径**（apps/server/dist/...）。
#   若停在 /app/apps/server，路径会变成 /app/apps/server/apps/server/dist/... 而找不到模块。
#   Node 仍能从模块所在目录向上找到 /app/apps/server/node_modules ✓
WORKDIR /app

# 产物：共享包的 dist 必须与源码一起进镜像（软链不得悬空 —— 镜像内以源码构建的规则 1 / 规则 2）
COPY --from=builder /build/packages/shared/dist   /app/packages/shared/dist
COPY --from=builder /build/packages/shared/package.json /app/packages/shared/package.json
COPY --from=builder /build/apps/server/dist        /app/apps/server/dist
# 迁移脚本是 .sql —— tsc 不会搬运，需显式拷贝到 dist 旁边
COPY --from=builder /build/apps/server/src/db/migrations /app/apps/server/dist/db/migrations

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/backup.sh    /usr/local/bin/backup.sh
COPY docker/backup-sqlite.mjs /usr/local/bin/backup-sqlite.mjs
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/backup.sh \
 && mkdir -p /app/data /app/data/uploads /app/backups \
 && chown -R node:node /app

# ★ 非 root 运行（容器安全基线）
# 【注意】注释必须**单独占一行** —— Dockerfile 的行尾注释**不会**被剥离，
# 写成 `USER node   # 注释` 会让 Docker 把整串当成用户名，
# 容器启动时报 "unable to find user node   # 注释: no matching entries in passwd file"。
USER node

EXPOSE 8080

# 【为什么间隔写死 30s】`HEALTHCHECK` 的 `--interval` 等标志是在**解析期**按字面量
# 解析成 duration 的（不做变量展开）—— 写 `${HEALTHCHECK_INTERVAL:-30s}` 或
# `$HEALTHCHECK_INTERVAL` 都会报 "time: invalid duration" 而**构建失败**。
# 运行时的可配置间隔由 **compose 的 `healthcheck:` 块**接管（那里支持变量插值）；
# 这里的 30s 只是 `docker run` 裸跑（不经 compose）时的兜底。
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["node", "apps/server/dist/index.js"]
