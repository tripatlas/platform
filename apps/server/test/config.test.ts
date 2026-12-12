/**
 * 配置装载与环境变量契约。
 *
 * 覆盖：
 * - **必填密钥**缺失 → 启动失败（生产态）；
 * - **Postgres 连接串缺口令** → 明确报错（而不是在驱动层报一个难以定位的连接错误）。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ConfigError, loadConfig } from '../src/config.js';

/** 够长的测试密钥（≥ 32 字节）。 */
const JWT = 'test-jwt-secret-0000000000000000000000000000';
const KEY = 'test-app-secret-0000000000000000000000000000';

describe('配置装载', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tripatlas-config-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('未配置 DATABASE_URL → 默认落到数据目录下的 SQLite 文件', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: dir,
      JWT_SECRET: JWT,
      SECRET_KEY: KEY,
    });
    expect(config.databaseUrl).toBe(`file:${join(dir, 'trip.db')}`);
  });

  it('生产态缺少 JWT_SECRET → 抛出 ConfigError（启动失败）', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', DATA_DIR: dir, SECRET_KEY: KEY }),
    ).toThrow(ConfigError);
  });

  it('生产态缺少 SECRET_KEY → 抛出 ConfigError（启动失败）', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', DATA_DIR: dir, JWT_SECRET: JWT }),
    ).toThrow(ConfigError);
  });

  it('Postgres 连接串缺口令 → 抛出明确的 ConfigError', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        DATA_DIR: dir,
        JWT_SECRET: JWT,
        SECRET_KEY: KEY,
        DATABASE_URL: 'postgres://trip:@db:5432/trip',
      }),
    ).toThrow(/Postgres 连接串缺少口令/);
  });

  it('Postgres 连接串带口令 → 正常装载', () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: dir,
      JWT_SECRET: JWT,
      SECRET_KEY: KEY,
      DATABASE_URL: 'postgres://trip:secret@db:5432/trip',
    });
    expect(config.databaseUrl).toBe('postgres://trip:secret@db:5432/trip');
  });

  it('SQLite 连接串不受 Postgres 口令检查影响', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        DATA_DIR: dir,
        JWT_SECRET: JWT,
        SECRET_KEY: KEY,
        DATABASE_URL: 'file:/app/data/trip.db',
      }),
    ).not.toThrow();
  });
});
