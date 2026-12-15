/**
 * 草稿评审页（R6 / M5）。
 * 路由：`/plans/:planId/drafts/:draftId`
 * ---------------------------------------------------------------
 * 数据来源：
 * - **改后** = `draftsApi.get(draftId).payload`（草稿本身）；
 * - **改前** = `listVersions(planId)` 里 `version_no === draft.base_version_no` 的那条。
 *   找不到就是「基准版本已被删除，只能看改后」。
 *
 * 过期草稿（`draft.expired`）**不报错**：顶部提示「已过期」，仍可查看改后，但禁用采纳。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import CircularProgress from '@mui/material/CircularProgress';
import { draftsApi, type DraftView } from '../api/drafts';
import { getVersionDetail, listVersions } from '../data/repository';
import { DraftReview } from '../components/DraftReview';
import { PreviewPane } from '../components/PreviewPane';
import type { ItineraryVersionDetail, ItineraryVersionSummary } from '../data/types';

/** 草稿评审页。 */
export function DraftReviewPage(): JSX.Element {
  const { planId, draftId } = useParams<{ planId: string; draftId: string }>();
  const navigate = useNavigate();

  const [draft, setDraft] = useState<DraftView | null>(null);
  const [versions, setVersions] = useState<ItineraryVersionSummary[]>([]);
  /** 基准版本详情（改前内容）：先由摘要按 `version_no` 命中，再取 I02 详情。 */
  const [baseVersion, setBaseVersion] = useState<ItineraryVersionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const previewRef = useRef<HTMLDivElement>(null);

  /** 加载草稿 + 版本摘要 + 基准版本详情。 */
  const load = useCallback(async (): Promise<void> => {
    if (!draftId) return;
    setLoading(true);
    setLoadError(null);
    setBaseVersion(null);
    try {
      const next = await draftsApi.get(draftId);
      setDraft(next);
      if (planId) {
        const summaries = await listVersions(planId);
        setVersions(summaries);
        // 摘要里找 `version_no === base_version_no` 的那条，再取 I02 详情。
        const baseSummary = summaries.find(
          (version) => version.version_no === next.base_version_no,
        );
        if (baseSummary) {
          setBaseVersion(await getVersionDetail(planId, baseSummary.id));
        }
      }
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [draftId, planId]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 当前最新版本号（用于和基准对比）。 */
  const currentVersionNo = useMemo<number | null>(() => {
    if (versions.length > 0) {
      return versions.reduce((max, version) => Math.max(max, version.version_no), 0);
    }
    return draft?.conflict?.current_version_no ?? null;
  }, [versions, draft]);

  /** 全部采纳。 */
  const handleAdopt = useCallback(async (): Promise<void> => {
    if (!draft || draft.expired) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      await draftsApi.adopt(draft.id);
      if (planId) navigate(`/plans/${planId}/itinerary`);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [draft, planId, navigate]);

  /** 打回（草稿保留，可继续改）。 */
  const handleReject = useCallback(
    async (reply: string): Promise<void> => {
      if (!draft) return;
      setBusy(true);
      setActionError(null);
      try {
        await draftsApi.reject(draft.id, reply);
        setNotice('已打回，可以继续改。');
      } catch (cause) {
        setActionError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(false);
      }
    },
    [draft],
  );

  /** 「看看改后」→ 定位到预览区。 */
  const handlePreview = useCallback((): void => {
    previewRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, []);

  if (!planId || !draftId) return <div>缺少必要的地址参数</div>;

  if (loading) {
    return (
      <div data-testid="draft-review-page" style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
        <CircularProgress size={28} />
      </div>
    );
  }

  if (loadError || !draft) {
    return (
      <div data-testid="draft-review-page" style={{ maxWidth: 900, margin: '0 auto' }}>
        <h1 style={{ fontSize: 20 }}>评审改动</h1>
        <div className="ta-notice ta-notice--danger" data-testid="draft-review-load-error">
          读取失败：{loadError ?? '草稿不存在'}
        </div>
        <button type="button" className="ta-chip" onClick={() => void load()} data-testid="draft-review-reload">
          重新加载
        </button>
      </div>
    );
  }

  return (
    <div data-testid="draft-review-page" style={{ maxWidth: 980, margin: '0 auto', padding: '0 12px' }}>
      <h1 style={{ fontSize: 20, marginTop: 0 }}>评审改动</h1>

      {draft.expired ? (
        <div className="ta-notice ta-notice--warn" style={{ marginBottom: 12 }} data-testid="draft-review-expired-banner">
          这份改动已过期（保留 30 天）。可查看改后，但不能采纳。
        </div>
      ) : null}

      <DraftReview
        draft={draft}
        currentVersionNo={currentVersionNo}
        expired={draft.expired}
        busy={busy}
        error={actionError}
        notice={notice}
        onAdopt={() => void handleAdopt()}
        onReject={(reply) => void handleReject(reply)}
        onPreview={handlePreview}
      />

      <div ref={previewRef}>
        <PreviewPane draft={draft} baseVersion={baseVersion} />
      </div>
    </div>
  );
}

export default DraftReviewPage;
