// src/cron/scanner.js

import { fetchCakeStatement } from '../cake/parser.js';
import {
  getActiveSources,
  getSourceById,
  getSourceByIdAdmin,
  getSourcesByEncodedId,
  loadRecentTxHashes,
  insertTransactionsBatch,
  updateSourceScanState,
  recordSourceScanError,
  updateSourceBackfillState,
  markTransactionsNotifiedByHashes,
  insertScanLog,
  getScanPolicy,
  maybeAutoPruneScanLogs,
} from '../db/queries.js';

const DEFAULT_MAX_PAGES_INITIAL = 5;
const DEFAULT_MAX_PAGES_INCREMENTAL = 2;
const MAX_FEEDS_PER_CRON = 5;
const MAX_FEEDS_MANUAL_SCAN = 12;
export const MAX_CONSECUTIVE_SCAN_ERRORS = 3;

export function shouldNotifyTx(source, tx) {
  if (Number(source?.notify_enabled ?? 1) === 0) return false;
  const notifyType = source?.notify_type || 'all';
  if (notifyType !== 'all' && tx.txType !== notifyType) return false;
  const amt = Number(tx?.amount);
  if (!Number.isFinite(amt)) return false;
  const minAmount = Number(source?.min_amount || 0);
  if (minAmount > 0 && Math.abs(amt) < minAmount) return false;
  return true;
}

export function isSourceDueForScan(source, nowSec = Math.floor(Date.now() / 1000)) {
  if (!source || Number(source.is_active ?? 1) === 0) return false;
  if (!source.last_scan_at) return true;
  const intervalMin = Math.max(1, Number(source.scan_interval_minutes || 5));
  return (nowSec - Number(source.last_scan_at)) >= (intervalMin * 60 - 15);
}

export function computeCommonStopHashes(hashSets = []) {
  if (!Array.isArray(hashSets) || hashSets.length === 0) return new Set();
  const normalized = hashSets.map((set) => (set instanceof Set ? set : new Set(set || [])));
  if (normalized.some((set) => set.size === 0)) return new Set();
  normalized.sort((a, b) => a.size - b.size);
  const [smallest, ...rest] = normalized;
  const common = new Set();
  for (const h of smallest) {
    if (rest.every((set) => set.has(h))) common.add(h);
  }
  return common;
}

export function groupSourcesByEncodedId(sources, nowSec = Math.floor(Date.now() / 1000)) {
  const groups = new Map();
  for (const src of sources || []) {
    if (!src?.encoded_id || Number(src.is_active ?? 1) === 0) continue;
    if (!groups.has(src.encoded_id)) {
      groups.set(src.encoded_id, {
        encodedId: src.encoded_id,
        subscribers: [],
        minIntervalMin: Infinity,
        lastGroupScanAt: 0,
        hasNeverScanned: false,
      });
    }
    const g = groups.get(src.encoded_id);
    g.subscribers.push(src);
    const interval = Math.max(1, Number(src.scan_interval_minutes || 5));
    if (interval < g.minIntervalMin) g.minIntervalMin = interval;
    if (!src.last_scan_at) {
      g.hasNeverScanned = true;
    } else {
      const ts = Number(src.last_scan_at);
      if (ts > g.lastGroupScanAt) g.lastGroupScanAt = ts;
    }
  }

  const result = [];
  for (const g of groups.values()) {
    const isDue = g.hasNeverScanned || (nowSec - g.lastGroupScanAt) >= (g.minIntervalMin * 60 - 15);
    result.push({ ...g, isDue });
  }
  return result;
}

export async function applyStatementToSource(env, source, statement, options = {}) {
  const { notifyCallback = null, sendInitialSummary = true, startMs = Date.now() } = options;
  const isInitialSync = Number(source.is_initial_sync) === 1;

  const newlyInserted = await insertTransactionsBatch(
    env.DB,
    source.id,
    source.chat_id,
    statement.transactions,
    isInitialSync
  );

  const g = statement.groupInfo || {};
  const partialError = statement.partialError ? String(statement.partialError) : null;
  await updateSourceScanState(env.DB, source.id, {
    ownerName: g.owner_name ?? null,
    accountId: g.account_id ?? null,
    balance: g.balance ?? null,
    totalIncome: g.total_income ?? null,
    totalExpense: g.total_expense ?? null,
    lastError: partialError,
    clearInitialSync: true,
  });

  if (isInitialSync || (partialError && statement.nextCursor)) {
    await updateSourceBackfillState(env.DB, source.id, {
      backfillCursor: statement.nextCursor,
      backfillDone: !statement.nextCursor,
    });
  }

  const orderedNewTxs = [...newlyInserted].sort((a, b) => a.txTimestamp - b.txTimestamp);

  if (typeof notifyCallback === 'function') {
    if (isInitialSync) {
      if (sendInitialSummary && orderedNewTxs.length > 0 && Number(source.notify_enabled ?? 1) !== 0) {
        await notifyCallback({
          type: 'initial_summary',
          source,
          groupInfo: statement.groupInfo,
          totalSaved: orderedNewTxs.length,
        });
      }
    } else if (orderedNewTxs.length > 0) {
      const toNotify = orderedNewTxs.filter((tx) => shouldNotifyTx(source, tx));
      if (toNotify.length > 5) {
        await notifyCallback({
          type: 'batch_summary',
          source,
          groupInfo: statement.groupInfo,
          transactions: toNotify,
        });
      } else {
        for (const tx of toNotify) {
          await notifyCallback({
            type: 'new_transaction',
            source,
            groupInfo: statement.groupInfo,
            transaction: tx,
          });
        }
      }
      await markTransactionsNotifiedByHashes(
        env.DB,
        source.id,
        orderedNewTxs.map((t) => t.txHash)
      );
    }
  }

  await insertScanLog(env.DB, {
    sourceId: source.id,
    status: 'success',
    newTxCount: orderedNewTxs.length,
    durationMs: Date.now() - startMs,
    errorMessage: partialError ? `[Partial] ${partialError}` : null,
  });

  return {
    sourceId: source.id,
    encodedId: source.encoded_id,
    ok: true,
    partial: Boolean(partialError),
    partialError,
    nextCursor: statement.nextCursor || null,
    isInitialSync,
    pagesFetched: statement.pagesFetched,
    stoppedEarly: statement.stoppedEarly,
    fetchedCount: statement.transactions.length,
    insertedCount: orderedNewTxs.length,
    hasMoreHistory: isInitialSync ? Boolean(statement.nextCursor) : Number(source.backfill_done) === 0,
  };
}

export async function scanSingleSource(env, source, options = {}) {
  const {
    maxPagesInitial = DEFAULT_MAX_PAGES_INITIAL,
    maxPagesIncremental = DEFAULT_MAX_PAGES_INCREMENTAL,
  } = options;

  const startMs = Date.now();
  const isInitialSync = Number(source.is_initial_sync) === 1;
  const maxPages = isInitialSync ? maxPagesInitial : maxPagesIncremental;

  try {
    const stopOnHashes = await loadRecentTxHashes(env.DB, source.id);
    const statement = await fetchCakeStatement(source.encoded_id, {
      maxPages,
      stopOnHashes,
    });
    return await applyStatementToSource(env, source, statement, { ...options, startMs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const policy = await getScanPolicy(env.DB).catch(() => ({ maxConsecutiveErrors: MAX_CONSECUTIVE_SCAN_ERRORS }));
    const maxErrors = policy.maxConsecutiveErrors || MAX_CONSECUTIVE_SCAN_ERRORS;

    const updated = await recordSourceScanError(
      env.DB,
      source.id,
      message.slice(0, 500),
      maxErrors
    );

    await insertScanLog(env.DB, {
      sourceId: source.id,
      status: 'error',
      newTxCount: 0,
      durationMs: Date.now() - startMs,
      errorMessage: message.slice(0, 500),
    });

    const consecutiveErrors = Number(updated?.consecutive_errors || 0);
    const autoPaused = consecutiveErrors >= maxErrors;
    if (consecutiveErrors === maxErrors && typeof options.notifyCallback === 'function') {
      await options.notifyCallback({
        type: 'source_auto_paused',
        source: updated,
        error: message,
        consecutiveErrors,
      }).catch((e) => console.error('Notify source_auto_paused error:', e));
    }

    return {
      sourceId: source.id,
      encodedId: source.encoded_id,
      ok: false,
      error: message,
      consecutiveErrors,
      autoPaused,
    };
  }
}

export async function backfillSourceHistory(env, source, { maxPages = 25 } = {}) {
  if (Number(source.backfill_done) === 1) {
    return {
      ok: true,
      sourceId: source.id,
      pagesFetched: 0,
      insertedCount: 0,
      hasMore: false,
      backfillDone: true,
    };
  }

  const startMs = Date.now();
  const startCursor = source.backfill_cursor || null;
  try {
    const statement = await fetchCakeStatement(source.encoded_id, {
      maxPages,
      startCursor,
    });

    const newlyInserted = await insertTransactionsBatch(
      env.DB,
      source.id,
      source.chat_id,
      statement.transactions,
      true
    );

    const backfillDone = !statement.nextCursor;
    await updateSourceBackfillState(env.DB, source.id, {
      backfillCursor: statement.nextCursor,
      backfillDone,
    });

    await insertScanLog(env.DB, {
      sourceId: source.id,
      status: 'success',
      newTxCount: newlyInserted.length,
      durationMs: Date.now() - startMs,
      errorMessage: null,
      logType: 'scan',
    }).catch(() => {});

    return {
      ok: true,
      sourceId: source.id,
      pagesFetched: statement.pagesFetched,
      fetchedCount: statement.transactions.length,
      insertedCount: newlyInserted.length,
      hasMore: !backfillDone,
      backfillDone,
    };
  } catch (err) {
    await insertScanLog(env.DB, {
      sourceId: source.id,
      status: 'error',
      newTxCount: 0,
      durationMs: Date.now() - startMs,
      errorMessage: `Backfill lỗi: ${err?.message || String(err)}`,
      logType: 'scan',
    }).catch(() => {});
    throw err;
  }
}

export async function runScheduledScan(env, options = {}) {
  if (!env?.DB) {
    throw new Error('Thiếu D1 binding `env.DB`.');
  }

  const { sourceId = null, chatId = null, dueOnly = false } = options;

  let activeSources = [];
  if (sourceId !== null && sourceId !== undefined) {
    const one = chatId !== null
      ? await getSourceById(env.DB, sourceId, chatId)
      : await getSourceByIdAdmin(env.DB, sourceId);
    if (one) activeSources = [one];
  } else {
    activeSources = await getActiveSources(env.DB, chatId, 50, { dueOnly: false });
  }

  const results = [];
  if (sourceId !== null || chatId !== null) {
    const manualCap = dueOnly ? MAX_FEEDS_PER_CRON : MAX_FEEDS_MANUAL_SCAN;
    for (const source of activeSources.slice(0, manualCap)) {
      const scanResult = await scanSingleSource(env, source, options);
      results.push(scanResult);
    }
  } else {
    // Cron toàn hệ thống: gom nhóm theo encoded_id để chỉ gọi Cake 1 lần / quỹ trùng URL
    const groups = groupSourcesByEncodedId(activeSources);
    const groupCap = dueOnly ? MAX_FEEDS_PER_CRON : MAX_FEEDS_MANUAL_SCAN;
    const dueGroups = (dueOnly ? groups.filter((g) => g.isDue) : groups).slice(0, groupCap);

    for (const grp of dueGroups) {
      const startMs = Date.now();
      const subscribers = activeSources.length < 50
        ? grp.subscribers
        : await getSourcesByEncodedId(env.DB, grp.encodedId);
      if (!subscribers.length) continue;

      const hasInitial = subscribers.some((s) => Number(s.is_initial_sync) === 1);
      const maxPages = hasInitial ? DEFAULT_MAX_PAGES_INITIAL : DEFAULT_MAX_PAGES_INCREMENTAL;

      try {
        let stopOnHashes = new Set();
        if (!hasInitial) {
          const hashSets = await Promise.all(subscribers.map((s) => loadRecentTxHashes(env.DB, s.id)));
          stopOnHashes = computeCommonStopHashes(hashSets);
        }
        const statement = await fetchCakeStatement(grp.encodedId, {
          maxPages,
          stopOnHashes,
        });

        for (const sub of subscribers) {
          const res = await applyStatementToSource(env, sub, statement, { ...options, startMs });
          results.push(res);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const policy = await getScanPolicy(env.DB).catch(() => ({ maxConsecutiveErrors: MAX_CONSECUTIVE_SCAN_ERRORS }));
        const maxErrors = policy.maxConsecutiveErrors || MAX_CONSECUTIVE_SCAN_ERRORS;
        for (const sub of subscribers) {
          const updated = await recordSourceScanError(
            env.DB,
            sub.id,
            message.slice(0, 500),
            maxErrors
          );
          await insertScanLog(env.DB, {
            sourceId: sub.id,
            status: 'error',
            newTxCount: 0,
            durationMs: Date.now() - startMs,
            errorMessage: message.slice(0, 500),
          });
          const consecutiveErrors = Number(updated?.consecutive_errors || 0);
          const autoPaused = consecutiveErrors >= maxErrors;
          if (consecutiveErrors === maxErrors && typeof options.notifyCallback === 'function') {
            await options.notifyCallback({
              type: 'source_auto_paused',
              source: updated,
              error: message,
              consecutiveErrors,
            }).catch((e) => console.error('Notify source_auto_paused error:', e));
          }
          results.push({
            sourceId: sub.id,
            encodedId: grp.encodedId,
            ok: false,
            error: message,
            consecutiveErrors,
            autoPaused,
          });
        }
      }
    }

    const hasNewTxAlerts = results.some((r) => (r.insertedCount || 0) > 0);
    const pendingBackfill = dueGroups.length <= 2 && !hasNewTxAlerts
      ? activeSources.find((s) => Number(s.backfill_done) === 0 && s.backfill_cursor)
      : null;
    if (pendingBackfill) {
      try {
        await backfillSourceHistory(env, pendingBackfill, { maxPages: 2 });
      } catch (err) {
        console.error('Background backfill error:', err);
      }
    }
  }

  await maybeAutoPruneScanLogs(env.DB).catch(() => {});

  const succeeded = results.filter((r) => r.ok).length;
  return {
    totalSources: results.length,
    succeeded,
    failed: results.length - succeeded,
    results,
  };
}
