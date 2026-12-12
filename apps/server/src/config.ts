/**
 * 应用配置。
 *
 * 变量清单严格对齐服务端环境变量清单。
 * - 标注「必填」的变量在 `production` 下缺失时 **必须启动失败并给出明确报错**（不得使用内置弱默认值）。
 * - 本地开发（`development`）允许自动生成开发密钥并落到 `data/.devkey`（不进版本库）。
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { resolveWebDistDir } from './middleware/serveWeb.js';

/** 日志级别。 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** 日志输出格式。 */
export type LogFormat = 'json' | 'pretty';

/** 应用配置快照。 */
export interface Config {
  /** 运行环境。 */
  nodeEnv: 'development' | 'production' | 'test';
  /** 是否生产环境。 */
  isProduction: boolean;
  /** 监听端口。 */
  port: number;
  /** 监听地址。 */
  host: string;
  /** 数据库连接串（`file:` → SQLite；`postgres:` → Postgres）。 */
  databaseUrl: string;
  /** Postgres 连接池上限（SQLite 形态下忽略）。 */
  dbPoolMax: number;
  /** Postgres 是否启用 SSL（SQLite 形态下忽略）。 */
  dbSsl: boolean;
  /** 登录态签名密钥。 */
  jwtSecret: string;
  /** 应用层密钥（分享令牌派生、密码哈希盐）。 */
  secretKey: string;
  /** 数据目录（票据、导入缓存、导出产物）。 */
  dataDir: string;
  /**
   * Web 静态产物目录（同源托管）。
   *
   * 【默认值以本模块位置为锚点解析】见 `middleware/serveWeb.ts` 的 `resolveWebDistDir`——
   * 路径拼接的唯一真相源在那里，避免这里和中间件各算一次而错位。
   * 目录不存在时服务端**仍可启动**（纯 API 形态），只是不提供 UI。
   */
  webDistDir: string;
  /** 备份目录。 */
  backupDir: string;
  /** 允许的跨域来源。 */
  corsOrigins: string[];
  /** 是否信任反向代理头（影响审计里的客户端 IP 准确性）。 */
  trustProxy: boolean;
  /** 反向代理层数。 */
  trustedProxyCount: number;
  /** 日志级别。 */
  logLevel: LogLevel;
  /** 日志格式。 */
  logFormat: LogFormat;
  /** 是否启用限流。 */
  rateLimitEnabled: boolean;
  /** 超管白名单邮箱（逗号分隔，启动时幂等同步授予）。 */
  superAdminEmails: string[];
  /** 是否启用容器内定时备份。 */
  backupEnabled: boolean;
  /** 审计保留天数（要求 ≥ 365）。 */
  auditRetentionDays: number;
  /** 单个票据文件大小上限（字节）。 */
  maxUploadBytes: number;
  /** 单笔账单允许的票据数量上限。 */
  maxReceiptsPerExpense: number;
  /** 分享链接默认有效期（天）。 */
  shareDefaultDays: number;
  /** 请求体大小上限（字节）。 */
  jsonBodyLimit: number;
  /** 优雅停机等待在途请求的时长（毫秒）。 */
  shutdownGraceMs: number;
  /** 分享链接访问限流：窗口秒数。 */
  shareRateWindowSec: number;
  /** 分享链接访问限流：窗口内最大次数。 */
  shareRateMax: number;
  /** 分享密码连续错误锁定时长（毫秒）。 */
  sharePasswordLockMs: number;
  /** 分享密码允许的最大连续错误次数。 */
  sharePasswordMaxErrors: number;
}

/** 配置加载失败。 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** 读取整型环境变量。 */
function readInt(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    throw new ConfigError(`环境变量 ${key} 必须是整数，收到 "${raw}"`);
  }
  return parsed;
}

/** 读取布尔环境变量。 */
function readBool(env: NodeJS.ProcessEnv, key: string, fallback: boolean): boolean {
  const raw = env[key];
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1' || raw === 'yes';
}

/** 读取逗号分隔列表（去空白、去空项）。 */
function readList(env: NodeJS.ProcessEnv, key: string): string[] {
  const raw = env[key];
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/** 读取枚举型环境变量。 */
function readEnum<T extends string>(env: NodeJS.ProcessEnv, key: string, allowed: readonly T[], fallback: T): T {
  const raw = env[key];
  if (!raw) return fallback;
  if (!allowed.includes(raw as T)) {
    throw new ConfigError(`环境变量 ${key} 必须是 ${allowed.join(' | ')} 之一，收到 "${raw}"`);
  }
  return raw as T;
}

/**
 * 开发态密钥：不存在时生成并写入 `data/.devkey`（不进版本库）。
 * 生产态密钥：必须由环境变量 / secrets 注入，缺失即启动失败。
 */
function resolveSecret(env: NodeJS.ProcessEnv, key: string, dataDir: string, isProduction: boolean): string {
  const fromEnv = env[key];
  if (fromEnv && fromEnv.length >= 32) return fromEnv;

  if (isProduction) {
    throw new ConfigError(
      `缺少必填环境变量 ${key}（至少 32 字节）。生产环境禁止内置弱默认值，请通过环境变量或 secrets 注入。`,
    );
  }
  if (fromEnv && fromEnv.length > 0) {
    throw new ConfigError(`环境变量 ${key} 长度不足（需 ≥ 32 字节，收到 ${fromEnv.length} 字节）`);
  }

  // 开发态：复用已有 devkey，没有则生成。
  const devKeyPath = join(dataDir, '.devkey');
  if (existsSync(devKeyPath)) {
    const existing = readFileSync(devKeyPath, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = randomSecret();
  mkdirSync(dirname(devKeyPath), { recursive: true });
  writeFileSync(devKeyPath, generated, { encoding: 'utf8', mode: 0o600 });
  return generated;
}

/**
 * Postgres 连接串的密码兜底检查。
 *
 * 【为什么需要】编排层把 `POSTGRES_PASSWORD` 设成**可选**（`:-`）——
 * 否则「可选 profile 的必填变量」会**连带阻断默认的单容器 SQLite 形态**
 * （compose 在解析阶段就要求所有服务的变量都有值，与 profile 无关）。
 *
 * 但缺密码的 Postgres 连接串会在驱动层报一个**难以定位**的连接错误。
 * 这里把它提前成一条**明确的启动失败**信息，与其它必填变量的失败方式一致。
 *
 * @param databaseUrl 数据库连接串。
 * @throws {ConfigError} 当 Postgres 连接串缺密码或主机名时。
 */
function assertPostgresPassword(databaseUrl: string): void {
  if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) return;
  const authority = databaseUrl.replace(/^postgres(ql)?:\/\//i, '').split('/')[0] ?? '';
  const at = authority.lastIndexOf('@');
  const hostPart = at >= 0 ? authority.slice(at + 1) : authority;
  const userInfo = at >= 0 ? authority.slice(0, at) : '';
  const password = userInfo.includes(':') ? userInfo.slice(userInfo.indexOf(':') + 1) : '';
  if (password.length === 0) {
    throw new ConfigError(
      'Postgres 连接串缺少口令：请设置 POSTGRES_PASSWORD（或直接在 DATABASE_URL 里带上口令）后重启。',
    );
  }
  if (hostPart.length === 0) {
    throw new ConfigError('Postgres 连接串缺少主机名：请检查 DATABASE_URL 的格式。');
  }
}

/** 生成 64 字节十六进制随机串。 */
function randomSecret(): string {
  return randomBytes(64).toString('hex');
}

/**
 * 从环境变量装载配置。
 *
 * @param env 环境变量集合（默认 `process.env`）。
 * @returns 校验通过的配置快照。
 * @throws {ConfigError} 当必填变量缺失或取值非法时。
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const nodeEnv = readEnum(env, 'NODE_ENV', ['development', 'production', 'test'] as const, 'development');
  const isProduction = nodeEnv === 'production';

  const dataDir = resolve(env.DATA_DIR ?? join(process.cwd(), 'data'));
  const backupDir = resolve(env.BACKUP_DIR ?? join(dataDir, 'backups'));

  const databaseUrl = env.DATABASE_URL && env.DATABASE_URL.length > 0
    ? env.DATABASE_URL
    : `file:${join(dataDir, 'trip.db')}`;

  assertPostgresPassword(databaseUrl);

  return {
    nodeEnv,
    isProduction,
    port: readInt(env, 'PORT', 8080),
    host: env.HOST ?? '0.0.0.0',
    databaseUrl,
    dbPoolMax: readInt(env, 'DB_POOL_MAX', 10),
    dbSsl: readBool(env, 'DB_SSL', false),
    jwtSecret: resolveSecret(env, 'JWT_SECRET', dataDir, isProduction),
    secretKey: resolveSecret(env, 'SECRET_KEY', dataDir, isProduction),
    dataDir,
    webDistDir: resolveWebDistDir(env.WEB_DIST_DIR),
    backupDir,
    corsOrigins: readList(env, 'CORS_ORIGINS'),
    trustProxy: readBool(env, 'TRUST_PROXY', false),
    trustedProxyCount: readInt(env, 'TRUSTED_PROXY_COUNT', 0),
    logLevel: readEnum(env, 'LOG_LEVEL', ['debug', 'info', 'warn', 'error'] as const, 'info'),
    logFormat: readEnum(env, 'LOG_FORMAT', ['json', 'pretty'] as const, 'json'),
    rateLimitEnabled: readBool(env, 'RATE_LIMIT_ENABLED', true),
    superAdminEmails: readList(env, 'SUPERADMIN_EMAILS').concat(readList(env, 'SUPER_ADMIN_EMAILS')),
    backupEnabled: readBool(env, 'BACKUP_ENABLED', true),
    auditRetentionDays: readInt(env, 'AUDIT_RETENTION_DAYS', 365),
    maxUploadBytes: readInt(env, 'MAX_UPLOAD_BYTES', 5 * 1024 * 1024),
    maxReceiptsPerExpense: readInt(env, 'MAX_RECEIPTS_PER_EXPENSE', 3),
    shareDefaultDays: readInt(env, 'SHARE_DEFAULT_DAYS', 7),
    jsonBodyLimit: readInt(env, 'JSON_BODY_LIMIT', 2 * 1024 * 1024),
    shutdownGraceMs: readInt(env, 'SHUTDOWN_GRACE_MS', 30_000),
    shareRateWindowSec: readInt(env, 'SHARE_RATE_WINDOW_SEC', 60),
    shareRateMax: readInt(env, 'SHARE_RATE_MAX', 30),
    sharePasswordLockMs: readInt(env, 'SHARE_PASSWORD_LOCK_MS', 30 * 60 * 1000),
    sharePasswordMaxErrors: readInt(env, 'SHARE_PASSWORD_MAX_ERRORS', 3),
  };
}
