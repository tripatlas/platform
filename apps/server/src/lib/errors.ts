/**
 * 统一错误类型与错误码。
 *
 * 错误码 → HTTP 的映射严格对齐服务端错误码与 HTTP 映射。
 */

/** 服务端错误码与 HTTP 映射 的错误码全集。 */
export const ERROR_CODES = [
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'PLAN_DELETED',
  'CONFLICT',
  'VALIDATION_FAILED',
  'LINK_EXPIRED',
  'LINK_REVOKED',
  'LINK_NOT_FOUND',
  'PASSWORD_REQUIRED',
  'PASSWORD_LOCKED',
  'RATE_LIMITED',
  'SPLIT_SUM_MISMATCH',
  'SPLIT_NO_PARTICIPANTS',
  'SETTLEMENT_NET_NOT_ZERO',
  'IMPORT_NOT_PARSED',
  'PAGINATION_REQUIRED',
  'PAGE_SIZE_EXCEEDED',
  'INVALID_SORT_FIELD',
  'INVALID_FILTER',
  'METHOD_NOT_ALLOWED',
  'SUPER_ADMIN_FORBIDDEN_AMOUNT_MUTATION',
  'SUPER_ADMIN_FORBIDDEN_PAYMENT_ACT',
  'SUPER_ADMIN_FORBIDDEN_SHARE_DELETE',
  'SELF_ELEVATION_FORBIDDEN',
  'LAST_SUPER_ADMIN_PROTECTED',
  'INTERNAL_ERROR',
] as const;

/** 错误码字面量联合。 */
export type ErrorCode = (typeof ERROR_CODES)[number];

/** 业务异常：携带 HTTP 状态码、错误码与结构化补充信息。 */
export class AppError extends Error {
  /** HTTP 状态码。 */
  readonly status: number;
  /** 业务错误码。 */
  readonly code: ErrorCode;
  /** 附加信息（字段级校验错误、所需角色等）。 */
  readonly details: Record<string, unknown>;

  constructor(status: number, code: ErrorCode, details: Record<string, unknown> = {}, message?: string) {
    super(message ?? code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** 403 权限不足。 */
  static forbidden(details: Record<string, unknown> = {}, message?: string): AppError {
    return new AppError(403, 'FORBIDDEN', details, message);
  }

  /** 401 未登录。 */
  static unauthorized(message = '未登录或登录态已过期'): AppError {
    return new AppError(401, 'UNAUTHORIZED', {}, message);
  }

  /** 404 资源不存在。 */
  static notFound(message = '资源不存在'): AppError {
    return new AppError(404, 'NOT_FOUND', {}, message);
  }

  /** 409 冲突。 */
  static conflict(details: Record<string, unknown> = {}, message = '资源版本冲突'): AppError {
    return new AppError(409, 'CONFLICT', details, message);
  }

  /** 400 校验失败。 */
  static validation(fields: Record<string, unknown>, message = '参数校验失败'): AppError {
    return new AppError(400, 'VALIDATION_FAILED', { fields }, message);
  }
}
