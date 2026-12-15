# syntax=docker/dockerfile:1.7
# ============================================================================
# TripAtlas 应用镜像（server + web 同源托管）
#
# 【单容器自包含】一个镜像同时提供 UI（静态产物）与 API：
#   `docker compose up -d` → 浏览器打开 http://localhost:8080 就是完整产品，
#   零外部依赖（内嵌 SQLite + 数据卷）。前端不由独立 nginx 容器提供 ——
#   那会引入第二个端口与一套跨域白名单，与「一条命令起」的定位冲突。
#
# 【多阶段】builder 装依赖 + 编译（shared / server / web）；runtime 只带运行期依赖与产物。
# 【非 root 服务】entrypoint 以 root 启动，仅用于把挂载目录 chown 到 PUID/PGID，
#   随后立刻降权；服务进程（含首次生成密钥）始终以非 root 的 PUID/PGID 运行。
#   默认 PUID/PGID=1000:1000，即镜像里的 node 用户，与旧版行为一致。
# 【镜像内无明文密钥】所有密钥经运行时环境变量 / secrets 注入；
#   本文件**不得**出现 `ENV JWT_SECRET=...` 之类（镜像不得内置密钥）。
# 【共享包镜像内源码构建】`@tripatlas/shared` 在镜像内以**源码**方式安装并编译
#   —— workspace 依赖不能靠宿主机预装产物。
# 【镜像 tag】由 `.github/workflows/publish-image.yml` 发布：`latest`（跟随 main）+ `sha-<短sha>`；
#   打 `vX.Y.Z` tag 时另出语义化版本。`latest` 会漂移，**生产钉 `X.Y.Z` 或 `@sha256:` 摘要**。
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

# ④ Web 前端：同一镜像内构建，产物在 runtime 由 server 同源托管
#   【为什么打进同一个镜像】生产形态是**单容器 + 内嵌 SQLite**（零外部依赖、一条命令起）。
#   前端另起 nginx 容器会引入第二个端口和一套跨域白名单，与「一条命令起」直接冲突；
#   同源托管还能让浏览器请求不带 Origin，现有严格 CORS 白名单无需为自家前端开口子。
#   体积账：dist 去掉 sourcemap 后约 0.85MB，镜像预算（<300MB）绰绰有余。
#   【依赖层在前、源码层在后】改前端源码不会击穿 `npm ci` 的缓存。
# 构建期可注入的前端变量（**不是**运行期变量：Vite 会把它们编译进产物）。
# 地图凭证必须二选一（构建时校验，都没配或同时配置都会失败）：
#   高德：--build-arg VITE_AMAP_KEY=xxx --build-arg VITE_AMAP_SECURITY_CODE=yyy
#   腾讯：--build-arg VITE_TMAP_KEY=xxx
#   用法：docker build --build-arg VITE_AMAP_KEY=xxx --build-arg VITE_AMAP_SECURITY_CODE=yyy [--build-arg VITE_API_BASE_URL=zzz] .
#   或 compose：在 .env 里写对应 VITE_*，见 docker-compose.yml 的 build.args
#   VITE_API_BASE_URL 留空 = 同源（推荐），只有跨源部署才填绝对地址。
# 【为什么不写死默认值】key 属于凭证，写进 Dockerfile 就等于进了仓库；换环境还得改 Dockerfile。
ARG VITE_AMAP_KEY=""
ARG VITE_AMAP_SECURITY_CODE=""
ARG VITE_TMAP_KEY=""
ARG VITE_API_BASE_URL=""
ENV VITE_AMAP_KEY=$VITE_AMAP_KEY \
    VITE_AMAP_SECURITY_CODE=$VITE_AMAP_SECURITY_CODE \
    VITE_TMAP_KEY=$VITE_TMAP_KEY \
    VITE_API_BASE_URL=$VITE_API_BASE_URL

COPY apps/web/package.json         /build/apps/web/package.json
COPY apps/web/package-lock.json    /build/apps/web/package-lock.json
COPY apps/web/tsconfig.json        /build/apps/web/tsconfig.json
COPY apps/web/vite.config.ts       /build/apps/web/vite.config.ts
COPY apps/web/tailwind.config.ts   /build/apps/web/tailwind.config.ts
COPY apps/web/postcss.config.js    /build/apps/web/postcss.config.js
COPY apps/web/index.html           /build/apps/web/index.html
WORKDIR /build/apps/web
RUN npm ci --no-audit --no-fund
COPY apps/web/src/ /build/apps/web/src/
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
# Web 产物：由 server 同源托管（`/` 即 UI）。服务端按 `WEB_DIST_DIR` 或
#   `dist/middleware/../../../web/dist` 定位，即 /app/apps/web/dist —— 与这里的落点一致。
COPY --from=builder /build/apps/web/dist           /app/apps/web/dist

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY docker/backup.sh    /usr/local/bin/backup.sh
COPY docker/backup-sqlite.mjs /usr/local/bin/backup-sqlite.mjs
RUN set -e; \
    chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/backup.sh; \
    mkdir -p /app/data /app/data/uploads /app/backups; \
    chown -R node:node /app; \
    command -v setpriv >/dev/null 2>&1 || { echo "setpriv not found: need util-linux in runtime image" >&2; exit 1; }

# ★ 以 root 启动 entrypoint，由它 chown 挂载目录后降权到 PUID:PGID（默认 1000:1000）
# 【为什么不是 USER node】bind mount 的宿主机目录属主未必是 uid 1000（Unraid 上是 nobody:users）。
#   镜像内非 root 进程无法 chown 这类目录，只能由 entrypoint 短暂以 root 完成属主修正；
#   降权发生在等待数据库 / 迁移 / 生成密钥之前，服务进程始终是非 root。
# 【为什么不装 gosu】基础镜像 node:22-bookworm-slim 已自带 util-linux 的 setpriv，
#   用它降权即可，不必多装一个包、多一层镜像。
# 【注意】注释必须**单独占一行** —— Dockerfile 的行尾注释**不会**被剥离，
# 写成 `USER root   # 注释` 会让 Docker 把整串当成用户名。
USER root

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
