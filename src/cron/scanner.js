// src/cron/scanner.js

import { fetchCakeStatement } from '../cake/parser.js';
import {
  getActiveSources,
  getSourceById,
  loadRecentTxHashes,
  insertTransactionsBatch,
  updateSourceScanState,
  markTransactionsNotifiedByHashes,
  insertScanLog,
} from '../db/queries.js';

const DEFAULT_MAX_PAGES_INITIAL = 5;
const DEFAULT_MAX_PAGES_INCREMENTAL = 3;
const MAX_SOURCES_PER_CRON = 5;

function shouldNotifyTx(source, tx) {
  const notifyType = source.notify_type || 'all';
  if (notifyType !== 'all' && tx.txType !== notifyType) return false;
  const minAmount = Number(source.min_amount || 0);
  if (minAmount > 0 && Math.abs(tx.amount) < minAmount) return false;
  return true;
}

export async function scanSingleSource(env, source, options = {}) {
  const {
    notifyCallback = null,
    maxPagesInitial = DEFAULT_MAX_PAGES_INITIAL,
    maxPagesIncremental = DEFAULT_MAX_PAGES_INCREMENTAL,
    sendInitialSummary = true,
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

    // Lần đầu sync đánh dấu notified=1 để tránh spam hàng loạt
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

    const orderedNewTxs = [...newlyInserted].sort((a, b) => a.txTimestamp - b.txTimestamp);

    if (typeof notifyCallback === 'function') {
      if (isInitialSync) {
        if (sendInitialSummary && orderedNewTxs.length > 0) {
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
    };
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

export async function runScheduledScan(env, options = {}) {
  if (!env?.DB) {
    throw new Error('Thiếu D1 binding `env.DB`.');
  }

  const { sourceId = null, chatId = null } = options;

  let activeSources = [];
  if (sourceId !== null && sourceId !== undefined && chatId !== null) {
    const one = await getSourceById(env.DB, sourceId, chatId);
    if (one) activeSources = [one];
  } else {
    activeSources = await getActiveSources(env.DB, chatId, MAX_SOURCES_PER_CRON);
  }

  const results = [];
  for (const source of activeSources) {
    const scanResult = await scanSingleSource(env, source, options);
    results.push(scanResult);
  }

  const succeeded = results.filter((r) => r.ok).length;
  return {
    totalSources: activeSources.length,
    succeeded,
    failed: activeSources.length - succeeded,
    results,
  };
}
