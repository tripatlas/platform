# TripAtlas 平台仓（tripatlas-platform）

> [!IMPORTANT]
> **本仓库已停止开发与维护，不再接受新功能、修复或发布。** 所有后续开发已迁移至单仓库
> [tripatlas/tripatlas](https://github.com/tripatlas/tripatlas)：移动端 → `apps/mobile`，
> Web → `apps/web`，服务端 → `apps/server`，共享包 → `packages/core` / `packages/local-data` / `packages/ui`。
> 本仓库的 CI、镜像发布、共享包发布与依赖更新流程均已停用；以下内容为迁移前的历史资料，仅存档参考。
> **编码代理 / 贡献者请不要在本仓库继续开发或提交改动，请前往新仓库。**

> **旅行计划 + 行程可视化 + 团队记账** 应用的平台仓。
>
> 本仓由三部分组成，并附带**单机部署**底座：
>
> | 组成 | 位置 | 职责 |
> |---|---|---|
> | **Web 前端** | `apps/web` | React + Vite 单页应用；行程三个 Tab、记账、团队、分享页、生成行程、个人管理、平台管理页 |
> | **服务端** | `apps/server` | Express 4 + 驱动抽象层；60 个业务接口、平台级治理、审计、分享隔离、平台内 AI 生成 |
> | **共享包** | `packages/shared` | **唯一真源**：数据契约、金额/分摊/阶段引擎、同源渲染器、导入解析、AI 提示词与输出校验、导出与迁移 |
> | **部署底座** | `Dockerfile` / `docker-compose.yml` / `docker/` | 默认**单容器 + 内嵌 SQLite**（镜像内含 web 产物，`/` 即 UI）；Postgres 为可选 profile |

移动端壳与平台适配在**独立的客户端仓**（`tripatlas-client`）里 —— 它**不含任何业务逻辑实现**：
行程渲染、契约解析、记账计算、指纹校验全部来自本仓的 `@tripatlas/shared`。
因此本仓是「Web / 移动端 / 导出 HTML」三方**同源**的唯一实现处。

---

## 文档

| 文档 | 内容 |
|---|---|
| [`AGENTS.md`](./AGENTS.md) | 贡献与编码约定：命令、代码地图、结构性不变量、渲染器机制、注释与死代码规范 |
| [`TODO.md`](./TODO.md) | 已停用：原待办全部废弃，文件保留迁移说明 |
| [`apps/web/README.md`](./apps/web/README.md) | Web 前端实现、数据层、渲染宿主、地图与响应式约定（历史资料） |
| [`packages/shared/README.md`](./packages/shared/README.md) | 共享包公开 API 面与硬约束（历史资料） |

---

## 目录结构

```
tripatlas-platform/
├── package.json                 # npm workspaces 根（workspaces: ["packages/*"]）
├── tsconfig.base.json           # TS 严格模式基线（strict + noUncheckedIndexedAccess）
├── Dockerfile                   # 多阶段构建：shared / server / web 均镜像内构建（web 由 server 同源托管）
├── docker-compose.yml           # 默认单容器 + 内嵌 SQLite；`--profile postgres` 可选双容器
├── .env.example                 # 环境变量契约
├── docker/
│   ├── entrypoint.sh            # 容器启动：wait-for-db → migrate → server
│   ├── backup.sh                # 备份调度（VACUUM INTO 生成一致性副本）
│   └── backup-sqlite.mjs        # SQLite 一致性备份实现
├── .github/workflows/           # 历史 CI/发布配置（远端均已停用）
│   ├── ci.yml                   # 原 CI：类型检查 / 测试 / 构建 / Docker（已停用）
│   ├── publish-image.yml        # 原镜像发布（tag → ghcr.io，已停用）
│   └── publish-shared.yml       # 原共享包发布到 GitHub Packages（已停用）
├── apps/
│   ├── web/                     # Web 前端（Vite + React + TS）
│   │   ├── src/api/             # 按领域拆分的 API 客户端
│   │   ├── src/components/      # 组件层
│   │   ├── src/hooks/           # hooks 层
│   │   ├── src/pages/           # 页面层
│   │   ├── src/styles/          # 主题与全局样式
│   │   └── test/qa-web/         # 独立复核用例
│   └── server/                  # 服务端（Express 4 + 驱动抽象层）
│       ├── src/app.ts           # 应用装配（中间件链 → 路由分区 → 统一错误处理）
│       ├── src/config.ts        # 环境变量解析与校验
│       ├── src/db/              # 连接工厂 / 驱动抽象层 / 迁移执行器 / 迁移脚本
│       ├── src/lib/             # 能力矩阵、审计、错误码、加密、幂等、异步错误传递
│       ├── src/middleware/      # 鉴权、RBAC、超管守卫、校验、限流、错误处理
│       ├── src/modules/         # 业务模块（auth / plans / itinerary / drafts / ai /
│       │                        #   expenses / members / share / receipts / sync / admin）
│       └── test/                # Vitest 用例（契约 / 审计 / 隔离 / 分享 DTO / 超管）
└── packages/shared/             # @tripatlas/shared —— 唯一真源
    ├── src/
    │   ├── types/               # 行程域 / 记账域类型（两个分离的数据域）
    │   ├── constants/           # 全部枚举常量与合法性判定
    │   ├── contract/            # 契约版本、数据区标记、骨架指纹、TemplateMeta
    │   ├── styles/              # 样式令牌（受保护配色契约 + L3 覆盖）
    │   ├── money/               # 金额引擎（整数、.5 取偶、不可二次相乘）
    │   ├── split/               # 分摊与结算（余数确定性、最少转账、双人均）
    │   ├── phase/               # 住宿基地与阶段推导、账单阶段归属
    │   ├── budget/              # 预算估算汇总（与实际支出完全隔离）
    │   ├── renderer/            # 同源渲染器（App / 导出 HTML 共用同一份实现）
    │   ├── parser/              # 导入解析器（三通道、7 维校验、L0–L3）
    │   ├── export/              # 契约包 HTML 导出
    │   ├── ai/                  # 平台内生成：协议枚举、提示词、输出校验
    │   └── __fixtures__/        # 参考样例回归基线
    ├── test/                    # Vitest 用例（模块级 + qa/ 回归基线组）
    └── scripts/               # 运行时脚本生成与回归基线检查
```

---

## 常用命令

> 根 `package.json` 的 workspaces 只覆盖 `packages/*`，
> 因此 **`apps/web` 与 `apps/server` 需要在自己的目录里执行**。

### 全仓（共享包）

```bash
npm install          # 安装依赖（根 workspaces：packages/*）
npm run typecheck    # 共享包类型检查
npm test             # 共享包测试
npm run build        # 产出 packages/shared/dist（ESM + .d.ts）
```

### 服务端（`apps/server`）

```bash
cd apps/server
npm install
npm run typecheck    # tsc --noEmit
npm run lint         # ESLint（含结构性禁令规则）
npm test             # Vitest
npm run build        # tsc → dist/
npm run migrate      # 执行数据库迁移
npm start            # node dist/index.js
```

### Web 前端（`apps/web`）

```bash
cd apps/web
npm install
npm run dev          # Vite 开发服务器
npm run typecheck
npm test
npm run build        # 类型检查 + vite build
```

## 环境变量（完整清单）

> 分两类，**互不通用**：
> - **构建期**（`VITE_*`）：打进前端产物，改完要重新 `npm run build`；
> - **运行期**（服务端 `.env`）：进程启动时读取，改完重启容器即可。

### Web 前端（构建期，`apps/web`）

| 变量 | 默认 | 说明 |
|---|---|---|
| `VITE_API_BASE_URL` | 空 | 留空 = 用 `window.location.origin` 当 API 基地址（同源托管，推荐）。填绝对地址（如 `http://localhost:8080`）走跨源，服务端需把前端来源写进 `CORS_ORIGINS`。**不要把生产构建写成 `http://localhost:8080`**。 |
| `VITE_AMAP_KEY` | 必填二选一 | 高德 JS API 2.0 的浏览器端 key（**公开凭证**，会出现在 `script?key=` 里，前端藏不住）。与 `VITE_TMAP_KEY` **必须且只能配置一个**。 |
| `VITE_AMAP_SECURITY_CODE` | 空 | 高德**安全密钥**（jscode）。2021-12-02 之后申请的 key **必须**配套，否则控制台报 `INVALID_USER_SCODE`、地图出不来。留空则按「明文方式」不设置（老 key 可用）。 |
| `VITE_TMAP_KEY` | 必填二选一 | 腾讯地图 JS API GL 的浏览器端 key（**公开凭证**，会出现在 `script?key=` 里）。与 `VITE_AMAP_KEY` **必须且只能配置一个**。 |

> **地图凭证是构建期必填项（高德 / 腾讯二选一）**：`apps/web/vite.config.ts` 在 dev / build
> 配置阶段校验，两个都没配或同时配置都会**直接失败**（测试模式跳过校验，用例自己注入 env）。
>
> **为什么在线底图一定要凭证？** 不是本项目加的锁：
> - 高德 JS API 2.0 **必须**带 key，无 key 直接鉴权失败（白屏）；
> - 腾讯 GL `gljs?v=1.exp` 能拉到瓦片，但没凭证会在图上盖一层
>   「当前产品鉴权失败」水印 —— 比没有底图更糟；
> - 参考模板（`docs/*.html`）里看着「免 key 就能看图」，是因为它跑在**带地图代理的
>   预览环境**里（页面顶部注入了 `window._TMapSecurityConfig.serviceHost`），
>   换个环境就失效。
>
> 运行期若 SDK 加载失败 / 超时 / 初始化异常，仍会降级为**自带示意图**（纯 SVG 公开瓦片 + 点线，离线可用、不白屏）。
>
> **本地配置**：复制 `apps/web/.env.example` 为 `.env.local`（已被 gitignore），二选一填写：
> - 高德：`VITE_AMAP_KEY` + `VITE_AMAP_SECURITY_CODE`（2021-12-02 后申请的 key 必须配套 jscode）
> - 腾讯：`VITE_TMAP_KEY`
> **不要**把 key 写进源码常量 —— 那样换环境要改代码、会进 git 历史、别人也没法用自己的 key。
>
> **用 Docker 部署时注意**：镜像是**在镜像内构建前端**的，`apps/web/.env.local` 进不了镜像。
> 把所选供应商的变量写进仓库根 `.env`（compose 会作为 `build.args` 传进去），或直接：
> `docker build --build-arg VITE_AMAP_KEY=... --build-arg VITE_AMAP_SECURITY_CODE=... .`
> 或 `docker build --build-arg VITE_TMAP_KEY=... .`。

### 服务端（运行期，仓库根 `.env`）

完整注释见 [`.env.example`](./.env.example)。**全部可留空启动**，下面只列作用与默认值。

| 变量 | 默认 | 说明 |
|---|---|---|
| `NODE_ENV` | `production` | 运行环境 |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | 监听地址 |
| `DATABASE_URL` | `file:/app/data/trip.db` | SQLite 路径；`postgres` profile 下由 compose 注入 PG 连接串 |
| `DB_POOL_MAX` / `DB_SSL` | `10` / `false` | 连接池与 SSL（仅 PG 形态有效） |
| `JWT_SECRET` / `SECRET_KEY` | 空 | 留空 = 首次启动自动生成并持久化到数据卷（`data/secrets/`，0600）。显式值短于 32 字节会**启动失败** |
| `REQUIRE_EXPLICIT_SECRETS` | `false` | `true` = 只接受环境变量注入，缺失即启动失败 |
| `DATA_DIR` / `BACKUP_DIR` | `/app/data` / `/app/backups` | 数据与备份目录 |
| `PUID` / `PGID` | `1000` / `1000` | 运行服务的 UID/GID。bind mount 到不归 uid 1000 的宿主机目录时设为该目录属主（Unraid / 群晖常用 `99:100`）：entrypoint 会先 chown 挂载目录再降权，无需宿主机手动 chown |
| `WEB_DIST_DIR` | 自动推导 | 前端产物目录；缺省会按自身位置推导到 `apps/web/dist`，目录不存在则以纯 API 形态运行 |
| `AMAP_KEY` / `AMAP_SECURITY_CODE` / `AMAP_PROXY_ENABLED` | 空 / 空 / `false` | **预留，尚未实现**：计划做高德「代理服务器」模式（前端只设 `_AMapSecurityConfig.serviceHost`，服务端转发并追加 jscode，安全密钥不进前端产物）。⚠️ 该模式**仍需前端 script 带 key**，代理只能藏 jscode。未实现前填了不生效。 |
| `SUPERADMIN_EMAILS` / `SEED_SUPERADMIN_EMAIL` | 空 | 超管白名单（逗号分隔），启动时幂等授予；为空则**不产生任何超管** |
| `DEFAULT_ADMIN` / `DEFAULT_PASSWORD` | 空 | 默认管理员账号，两者必须同时给 |
| `CORS_ORIGINS` | 空 | 允许的跨源来源（逗号分隔）；同源托管不需要 |
| `TRUST_PROXY` / `TRUSTED_PROXY_COUNT` | `false` / `0` | 反向代理下的真实 IP 解析 |
| `LOG_LEVEL` / `LOG_FORMAT` | `info` / `json` | 日志级别与格式 |
| `RATE_LIMIT_ENABLED` | `true` | 限流开关 |
| `BACKUP_ENABLED` / `BACKUP_CRON` / `BACKUP_RETENTION_DAYS` | `true` / `0 3 * * *` / `7` | 自动备份 |
| `AUDIT_RETENTION_DAYS` | `365` | 审计日志保留天数 |
| `HEALTHCHECK_INTERVAL` | `30s` | 健康检查间隔 |
| `IMAGE_TAG` / `HOST_PORT` / `HOST_PORT_PG` | `dev` / `8080` / `8081` | compose 用：镜像标签与端口映射 |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `trip` / 空 / `trip` | compose `postgres` profile 用 |

## 部署底座

#### 方式一：`docker compose`（推荐）

```bash
docker compose up -d        # 默认：单容器 server + 内嵌 SQLite + 数据卷
open http://localhost:8080  # ★ 打开就是完整产品（UI 由同一镜像同源托管）
docker compose logs -f server
curl http://localhost:8080/healthz    # 存活探针（不查依赖）
curl http://localhost:8080/readyz     # 就绪探针（DB 连通 + 迁移完成）
```

**不需要为服务端密钥先建 `.env`**：`JWT_SECRET` / `SECRET_KEY` 留空时，服务端首次启动会自动生成
64 字节随机密钥并**持久化到数据卷**（`data/secrets/`，权限 `0600`），重启沿用同一份，
登录态不会掉。想自己管密钥（KMS / secrets manager）就照 `.env.example` 显式填；
要「密钥只能外部注入、缺失即启动失败」，再加 `REQUIRE_EXPLICIT_SECRETS=true`。

> **但自建镜像 / `docker compose up --build` 必须先配地图凭证**：前端在镜像内构建，
> `vite.config.ts` 强制要求高德（`VITE_AMAP_KEY` + `VITE_AMAP_SECURITY_CODE`）或腾讯（`VITE_TMAP_KEY`）
> 二选一；写进仓库根 `.env`（compose 作为 build args 传入）或 `docker build --build-arg ...`。
> 一个都不配或同时配都会让构建失败。

**默认管理员账号**（可选，自托管推荐）：两个变量必须同时给，启动时幂等创建 / 校正。

```bash
DEFAULT_ADMIN=admin@example.com DEFAULT_PASSWORD='换成你自己的口令' docker compose up -d
# 或写进 .env 后再 up -d
```

- 账号不存在 → 创建并授予超级管理员；已存在 → 补授超管，口令与环境变量不一致时**同步口令**（旧会话立即失效）。
- 口令至少 8 位；只给其中一个变量会**启动失败**（半截配置不留到运行时）。
- 被封禁的默认管理员**不会**因重启自动解封（封禁是治理动作，需由其它超管处理）。
- 登录页已内置**注册**入口：新注册账号一律普通用户，超管只能由 `DEFAULT_ADMIN` / `SUPERADMIN_EMAILS` / 平台治理页授予。

#### 方式二：`docker run`（不用 compose 文件）

```bash
# ① 建两个具名卷：数据（含库 / 票据 / 自动生成的密钥）与备份
docker volume create tripatlas-data
docker volume create tripatlas-backups

# ② 一条命令起（镜像内已含 ENTRYPOINT：等库 → 跑迁移 → 起服务）
docker run -d --name tripatlas \
  -p 8080:8080 \
  -v tripatlas-data:/app/data \
  -v tripatlas-backups:/app/backups \
  --restart unless-stopped \
  ghcr.io/tripatlas/platform:latest

# ③ 看日志 / 探活 / 打开
docker logs -f tripatlas
curl -fsS http://localhost:8080/readyz
open http://localhost:8080
```

等价的手工变量（一般不必写，默认值已是这个形态）：

```bash
docker run -d --name tripatlas \
  -p 8080:8080 \
  -e NODE_ENV=production \
  -e DATA_DIR=/app/data \
  -e DATABASE_URL=file:/app/data/trip.db \
  -v tripatlas-data:/app/data \
  -v tripatlas-backups:/app/backups \
  --restart unless-stopped \
  ghcr.io/tripatlas/platform:latest
```

要直接得到可登录的管理员（省掉「先注册再改库」）：

```bash
docker run -d --name tripatlas \
  -p 8080:8080 \
  -e DEFAULT_ADMIN=admin@example.com \
  -e DEFAULT_PASSWORD='换成你自己的口令' \
  -v tripatlas-data:/app/data \
  -v tripatlas-backups:/app/backups \
  --restart unless-stopped \
  ghcr.io/tripatlas/platform:latest
```

> `DEFAULT_ADMIN` / `DEFAULT_PASSWORD` 是**启动期种子**：每次启动按环境变量校正账号
> （创建 / 补授超管 / 同步口令）。改口令后重启即生效，该账号的旧会话会立即失效；
> 想停用这个机制，把两个变量都去掉再重启即可（已创建的账号不会因此被删除）。

> **`docker run` 的三个坑**
> 1. **必须挂 `/app/data`**：不挂卷 → 容器一删库和密钥一起没；且容器重建后会**重新生成密钥**，
>    所有人被强制重新登录。
> 2. **bind mount 到 NAS 共享目录时设 `PUID` / `PGID`**：镜像服务进程以非 root 运行，
>    Unraid 的 `appdata` 通常归 `nobody:users`（99:100），不设就会在首次生成密钥时 `EACCES`。
>    设成宿主机目录的属主即可（见下方示例），**不需要**在宿主机手动 `chown`。
>    具名卷（`tripdata` / `tripbackups`）无需设置，默认 `1000:1000` 就是正确值。
> 3. **不要 `-e JWT_SECRET=` 传空值以外的半截值**：显式值短于 32 字节会直接启动失败
>    （这是有意的 —— 显式给错值不该被静默替换成随机值）。
>
> 换卷 = 换密钥 = 所有人重新登录；备份时把 `data/secrets/` 和库一起备份。

**NAS / Unraid bind mount 示例**（把宿主机目录直接挂进来，不用具名卷）：

```bash
docker run -d --name tripatlas \
  -p 8080:8080 \
  -e PUID=99 -e PGID=100 \
  -e DEFAULT_ADMIN=admin@example.com \
  -e DEFAULT_PASSWORD='换成你自己的口令' \
  -v /mnt/user/appdata/tripatlas/data:/app/data \
  -v /mnt/user/appdata/tripatlas/backups:/app/backups \
  --restart unless-stopped \
  ghcr.io/tripatlas/platform:0.2.5
```

> entrypoint 以 root 启动，仅把 `/app/data` 与 `/app/backups` 两个挂载目录 `chown` 到
> `PUID:PGID`，随后**立即降权**；等库、迁移、生成密钥、服务进程全部在目标非 root 用户下运行。
> 显式 `PUID=0 PGID=0` 会让服务以 root 运行（启动日志会告警），一般不要这么做。

#### 镜像从哪来、用哪个 tag（历史说明）

> 以下发布与镜像流程已随本仓库停止维护而停用：不再从本仓库推送新镜像、共享包或客户端 Release；
> 部署与发布请以新仓库 [tripatlas/tripatlas](https://github.com/tripatlas/tripatlas) 为准。

| 你看到的 tag | 什么时候产生 | 是否可变 |
|---|---|---|
| `latest` | 每次 push `main` 成功发布 | **会变**（= main 最新一次成功构建） |
| `sha-<短sha>` | 同上，钉到具体提交 | 不变 |
| `X.Y.Z` / `X.Y` | 打 `vX.Y.Z` tag 时 | 不变（发布依据） |
| `@sha256:...` | 任何 tag 的摘要 | 不变（最严） |

原发布由 `.github/workflows/publish-image.yml` 完成（`ci.yml` 只构建、不推送）；相关旧工作流均已停用。
示例里用 `latest` 是为了「复制就能跑」；**生产请钉 `X.Y.Z` 或摘要** —— `latest` 会随 main 漂移。

**历史 tag 命名空间（三类发布互不串台，均已停用）**：

| tag 形如 | 仓库 | 触发 | 产物 |
|---|---|---|---|
| `vX.Y.Z` | 本仓 | `publish-image.yml` | `ghcr.io/tripatlas/platform:X.Y.Z`（镜像） |
| `shared-vX.Y.Z` | 本仓 | `publish-shared.yml` | `@tripatlas/shared@X.Y.Z`（npm 包） |
| `vX.Y.Z` | `tripatlas/client` | `publish-release.yml` | 客户端 Release + APK |

三者前缀互斥或分仓；原每条发布链都会先校验 **tag 版本 == 对应 package.json 版本**，
不一致直接失败，避免「打错 tag 发出错版本」（以上旧发布链均已停用）。原共享包发布使用仓库 secret
`NPM_PUBLISH_TOKEN`（需 `write:packages`）—— 本组织的 Actions `GITHUB_TOKEN` 写包会被拒。

> **包是私有的**：直接 `docker pull` 会 `denied`。先登录一次：
> `docker login ghcr.io -u <你的 GitHub 用户名>`，密码填带 `read:packages` 的 PAT。
> 不想登录也行 —— 用上面的 `docker compose up -d`，它在本地构建镜像，不依赖 registry。

> **镜像是「应用镜像」，不是「服务端镜像」**：`apps/web` 在同一次多阶段构建里产出，
> 产物随镜像分发，由 server 在 `/` 同源托管 —— 所以一条命令起的是**完整产品**（UI + API），
> 不需要额外的 nginx / CDN / 跨域配置。API 与静态资源同源，`CORS_ORIGINS` 可留空。
>
> 若只要 API（不要 UI），可自行构建一个不含 `apps/web/dist` 的镜像：服务端会记一条
> `web.dist_missing` 警告后以纯 API 形态正常启动，不会因此起不来。
>
> **限制**：同源托管假定部署在**根路径**（`https://host/`）。挂到子路径（`https://host/trip/`）
> 需同时改 Vite `base` 与 API base，不在当前支持范围内。

需要 Postgres 时（**同一份 compose，不维护第二套编排**）：

```bash
docker compose --profile postgres up -d server-postgres db
```

### 核对回归基线

```bash
cd packages/shared
node scripts/render-baseline.mjs
```

参考样例以当前契约的 `TripData` 存放在 `packages/shared/src/__fixtures__/reference-sample.json`，渲染基线由脚本直接读取该 fixture 产出 sha256 与字节数，再同步到 shared 与 web 的基线测试常量。

### 平台内 AI 生成

- **入口**：顶栏「生成行程」默认打开「平台内生成」，另一页签「交给外部 AI」按 MCP 状态提供「MCP 直接生成」（已开启且有令牌时默认）与「HTML 模板包」两条路径；空行程页提供带入当前计划的「去生成行程」入口（有写权限时另给导入页文字链接）。个人配置在「个人管理」（`/account`，点顶栏用户名进入），平台全局配置在「平台管理 → AI 配置」（仅超管）。
- **协议**：`openai_chat`（OpenAI 兼容 Chat Completions，覆盖 DeepSeek / 通义千问兼容模式 / Kimi / 智谱 / OpenRouter 等）、`anthropic_messages`、`gemini_generate`。协议适配与出站安全边界在 `apps/server/src/modules/ai/providers.ts` / `safeHttp.ts`。
- **Key**：只写不读。密文用现有 `SECRET_KEY` 派生密钥 + 作用域 AAD（`user_ai:<userId>` / `platform_ai`）加密，响应只返回末四位提示，审计不写 Key。**更换或丢失 `SECRET_KEY`（含换数据卷）会让已保存的 AI Key 无法解密，需要用户 / 管理员重新填写**；不会静默清空旧配置。
- **出站限制**：Base URL 只允许公网 HTTPS；解析后的所有地址都必须是公网 IP，内网 / 回环 / 链路本地 / 保留段拒绝，连接钉住已校验地址且不跟随重定向。首期不支持本机 / 内网 Ollama、vLLM 或原生 Azure / Bedrock / Vertex 鉴权。
- **来源与配额**：个人配置与平台配置各一套；个人生成失败不会静默改用平台额度。平台来源默认关闭，开启后对所有有 `itinerary:write`（编辑行程）能力的用户开放；每人每日次数与每人并发上限由超管配置（默认 10 次 / 1 并发，UTC 日切分，提交即计入）。同一来源同一用户同时只跑一个任务（平台来源受其并发上限控制）。
- **生成流程**：提交只返回任务（`client_mutation_id` 幂等防重复扣调用），服务端进程内执行器异步调用模型；成功 → 共享包校验输出 → 创建待审草稿（`source_channel = 'platform_ai'`），**不写行程真源**。空计划的草稿 `base_version_no = 0`，按首版独立验收、不做对比，采纳后才落成 v1。任务支持取消，失败 / 取消不产生草稿；服务重启时运行中的任务标记失败，排队任务继续。
- **和 AI 改（平台 AI 整份改写）**：行程页「和 AI 改」抽屉提供「平台 AI 改写」模式：基于当前生效版本（`mode = 'edit'` + `base_version_no`）整份改写并进入草稿评审；局部范围（某一天 / 交通 / 住宿 / 预算 / 只要样式）暂不支持，界面置灰。改写成功只生成待审草稿，计划资料、账单与旧版本不受影响。
- **发给模型的数据**：创建模式仅发送计划资料；改写模式还会发送当前版本行程内容（不含账单与成员隐私），以及用户补充要求；不含账单、结算、成员邮箱或账号。模型只输出行程数据 JSON，不输出 HTML / CSS；缺 `crs` 的坐标会被移除并记入草稿提示，WGS-84 在入口统一纠偏为 GCJ-02。

### 外部 AI 接入与 MCP

- **入口**：行程页「和 AI 改」抽屉的「外部 AI 接入」页签与「场景卡 + 修改要求」共用输入；MCP 已开启时提供「MCP 直连（推荐）/ 材料包（手动导回）」渠道选择，并默认选中 MCP。MCP 通道展示连接状态、复制配置与带入场景与修改要求的使用提示词；材料包通道保留单文件 HTML 任务包（默认精简数据区，开场白携带补充要求）、只读文本与只读链接。生成行程页 `/templates` 的「交给外部 AI」同样支持 MCP 从零生成与 HTML 模板包切换，HTML 模板包为「① 提示词 / ② HTML 模板 / ③ 导回行程」，按当前所选计划的写权限提供跳转导入页的入口；有待审草稿时行程页顶部展示「待审草稿」入口。
- **草稿评审**：首版草稿（`base_version_no = 0`）不生成对比，评审页只展示完整行程、需确认事项与「采纳为首版」；更新草稿由服务端返回结构化 `diff`（原值 → 新值，覆盖每天标题 / 时段 / 餐食 / 备注 / 地点 / 交通以及预算、住宿、提醒、口碑等），评审页左侧为改动清单、右侧为同源预览（改后 / 改前切换、点击改动条目定位并持续高亮对应行程日），底部固定操作栏；存在版本冲突时返回 `conflict_diff`，可切换「和基准版本比 / 和当前版本比（看会覆盖什么）」。打回区分「只复制回话」（不改变草稿状态）与「打回并复制回话」。
- **MCP 管理开关**：超管在「平台管理 → MCP 接入」配置是否开启、对外公开地址与每用户每分钟调用上限；配置保存在数据库（`platform_mcp_config`），所有变更写审计。关闭时 `/api/mcp` 返回 503。
- **用户令牌与计划权限**：每个用户在「个人管理 → MCP 接入」生成 / 重置 / 吊销自己的连接令牌（密文落库，公开端点通过 `Authorization: Bearer <token>` 认证）；支持 `/account#mcp` 直接定位，外部 AI 接入页缺令牌时可一键生成令牌并复制配置。令牌不绑定单一计划，工具调用按目标 `plan_id` 校验成员关系：`list_trips` 只列可访问计划、`get_trip` 需要 `itinerary:read`、`create_draft` 需要 `itinerary:write`。`get_trip` 在计划有生效版本时返回当前版本；空计划时返回计划基础信息（`plan`）、TripData 写作规范（`guide`）与空骨架（`skeleton`）供从零生成首版草稿。`create_draft` 校验完整行程结构，更新场景天数与当前版本一致、首版场景天数与计划一致，并返回 `diff_summary` / `diff` / `review_path`；`check_draft` 返回状态、`conflict`、`diff_summary`、`diff`、`conflict_diff` 与 `review_path`。工具永不暴露采纳 / 打回。
- **旧环境变量移除**：`MCP_TOKEN` / `MCP_PLAN_ID` / `MCP_PUBLIC_BASE_URL` 不再使用；需要发布环境配置时请在平台管理页设置公开地址。

---

## 核心口径

以下口径是 Web 前端、服务端、共享包与导出 HTML **共同遵守**的唯一标准。
本节是仓库内**唯一可核对的来源** —— 各包注释中的「核心口径」「回归基线」指向均指回这里。

| 主题 | 口径 |
|---|---|
| 货币 | 一律**整数金额**，禁止浮点金额。账单域用**分**，预算域用**元** |
| 均价 | `avg = (low + high) / 2`，四舍五入，**恰为 .5 时取偶** |
| 人均 | 合计 ÷ 出行人数（参考样例 ÷3） |
| 不可二次相乘 | 「×人数」只在**录入时**发生一次（`money.computeTotal`），汇总时绝不二次乘 |
| 均分余数 | 按成员列表**固定顺序**依次 +1 分，保证 Σ 份额 === 总额、结果可复现 |
| 双人均 | 团队人均（团队总额 ÷ N）与分摊口径人均（Σ 每人份额 ÷ N）**两个值都要算** |
| 预算 vs 实际 | 预算估算（行程域）与实际支出（记账域）**绝不合并** |
| 阶段 | 由住宿基地自动推导；**跨阶段日归前一阶段**并打标；账单可手动覆盖（`phase_auto=false`） |
| 配色契约 | **8 项**受保护色值：`--air=#2563eb` `--road=#0f766e` `--city=#b45309` `--walk=#64748b` `--within=#7c3aed` `--accent=#0f766e` `--soft=#e8f3f1` `--warn=#fff7ed` —— App 与导出 HTML 必须一致 |
| 同源渲染 | 渲染**只有一份实现**，同时被「App 内渲染」与「导出 HTML」使用；当前 `renderer_version = 1.5`（时间轴节点行 + 费用预算明细 / 分类条形汇总；账单并入预算明细展示） |
| 导航与入口 | 计划详情一级 Tab 为 **行程 / 记账 / 团队**；「编辑行程」在吸顶头部日期筛选下方 `#trip-actions` 槽位（随行程子 Tab 显示/隐藏，滚到晚上节点也能就地切换编辑），「和 AI 改」在页头「导入」旁；行程子 Tab 提供节点级「记一笔」与三级小计；`/plans/:id` 与 `/plans/:id/live` 均重定向到 `/itinerary` |
| 行程筛选 | 行程子 Tab 只有「日期」筛选（无方式 / 图例），首项统一为「全部」（费用日期 / 类型首项同为「全部」）；总览与提醒不显示任何筛选行；交通段与景点按共享 `live.planDayNodes()` 归入所属时段，判不出时落入「当天其他」；费用子 Tab 的「日期 × 类型」取交集（类型为 8 个统一费用类别），同时作用于预算明细与账单，空交集显示空态与 0，不回落全量；景点整张卡片、交通整张卡片都是地图入口（选中态 + 键盘可达） |
| 费用类别与关联 | 预算与账单共用 `CostCategory`（城际交通 / 住宿 / 当地交通 / 门票 / 餐饮 / 购物 / 娱乐 / 其他）。预算项带必填唯一 `id` 与 `node_key`（绑定当天行程节点，如 `d2-spot-manting` / `d2-meal-lunch` / `d2-seg-seg-2-1`），按节点拆分并按当天时间轴排序；账单用可选 `budget_item_id` / `node_key` 显式关联，备注只保存用户文本。有效归属统一由 `live.resolveExpenseAttribution()` 决定：有预算项 → 以预算项的类别 + 绑定节点为准；否则按账单自身 `node_key` + 类别；节点小计还要求有效类别匹配节点默认类别（改分类 / 改预算后账单从原节点移走） |
| 账单并入费用明细 | 仅 Web 登录态由宿主注入 `CostActuals`（逐笔 `entries`，**不进 `TripData` / 导出 / 分享**）；金额全程整数**分**、展示走 `formatCents`。费用明细按天（D1→D9）列出预算项，预算行按节点时间（`planDayNodes`）排序，未绑定节点排当天最后；关联账单内嵌在对应预算行下，账单按 `occurred_on` 升序、同日按创建时间（`created_at`）升序即记账先后；未关联预算 / 预算失效 / 购物娱乐等其他账单列在当天「当天其他记账」（同口径排序）；日期不命中行程日的列在末尾「其他日期记账」（带原日期）；有账单时提供「隐藏未记账（N）」开关，只筛明细列表，概览 / 分类汇总不变 |
| 地图文案 | 用户可见只有「地图」「示意图」两档；失败统一「在线地图暂不可用，显示示意图」；不出现凭证 / 密钥 / 瓦片 / 坐标系统 / 供应商 / SDK 等技术词（只允许在注释、README、`.env` 与工程日志里） |
| 响应式 | 全站断点只有 `768px` / `420px` 两档（375px 是硬指标）；页面栅格走 `.ta-grid2` / `.ta-pair` / `.ta-grid-auto`，不写内联固定 `gridTemplateColumns`；表格统一包 `.ta-tablewrap` 横向滚动；`jsdom` 只做结构机检，真溢出需在 375/390/768/1024/1440 五档真浏览器复核 |
| 导入 | 只覆盖**行程域**，账单永不被导入影响；AI 草稿采纳是整份行程生成新版本，计划资料与旧版本保留 |
| 平台内 AI | 模型只产出 `TripData` 数据块，校验后落**待审草稿**，采纳才生效；提示词不含账目与成员身份；个人 / 平台来源不静默回退；Key 加密且只写不读 |
| MCP | 公开端点 `/api/mcp` 使用用户级连接令牌；仅读取与提交草稿，不暴露采纳 / 打回；按计划的 `itinerary:read` / `itinerary:write` 校验权限，审计记录真实用户 |

---

## 回归基线（参考样例《合成样例》，完全虚构的合成数据）

本节是解析、渲染、地图、费用汇总的**回归基线**与对拍标准，也是共享包 `test/qa/` 的断言来源。

- 38 条预算项：节俭 **¥14,180** / 舒适 **¥24,520** / 均价 **¥19,350** / 人均 **¥6,450**（÷3）
- 分类别：城际交通 6600/11000、住宿 3080/6360、当地交通 1320/2030、门票 700/1090、餐饮 2480/4040
- 行程：9 天 8 晚 / 32 地点 / 38 交通段 / 27 条餐食 / 30 条公交明细
- 阶段：云岭 4 晚（D1–D5）、白露 3 晚（D5–D8）、霜溪 1 晚（D8–D9）；D5、D8 为跨阶段日

---

## 服务端接口一览

服务端对外提供 **60 个业务接口**（加平台内 AI 与 MCP 接入的 17 个接口），
另有 **3 个超管禁止项拒绝端点**（命中默认禁止项时返回 403 并强制留痕）
与 **3 个健康检查端点**，合计 **71 条路由**。

| 域 | 接口 | 接口数 |
|---|---|---|
| 认证 | 注册 / 登录 / 登出 / `GET /api/me` | 4 |
| 计划 | 列表 / 创建 / 详情 / 更新 / 软删除 / 恢复 | 6 |
| 行程 | 读取 / 版本详情 / 新建版本 / 激活 / 删除 / 阶段覆盖 | 6 |
| 记账 | 列表 / 新建 / 编辑 / 软删除 / 恢复 / 汇总 / 结算 / 我的账目 | 8 |
| 成员 | 成员列表 / 邀请 / 接受邀请 / 改角色 / 移除 / 转移所有权 | 6 |
| 分享 | 创建链接 / 列表 / 撤销 / 匿名公开读取 | 4 |
| 同步 | push / pull（见下） | 2 |
| 票据 | 上传 / 读取 | 2 |
| 平台治理 | 计划列表 / 用户列表 / 审计列表 / 封禁 / 解封 / 重置口令 / 授予超管 / 回收超管 / 计划详情 / 治理标记 | 10 |
| 平台内 AI 与 MCP | 个人 AI 配置读取 / 保存 / 清除 / 连通测试（4）；平台 AI 配置读取 / 保存 / 清除 / 连通测试（4）；生成选项 / 提交任务 / 查询任务 / 取消任务（4）；个人 MCP 访问状态 / 生成令牌 / 吊销令牌（3）；平台 MCP 配置读取 / 保存（2） | 17 |
| 超管禁止项 | 改他人账单金额 / 代他人支付 / 删他人分享链接（**只拒绝并留痕**） | 3 |
| 健康检查 | `GET /api/health`、`GET /healthz`、`GET /readyz` | 3 |

**权限模型**：计划级能力以语义字符串定义在 `@tripatlas/shared/permissions`（如 `itinerary:write`、`expense:create`、`settlement:view`），服务端与 Web 共用同一矩阵；计划级角色与平台超管正交。

**同步协议**：`POST /api/sync/push` 的响应只有逐条 `results`（幂等键 `client_mutation_id`，每条变更与幂等记录在同一事务提交）；`GET /api/sync/pull?since=<cursor>&plan_id=<id>` 返回 `changes` 与不透明的 v2 复合游标（按 `updated_at`、`id`、实体顺序分页，同毫秒多条变更不会漏拉）。无法识别或旧格式游标按空游标处理并从头完整拉取；`plan_id` 同时过滤计划与账单。

**Web 主要入口**：`/invite/:token` 成员邀请接受页（未登录先登录并保留完整回跳地址）；记账页每笔账单可打开票据对话框（上传、预览、下载，单张 ≤5MB、最多 3 张）；平台管理计划列表可进入 `/admin/plans/:planId` 只读详情页；行程页「和 AI 改」支持平台 AI 整份改写与外部 AI（MCP 直连 / HTML 任务包 / 只读文本与链接），生成行程页「交给外部 AI」支持 MCP 从零生成与 HTML 模板包，草稿评审页首版只做验收、更新按结构化差异展示改动清单与同源预览，平台管理提供「MCP 接入」配置页（`/admin?tab=mcp` 直达）。

接口的权限、幂等语义与错误码映射由服务端**强制**，前端隐藏只是体验优化。
`DELETE /api/admin/audit-logs/:id` **不存在**（审计只增不改、不可删除）。

三条不可让步的结构性约束（均由**工具层**强制，而非靠自觉）：

1. **分享物理隔离** —— `src/modules/share/**` 不得 import 记账域 / 成员域仓储；
   ESLint `no-restricted-imports` + 一条断言依赖图闭包的测试共同守住。
2. **权限分层正交** —— 平台级角色（`users.platform_role`）与计划级角色（`plan_members.role`）**分表**，
   超级管理员**不出现在任何旅行的成员列表**；`requireSuperAdmin` 与 `requirePlanRole` 可叠加。
3. **审计只增不改** —— 审计表只有 INSERT 入口，除 `src/lib/audit.ts` 外任何位置都不得出现
   `UPDATE audit_log` / `DELETE FROM audit_log`（ESLint 规则 + 服务端不提供任何删除接口）。

---

## 许可

MIT，见 [LICENSE](./LICENSE)。
