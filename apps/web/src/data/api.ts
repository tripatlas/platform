/**
 * API 客户端（兼容再导出层）。
 * ---------------------------------------------------------------
 * 【为什么保留这个文件】
 * 实现已按领域拆分到 `src/api/*`（与服务端接口清单逐条对齐），
 * 本文件只做**再导出**，让既有的 `src/data/repository.ts` 等调用方
 * 保持稳定引用路径。
 *
 * ⚠️ 新代码请**直接**从 `src/api/<领域>` 导入，不要再从本文件导入。
 */

export {
  ApiError,
  API_BASE_URL,
  applySession,
  authApi,
  getAuthToken,
  probeApi,
  request,
  setAuthToken,
  setSharePassword,
  uploadMultipart,
  type RequestOptions,
} from '../api/client';

export { planApi } from '../api/plans';
export { itineraryApi } from '../api/itinerary';
export { expenseApi, type ExpenseQuery, type ExpenseSummaryGroup, type Receipt } from '../api/expenses';
export { memberApi, type InvitationResult } from '../api/members';
export { shareApi, type CreateShareLinkInput } from '../api/share';
export { syncApi, type PullResult, type PushResult, type SyncMutation } from '../api/sync';
export { adminApi, type AdminPlanDetail, type AdminQuery } from '../api/admin';
