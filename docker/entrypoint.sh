#!/bin/sh
# ============================================================================
# docker/entrypoint.sh —— 容器启动流程（容器启动流程约定）
#
#   等待 DB 就绪 → 执行迁移 → 启动服务
#
# 【迁移失败即启动失败】迁移非零退出 → 容器退出（不写入半迁移状态、不接流量）。
# 【优雅停机】`exec node …` 让 node 成为 PID 1，直接收到 SIGTERM；
#   服务端自己完成「停止接新请求 → 等在途请求 → 关连接池 → 退出」（优雅停机约定）。
# ============================================================================
set -e

echo "[entrypoint] waiting for database..."
node apps/server/dist/db/wait-for-db.js

echo "[entrypoint] running migrations..."
node apps/server/dist/db/migrate-cli.js

echo "[entrypoint] starting server..."
exec node apps/server/dist/index.js
