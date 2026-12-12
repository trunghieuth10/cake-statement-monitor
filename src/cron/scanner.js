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
  updateSourceBackfillState,
  markTransactionsNotifiedByHashes,
  insertScanLog,
} from '../db/queries.js';

const DEFAULT_MAX_PAGES_INITIAL = 5;
const DEFAULT_MAX_PAGES_INCREMENTAL = 3;
const MAX_FEEDS_PER_CRON = 5;

export function shouldNotifyTx(source, tx) {
  if (Number(source?.notify_enabled ?? 1) === 0) return false;
  const notifyType = source?.notify_type || 'all';
  if (notifyType !== 'all' && tx.txType !== notifyType) return false;
  const minAmount = Number(source?.min_amount || 0);
  if (minAmount > 0 && Math.abs(tx.amount) < minAmount) return false;
  return true;
}

export function isSourceDueForScan(source, nowSec = Math.floor(Date.now() / 1000)) {
  if (!source || Number(source.is_active ?? 1) === 0) return false;
  if (!source.last_scan_at) return true;
  const intervalMin = Math.max(1, Number(source.scan_interval_minutes || 5));
  return (nowSec - Number(source.last_scan_at)) >= (intervalMin * 60 - 15);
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
  await updateSourceScanState(env.DB, source.id, {
    ownerName: g.owner_name ?? null,
    accountId: g.account_id ?? null,
    balance: g.balance ?? null,
    totalIncome: g.total_income ?? null,
    totalExpense: g.total_expense ?? null,
    lastError: null,
    clearInitialSync: true,
  });

  if (isInitialSync) {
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
  });

  return {
    sourceId: source.id,
    encodedId: source.encoded_id,
    ok: true,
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

    await updateSourceScanState(env.DB, source.id, {
      lastError: message.slice(0, 500),
      clearInitialSync: false,
    });

    await insertScanLog(env.DB, {
      sourceId: source.id,
      status: 'error',
      newTxCount: 0,
      durationMs: Date.now() - startMs,
      errorMessage: message.slice(0, 500),
    });

    return {
      sourceId: source.id,
      encodedId: source.encoded_id,
      ok: false,
      error: message,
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

  const startCursor = source.backfill_cursor || null;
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

  return {
    ok: true,
    sourceId: source.id,
    pagesFetched: statement.pagesFetched,
    fetchedCount: statement.transactions.length,
    insertedCount: newlyInserted.length,
    hasMore: !backfillDone,
    backfillDone,
  };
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
    for (const source of activeSources.slice(0, MAX_FEEDS_PER_CRON)) {
      const scanResult = await scanSingleSource(env, source, options);
      results.push(scanResult);
    }
  } else {
    // Cron toàn hệ thống: gom nhóm theo encoded_id để chỉ gọi Cake 1 lần / quỹ trùng URL
    const groups = groupSourcesByEncodedId(activeSources);
    const dueGroups = (dueOnly ? groups.filter((g) => g.isDue) : groups).slice(0, MAX_FEEDS_PER_CRON);

    for (const grp of dueGroups) {
      const startMs = Date.now();
      const subscribers = await getSourcesByEncodedId(env.DB, grp.encodedId);
      if (!subscribers.length) continue;

      const hasInitial = subscribers.some((s) => Number(s.is_initial_sync) === 1);
      const maxPages = hasInitial ? DEFAULT_MAX_PAGES_INITIAL : DEFAULT_MAX_PAGES_INCREMENTAL;

      try {
        const stopOnHashes = hasInitial ? new Set() : await loadRecentTxHashes(env.DB, subscribers[0].id);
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
        for (const sub of subscribers) {
          await updateSourceScanState(env.DB, sub.id, {
            lastError: message.slice(0, 500),
            clearInitialSync: false,
          });
          await insertScanLog(env.DB, {
            sourceId: sub.id,
            status: 'error',
            newTxCount: 0,
            durationMs: Date.now() - startMs,
            errorMessage: message.slice(0, 500),
          });
          results.push({ sourceId: sub.id, encodedId: grp.encodedId, ok: false, error: message });
        }
      }
    }

    const pendingBackfill = activeSources.find(
      (s) => Number(s.backfill_done) === 0 && s.backfill_cursor
    );
    if (pendingBackfill) {
      try {
        await backfillSourceHistory(env, pendingBackfill, { maxPages: 10 });
      } catch (err) {
        console.error('Background backfill error:', err);
      }
    }
  }

  const succeeded = results.filter((r) => r.ok).length;
  return {
    totalSources: results.length,
    succeeded,
    failed: results.length - succeeded,
    results,
  };
}
