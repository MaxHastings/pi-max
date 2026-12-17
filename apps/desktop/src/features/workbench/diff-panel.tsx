import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type {
  DiffPanelFileRequest,
  DiffPanelSelection,
  FileWorkbenchContext,
} from "./diff-panel-types";
import type { PiDesktopApi } from "../../../contracts/ipc";
import type {
  AvailableReview,
  ReviewCoverage,
  ReviewFileEntry,
  ReviewFileResult,
  ReviewFileStatus,
  ReviewIssue,
  ReviewResult,
  ReviewScope,
} from "../../../contracts/review";
import { isWorkingReviewScope, reviewStageActions } from "../../../contracts/review";
import { InlineDiff } from "../../ui/diff-inline";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FileIcon,
  MoreIcon,
  RefreshIcon,
  SidePanelIcon,
} from "../../ui/icons";
import { extensionToLanguage } from "../../ui/syntax-highlight";
import { formatPathForDisplay, ReviewFileTree, reviewTreeOrder } from "./review-file-tree";
import { ReviewMenu } from "./review-menu";

const EAGER_DIFF_COUNT = 12;
const LARGE_DIFF_AUTO_COLLAPSE_THRESHOLD = 50;
const LARGE_DIFF_INITIAL_EXPANDED = 25;

interface DiffPanelProps {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly api: PiDesktopApi;
  readonly sessionStatus: string | undefined;
  readonly fileRequest?: DiffPanelFileRequest | null;
  readonly contexts: readonly FileWorkbenchContext[];
  readonly selection: DiffPanelSelection;
  readonly onSelectionChange: (selection: DiffPanelSelection) => void;
  readonly onOpenFile: (file: {
    readonly workspaceId: string;
    readonly path: string;
  }) => void | Promise<void>;
}

export function DiffPanel({
  workspaceId,
  sessionId,
  api,
  sessionStatus,
  fileRequest,
  contexts,
  selection,
  onSelectionChange,
  onOpenFile,
}: DiffPanelProps) {
  const scopeKey = JSON.stringify(selection.scope);
  const requestedScope = useMemo(() => selection.scope, [scopeKey]);
  const queryKey = JSON.stringify([workspaceId, sessionId, selection.workspaceId, scopeKey]);
  const activeQueryKey = useRef(queryKey);
  activeQueryKey.current = queryKey;
  const [loaded, setLoaded] = useState<{
    readonly queryKey: string;
    readonly result: ReviewResult;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [fileResults, setFileResults] = useState<ReadonlyMap<string, ReviewFileResult | "loading">>(
    () => new Map(),
  );
  const fileResultsRef = useRef(fileResults);
  fileResultsRef.current = fileResults;
  const [collapsedPaths, setCollapsedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [actionIssue, setActionIssue] = useState<ReviewIssue | null>(null);
  const [busyFiles, setBusyFiles] = useState<ReadonlySet<string>>(() => new Set());
  const [baseDraft, setBaseDraft] = useState(
    selection.scope.kind === "branch" ? (selection.scope.baseRef ?? "") : "",
  );
  const requestNonce = useRef(0);
  const quietPending = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const [treeVisible, setTreeVisible] = useReviewTreeVisible();
  const selectedCheckout = contexts.find(
    (context) => context.workspace.id === selection.workspaceId,
  );
  const checkoutAvailable = selectedCheckout !== undefined;
  const result = loaded?.queryKey === queryKey ? loaded.result : null;
  const review = result?.state === "available" ? result : null;
  const reviewRef = useRef(review);
  reviewRef.current = review;

  const orderedFiles = useMemo(() => {
    if (!review) return [];
    const byPath = new Map(review.files.map((file) => [file.path, file]));
    return reviewTreeOrder(review.files)
      .map((path) => byPath.get(path))
      .filter((entry): entry is ReviewFileEntry => entry !== undefined);
  }, [review]);

  const stale =
    actionIssue?.state === "stale" ||
    Array.from(fileResults.values()).some(
      (entry) => entry !== "loading" && entry.state === "stale",
    );

  useEffect(() => {
    setBaseDraft(requestedScope.kind === "branch" ? (requestedScope.baseRef ?? "") : "");
  }, [requestedScope]);

  const loadFileDiff = useCallback(
    (comparison: AvailableReview, file: ReviewFileEntry) => {
      const cacheKey = `${comparison.reviewId}:${file.id}`;
      if (fileResultsRef.current.has(cacheKey)) return;
      const nonce = requestNonce.current;
      setFileResults((current) => {
        if (current.has(cacheKey)) return current;
        const next = new Map(current);
        next.set(cacheKey, "loading");
        return next;
      });
      void api.getReviewFile({ reviewId: comparison.reviewId, fileId: file.id }).then(
        (next) => {
          if (
            requestNonce.current !== nonce ||
            activeQueryKey.current !== queryKey ||
            reviewRef.current?.reviewId !== comparison.reviewId
          ) {
            return;
          }
          setFileResults((current) => new Map(current).set(cacheKey, next));
          if (next.state === "stale") setActionIssue(next);
        },
        (error: unknown) => {
          if (
            requestNonce.current !== nonce ||
            activeQueryKey.current !== queryKey ||
            reviewRef.current?.reviewId !== comparison.reviewId
          ) {
            return;
          }
          setFileResults((current) =>
            new Map(current).set(cacheKey, {
              state: "failed",
              code: "review-file-read-failed",
              message: errorMessage(error),
            }),
          );
        },
      );
    },
    [api, queryKey],
  );

  const refresh = useCallback(() => {
    const nonce = ++requestNonce.current;
    quietPending.current = false;
    setLoading(true);
    setFileResults(new Map());
    setCollapsedPaths(new Set());
    setActionIssue(null);
    setBusyFiles(new Set());
    if (!checkoutAvailable) {
      setLoaded({
        queryKey,
        result: {
          state: "unavailable",
          code: "checkout-unavailable",
          message: "The selected checkout is unavailable.",
        },
      });
      setLoading(false);
      return;
    }
    void api
      .getReview({
        target: { workspaceId, sessionId },
        checkoutId: selection.workspaceId,
        scope: requestedScope,
      })
      .then(
        (next) => {
          if (requestNonce.current !== nonce || activeQueryKey.current !== queryKey) return;
          setLoaded({ queryKey, result: next });
          if (
            next.state === "available" &&
            next.files.length > LARGE_DIFF_AUTO_COLLAPSE_THRESHOLD
          ) {
            const ordered = reviewTreeOrder(next.files);
            setCollapsedPaths(new Set(ordered.slice(LARGE_DIFF_INITIAL_EXPANDED)));
          }
          setLoading(false);
        },
        (error: unknown) => {
          if (requestNonce.current !== nonce || activeQueryKey.current !== queryKey) return;
          setLoaded({
            queryKey,
            result: { state: "failed", code: "review-read-failed", message: errorMessage(error) },
          });
          setLoading(false);
        },
      );
  }, [
    api,
    checkoutAvailable,
    queryKey,
    requestedScope,
    selection.workspaceId,
    sessionId,
    workspaceId,
  ]);

  useEffect(() => {
    refresh();
    return () => {
      requestNonce.current += 1;
    };
  }, [refresh]);

  const previousRunStatus = useRef(sessionStatus);
  useEffect(() => {
    const previous = previousRunStatus.current;
    previousRunStatus.current = sessionStatus;
    if (
      previous === "running" &&
      sessionStatus !== "running" &&
      (isWorkingReviewScope(requestedScope) ||
        (requestedScope.kind === "turn" && !requestedScope.checkpointId))
    )
      refresh();
  }, [refresh, requestedScope, sessionStatus]);

  // Eagerly load the first batch of diffs in parallel so normal turns render immediately.
  useEffect(() => {
    if (!review || loading || orderedFiles.length === 0) return;
    for (const file of orderedFiles.slice(0, EAGER_DIFF_COUNT)) {
      loadFileDiff(review, file);
    }
  }, [loadFileDiff, loading, orderedFiles, review]);

  // Scroll smoothly to a requested/selected file and ensure its diff is loaded and expanded.
  useEffect(() => {
    const targetPath = selection.selectedPath;
    if (!review || loading || !targetPath) return;
    const file = review.files.find((entry) => entry.path === targetPath);
    if (!file) return;
    setCollapsedPaths((current) => {
      if (!current.has(file.path)) return current;
      const next = new Set(current);
      next.delete(file.path);
      return next;
    });
    loadFileDiff(review, file);
    const element = cardRefs.current.get(file.path);
    if (element) {
      element.scrollIntoView({ block: "start" });
    }
  }, [fileRequest?.nonce, loadFileDiff, loading, review, selection.selectedPath]);

  // Quiet background refresh on window focus.
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const busyRef = useRef(busyFiles);
  busyRef.current = busyFiles;
  const quietInFlight = useRef(false);
  const actionCount = useRef(0);
  const refreshQuietlyRef = useRef<() => void>(() => undefined);
  const refreshQuietly = useCallback(() => {
    if (!checkoutAvailable) return;
    if (quietInFlight.current || loadingRef.current || busyRef.current.size > 0) {
      quietPending.current = true;
      return;
    }
    quietPending.current = false;
    const requestAtStart = requestNonce.current;
    const actionsAtStart = actionCount.current;
    const current = () =>
      requestNonce.current === requestAtStart &&
      activeQueryKey.current === queryKey &&
      actionCount.current === actionsAtStart;
    quietInFlight.current = true;
    void (async () => {
      const next = await api.getReview({
        target: { workspaceId, sessionId },
        checkoutId: selection.workspaceId,
        scope: requestedScope,
      });
      if (!current()) {
        if (activeQueryKey.current === queryKey) quietPending.current = true;
        return;
      }
      setFileResults(new Map());
      setLoaded({ queryKey, result: next });
      setActionIssue((issue) => (issue?.state === "stale" ? null : issue));
    })()
      .catch(() => {
        // The comparison on screen stays; the Refresh button reports errors.
      })
      .finally(() => {
        quietInFlight.current = false;
        if (quietPending.current) refreshQuietlyRef.current();
      });
  }, [
    api,
    checkoutAvailable,
    queryKey,
    requestedScope,
    selection.workspaceId,
    sessionId,
    workspaceId,
  ]);
  refreshQuietlyRef.current = refreshQuietly;
  useEffect(() => {
    if (!loading && busyFiles.size === 0 && quietPending.current) refreshQuietly();
  }, [busyFiles, loading, refreshQuietly]);
  const refreshOnFocus = isWorkingReviewScope(requestedScope) || requestedScope.kind === "branch";
  useEffect(() => {
    if (refreshOnFocus) return api.onWindowFocused(refreshQuietly);
  }, [api, refreshOnFocus, refreshQuietly]);

  const setBusy = (fileId: string, busy: boolean) => {
    if (busy) actionCount.current += 1;
    setBusyFiles((previous) => {
      const next = new Set(previous);
      if (busy) next.add(fileId);
      else next.delete(fileId);
      return next;
    });
  };
  const stillShowing = (comparison: AvailableReview, nonce: number) =>
    requestNonce.current === nonce &&
    activeQueryKey.current === queryKey &&
    reviewRef.current?.reviewId === comparison.reviewId;

  const markReviewed = (comparison: AvailableReview, file: ReviewFileEntry) => {
    const nonce = requestNonce.current;
    setBusy(file.id, true);
    void api
      .setReviewFileReviewed({
        reviewId: comparison.reviewId,
        fileId: file.id,
        reviewed: !file.reviewed,
      })
      .then(
        (next) => {
          if (!stillShowing(comparison, nonce)) return;
          if (next.state !== "available") {
            setActionIssue(next);
            return;
          }
          setLoaded((current) =>
            current?.result.state === "available" && current.result.reviewId === next.reviewId
              ? {
                  ...current,
                  result: {
                    ...current.result,
                    files: current.result.files.map((entry) =>
                      entry.id === next.fileId ? { ...entry, reviewed: next.reviewed } : entry,
                    ),
                  },
                }
              : current,
          );
        },
        (error: unknown) => {
          if (stillShowing(comparison, nonce))
            setActionIssue({
              state: "failed",
              code: "review-mark-failed",
              message: errorMessage(error),
            });
        },
      )
      .finally(() => {
        if (stillShowing(comparison, nonce)) setBusy(file.id, false);
      });
  };

  const stageFile = (
    comparison: AvailableReview,
    file: ReviewFileEntry,
    action: "stage" | "unstage",
  ) => {
    const nonce = requestNonce.current;
    setBusy(file.id, true);
    void api
      .changeReviewFileStage({ reviewId: comparison.reviewId, fileId: file.id, action })
      .then(
        (next) => {
          if (!stillShowing(comparison, nonce)) return;
          if (next.state === "applied") refresh();
          else setActionIssue(next);
        },
        (error: unknown) => {
          if (stillShowing(comparison, nonce))
            setActionIssue({
              state: "failed",
              code: "review-stage-failed",
              message: errorMessage(error),
            });
        },
      )
      .finally(() => {
        if (stillShowing(comparison, nonce)) setBusy(file.id, false);
      });
  };

  const chooseScope = (id: string) => {
    if (id === "selected-turn") return;
    const scope: ReviewScope =
      id === "branch" || id === "turn" || id === "staged" || id === "unstaged"
        ? { kind: id }
        : { kind: "uncommitted" };
    onSelectionChange({ ...selection, selectedPath: null, scope });
  };
  const openCurrentFile = (comparison: AvailableReview, file: ReviewFileEntry) => {
    const nonce = requestNonce.current;
    const reportError = (error: unknown) => {
      if (stillShowing(comparison, nonce))
        setActionIssue({
          state: "failed",
          code: "review-open-failed",
          message: errorMessage(error),
        });
    };
    try {
      void Promise.resolve(
        onOpenFile({ workspaceId: comparison.checkoutId, path: file.path }),
      ).catch(reportError);
    } catch (error: unknown) {
      reportError(error);
    }
  };

  const toggleCollapse = (path: string) => {
    setCollapsedPaths((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const allCollapsed =
    orderedFiles.length > 0 && orderedFiles.every((file) => collapsedPaths.has(file.path));
  const toggleAllCollapsed = () => {
    if (allCollapsed) setCollapsedPaths(new Set());
    else setCollapsedPaths(new Set(orderedFiles.map((file) => file.path)));
  };

  const selectedScope =
    requestedScope.kind === "turn" && requestedScope.checkpointId
      ? "selected-turn"
      : requestedScope.kind;
  const totals = review && !loading ? lineTotals(review.files) : null;
  const reviewedCount = review ? review.files.filter((file) => file.reviewed).length : 0;
  const stageActions = review ? reviewStageActions(review.scope) : [];
  const comparisonDetails =
    review && !loading
      ? [
          review.baseLabel,
          ...(review.headOid ? [`HEAD ${review.headOid.slice(0, 8)}`] : []),
          ...(review.capturedAt ? [`Captured ${formatCaptureTime(review.capturedAt)}`] : []),
        ]
      : [];

  return (
    <section className="side-panel diff-panel review-panel" aria-label="Review">
      <div className="review-panel__toolbar">
        <ReviewMenu
          label="Review scope"
          value={SCOPE_LABELS[selectedScope]}
          buttonClassName="review-panel__scope"
          buttonContent={<ChevronDownIcon />}
          align="start"
          options={SCOPE_OPTIONS.filter(
            (option) => option.id !== "selected-turn" || selectedScope === "selected-turn",
          ).map((option) => ({ ...option, checked: option.id === selectedScope }))}
          onSelect={chooseScope}
        />
        {totals ? (
          <span className="review-panel__totals" data-testid="review-line-totals">
            <span className="review-panel__added">+{totals.added}</span>
            <span className="review-panel__removed">-{totals.removed}</span>
          </span>
        ) : null}
        {review && !loading && review.files.length > 0 && !treeVisible ? (
          <span className="review-panel__counter" data-testid="diff-panel-counter">
            Reviewed {reviewedCount} of {review.files.length}
          </span>
        ) : null}
        <span className="review-panel__toolbar-spacer" />
        {review && !loading && orderedFiles.length > 1 ? (
          <button
            className="button button--ghost review-panel__collapse-all"
            type="button"
            onClick={toggleAllCollapsed}
          >
            {allCollapsed ? "Expand all" : "Collapse all"}
          </button>
        ) : null}
        <button
          className="icon-button review-panel__tool"
          type="button"
          onClick={refresh}
          aria-label="Refresh"
          title="Refresh comparison"
          disabled={loading}
        >
          <RefreshIcon />
        </button>
        <ReviewMenu
          label="Review options"
          buttonClassName="icon-button review-panel__tool"
          buttonContent={<MoreIcon />}
          align="end"
          details={comparisonDetails}
          options={[
            ...(!selectedCheckout
              ? [{ id: selection.workspaceId, label: "Unavailable checkout", checked: true }]
              : []),
            ...contexts.map((context) => ({
              id: context.workspace.id,
              label: `${context.role === "thread" ? "Current task · " : ""}${
                context.worktree?.branchName ??
                context.workspace.branchName ??
                context.workspace.name
              }`,
              checked: context.workspace.id === selection.workspaceId,
            })),
          ]}
          onSelect={(checkoutId) => {
            if (checkoutId === selection.workspaceId) return;
            onSelectionChange({
              workspaceId: checkoutId,
              selectedPath: null,
              scope: requestedScope.kind === "turn" ? { kind: "uncommitted" } : requestedScope,
            });
          }}
        />
        <button
          className={`icon-button review-panel__tool${treeVisible ? " review-panel__tool--active" : ""}`}
          type="button"
          onClick={() => setTreeVisible(!treeVisible)}
          aria-label={treeVisible ? "Hide file tree" : "Show file tree"}
          aria-pressed={treeVisible}
          title={treeVisible ? "Hide file tree" : "Show file tree"}
        >
          <SidePanelIcon />
        </button>
      </div>
      {requestedScope.kind === "branch" ? (
        <form
          className="review-panel__base"
          onSubmit={(event) => {
            event.preventDefault();
            const baseRef = baseDraft.trim();
            if (baseRef === (requestedScope.baseRef ?? "")) refresh();
            else
              onSelectionChange({
                ...selection,
                selectedPath: null,
                scope: baseRef ? { kind: "branch", baseRef } : { kind: "branch" },
              });
          }}
        >
          <label htmlFor="review-base-ref">Base</label>
          <input
            id="review-base-ref"
            aria-label="Base branch"
            value={baseDraft}
            onChange={(event) => setBaseDraft(event.target.value)}
            placeholder={
              review?.scope.kind === "branch"
                ? (review.scope.baseRef ?? "Repository default")
                : "Repository default"
            }
          />
          <button type="submit" className="button" disabled={loading}>
            Compare
          </button>
        </form>
      ) : null}
      {actionIssue ? <ReviewIssueBanner issue={actionIssue} onRefresh={refresh} /> : null}
      {review && !loading ? <CoverageNotice coverage={review.coverage} /> : null}
      <div className={`review-panel__body${treeVisible ? "" : " review-panel__body--no-tree"}`}>
        <div className="diff-panel__viewer review-panel__viewer">
          {loading || !result ? (
            <div className="diff-panel__empty" role="status">
              Loading comparison…
            </div>
          ) : result.state !== "available" ? (
            <div
              className="diff-panel__empty diff-panel__unavailable"
              data-testid="changed-files-unavailable"
              role="status"
            >
              <p>{result.message}</p>
              {result.code === "checkpoint-incomplete" ? (
                <button
                  className="button"
                  type="button"
                  onClick={() =>
                    onSelectionChange({
                      ...selection,
                      selectedPath: null,
                      scope: { kind: "uncommitted" },
                    })
                  }
                >
                  Review uncommitted changes
                </button>
              ) : (
                <button className="button" type="button" onClick={refresh}>
                  Retry
                </button>
              )}
            </div>
          ) : orderedFiles.length === 0 ? (
            <div className="diff-panel__empty">
              <div>
                {result.coverage.state === "partial"
                  ? "No changes in the captured files."
                  : "No changes"}
              </div>
              {result.canReviewLatestCommit ? (
                <p>
                  <button
                    className="button"
                    type="button"
                    onClick={() =>
                      onSelectionChange({
                        ...selection,
                        selectedPath: null,
                        scope: { kind: "branch", baseRef: "HEAD^" },
                      })
                    }
                  >
                    Review latest commit
                  </button>
                </p>
              ) : null}
            </div>
          ) : (
            <div className="review-panel__patches review-panel__feed" ref={scrollContainerRef}>
              {orderedFiles.map((file) => {
                const entry = fileResults.get(`${result.reviewId}:${file.id}`);
                const collapsed = collapsedPaths.has(file.path);
                return (
                  <ReviewFileCard
                    key={file.id}
                    file={file}
                    entry={entry}
                    collapsed={collapsed}
                    busy={busyFiles.has(file.id)}
                    stale={stale}
                    stageActions={stageActions}
                    includeTestIds={!treeVisible}
                    scrollRoot={scrollContainerRef}
                    onRegisterElement={(el) => {
                      if (el) cardRefs.current.set(file.path, el);
                      else cardRefs.current.delete(file.path);
                    }}
                    onVisible={() => loadFileDiff(result, file)}
                    onToggleCollapse={() => toggleCollapse(file.path)}
                    onToggleReviewed={() => markReviewed(result, file)}
                    onStage={(action) => stageFile(result, file, action)}
                    onOpen={() => openCurrentFile(result, file)}
                    onRefresh={refresh}
                  />
                );
              })}
            </div>
          )}
        </div>
        {treeVisible && review && !loading && review.files.length > 0 ? (
          <ReviewFileTree
            checkoutId={review.checkoutId}
            files={review.files}
            selectedPath={selection.selectedPath}
            stageActions={stageActions}
            busyFiles={busyFiles}
            stale={stale}
            onSelect={(path) => onSelectionChange({ ...selection, selectedPath: path })}
            onToggleReviewed={(file) => markReviewed(review, file)}
            onStage={(file, action) => stageFile(review, file, action)}
          />
        ) : null}
      </div>
    </section>
  );
}

interface ReviewFileCardProps {
  readonly file: ReviewFileEntry;
  readonly entry: ReviewFileResult | "loading" | undefined;
  readonly collapsed: boolean;
  readonly busy: boolean;
  readonly stale: boolean;
  readonly stageActions: readonly ("stage" | "unstage")[];
  readonly includeTestIds: boolean;
  readonly scrollRoot: RefObject<HTMLDivElement | null>;
  readonly onRegisterElement: (el: HTMLElement | null) => void;
  readonly onVisible: () => void;
  readonly onToggleCollapse: () => void;
  readonly onToggleReviewed: () => void;
  readonly onStage: (action: "stage" | "unstage") => void;
  readonly onOpen: () => void;
  readonly onRefresh: () => void;
}

const STATUS_BADGE: Record<ReviewFileStatus, { readonly letter: string; readonly label: string }> =
  {
    added: { letter: "A", label: "Added" },
    modified: { letter: "M", label: "Modified" },
    deleted: { letter: "D", label: "Deleted" },
    renamed: { letter: "R", label: "Renamed" },
    copied: { letter: "C", label: "Copied" },
    untracked: { letter: "A", label: "Added" },
    conflicted: { letter: "U", label: "Conflicted" },
    typechanged: { letter: "T", label: "Type changed" },
  };

function ReviewFileCard({
  file,
  entry,
  collapsed,
  busy,
  stale,
  stageActions,
  includeTestIds,
  scrollRoot,
  onRegisterElement,
  onVisible,
  onToggleCollapse,
  onToggleReviewed,
  onStage,
  onOpen,
  onRefresh,
}: ReviewFileCardProps) {
  const localRef = useRef<HTMLElement | null>(null);
  const onVisibleRef = useRef(onVisible);
  onVisibleRef.current = onVisible;

  useEffect(() => {
    if (collapsed || entry !== undefined) return;
    const node = localRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      onVisibleRef.current();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((item) => item.isIntersecting)) {
          observer.disconnect();
          onVisibleRef.current();
        }
      },
      { root: scrollRoot.current, rootMargin: "400px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [collapsed, entry, scrollRoot]);

  const badge = STATUS_BADGE[file.status];
  const displayPath = formatPathForDisplay(file.path);

  return (
    <article
      className={`review-file-card${collapsed ? " review-file-card--collapsed" : ""}${file.reviewed ? " review-file-card--reviewed" : ""}`}
      data-review-path={file.path}
      ref={(el) => {
        localRef.current = el;
        onRegisterElement(el);
      }}
    >
      <header className="review-panel__file-header review-file-card__header">
        <button
          type="button"
          className="icon-button review-file-card__collapse"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${displayPath}` : `Collapse ${displayPath}`}
          onClick={onToggleCollapse}
        >
          {collapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}
        </button>
        <span
          className={`review-file-card__status review-file-card__status--${file.status}`}
          title={badge.label}
        >
          {badge.letter}
        </span>
        <button
          type="button"
          className="review-file-card__path-button"
          title={displayPath}
          onClick={onToggleCollapse}
        >
          <span className="review-panel__file-path">
            <PathLabel path={file.path} />
          </span>
        </button>
        {file.lines ? (
          <span className="review-panel__totals">
            <span className="review-panel__added">+{file.lines.added}</span>
            <span className="review-panel__removed">-{file.lines.removed}</span>
          </span>
        ) : null}
        <span className="review-panel__toolbar-spacer" />
        <div className="review-file-card__actions">
          {stageActions.map((action) => (
            <button
              key={action}
              type="button"
              className="button button--ghost review-file-card__stage"
              disabled={busy || stale || file.status === "conflicted"}
              onClick={() => onStage(action)}
            >
              {action === "stage" ? "Stage" : "Unstage"}
            </button>
          ))}
          <label className="review-file-card__reviewed" title="Mark as reviewed">
            <input
              type="checkbox"
              className="diff-panel__reviewed-checkbox"
              checked={file.reviewed}
              disabled={busy || stale}
              aria-label={`Mark ${file.path} reviewed`}
              data-testid={includeTestIds ? `diff-panel-reviewed-${file.path}` : undefined}
              onChange={onToggleReviewed}
            />
          </label>
          {file.status !== "deleted" ? (
            <button
              className="icon-button review-panel__open-file"
              type="button"
              aria-label="Open in Files"
              title="Open in Files"
              onClick={onOpen}
            >
              <FileIcon />
            </button>
          ) : null}
        </div>
      </header>
      {!collapsed ? (
        <div className="review-file-card__body">
          {file.previousPath ? (
            <div className="review-panel__rename">
              Renamed from {formatPathForDisplay(file.previousPath)}
            </div>
          ) : null}
          {entry === "loading" || entry === undefined ? (
            <div className="review-file-card__loading">Loading diff…</div>
          ) : entry.state === "available" ? (
            <>
              <CoverageNotice coverage={entry.coverage} />
              {entry.summary ? <p className="review-panel__summary">{entry.summary}</p> : null}
              {entry.patch ? (
                <section className="review-panel__patch-section" aria-label="Diff">
                  <InlineDiff
                    diff={entry.patch}
                    language={extensionToLanguage(file.path)}
                    unmodifiedGaps
                  />
                </section>
              ) : entry.summary ? null : (
                <p className="review-file-card__loading">
                  No text diff is available for this file.
                </p>
              )}
            </>
          ) : (
            <ReviewIssueBanner issue={entry} onRefresh={onRefresh} />
          )}
        </div>
      ) : null}
    </article>
  );
}

type ScopeOptionId = "turn" | "selected-turn" | "uncommitted" | "unstaged" | "staged" | "branch";

const SCOPE_LABELS: Record<ScopeOptionId, string> = {
  turn: "Last Turn",
  "selected-turn": "Selected Turn",
  uncommitted: "Uncommitted",
  unstaged: "Unstaged",
  staged: "Staged",
  branch: "Branch",
};

const SCOPE_OPTIONS: readonly {
  readonly id: ScopeOptionId;
  readonly label: string;
  readonly startsGroup?: boolean;
}[] = [
  { id: "turn", label: SCOPE_LABELS.turn },
  { id: "selected-turn", label: SCOPE_LABELS["selected-turn"] },
  { id: "uncommitted", label: SCOPE_LABELS.uncommitted, startsGroup: true },
  { id: "unstaged", label: SCOPE_LABELS.unstaged },
  { id: "staged", label: SCOPE_LABELS.staged },
  { id: "branch", label: SCOPE_LABELS.branch, startsGroup: true },
];

/** A path with its folder muted, like Codex's file header. */
function PathLabel({ path }: { readonly path: string }) {
  const display = formatPathForDisplay(path);
  if (display !== path) return <>{display}</>;
  const slash = path.lastIndexOf("/");
  return slash < 0 ? (
    <>{path}</>
  ) : (
    <>
      <span className="review-panel__file-dir">{path.slice(0, slash + 1)}</span>
      {path.slice(slash + 1)}
    </>
  );
}

function lineTotals(files: readonly ReviewFileEntry[]) {
  return files.reduce(
    (total, file) => ({
      added: total.added + (file.lines?.added ?? 0),
      removed: total.removed + (file.lines?.removed ?? 0),
    }),
    { added: 0, removed: 0 },
  );
}

function ReviewIssueBanner({
  issue,
  onRefresh,
}: {
  readonly issue: ReviewIssue;
  readonly onRefresh: () => void;
}) {
  return (
    <div
      className="review-panel__issue"
      data-testid={issue.state === "stale" ? "review-stale" : "review-issue"}
      role="status"
    >
      <p>{issue.message}</p>
      <button className="button" type="button" onClick={onRefresh}>
        {issue.state === "stale" ? "Refresh comparison" : "Retry"}
      </button>
    </div>
  );
}

function CoverageNotice({ coverage }: { readonly coverage: ReviewCoverage }) {
  if (coverage.state === "complete" && coverage.notes.length === 0) return null;
  return (
    <details className="review-panel__coverage" data-testid="review-coverage">
      <summary>
        {coverage.state === "partial" ? "Comparison has limits" : "Comparison details"}
      </summary>
      {coverage.notes.length ? (
        <ul>
          {coverage.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      ) : (
        <p>Some changes could not be included.</p>
      )}
    </details>
  );
}

function formatCaptureTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const TREE_VISIBLE_KEY = "pi-gui.review-tree-visible.v2";

/** Single-column continuous scroll by default; optional jump-to-file tree toggles on demand. */
function useReviewTreeVisible() {
  const [visible, setVisible] = useState(() => {
    try {
      return localStorage.getItem(TREE_VISIBLE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const update = useCallback((next: boolean) => {
    setVisible(next);
    try {
      localStorage.setItem(TREE_VISIBLE_KEY, String(next));
    } catch {
      // The toggle still applies for this window when preferences cannot be saved.
    }
  }, []);
  return [visible, update] as const;
}
