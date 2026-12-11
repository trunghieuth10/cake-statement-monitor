// src/index.js

import { extractEncodedId, fetchCakeStatement } from './cake/parser.js';
import {
  ensureSchema,
  upsertCakeSource,
  getSourcesByChat,
  updateSourceSettings,
  setAllSourcesActiveForChat,
  getSourceById,
  deleteCakeSource,
  getPeriodReportStats,
  getDailySeriesForChat,
  searchTransactionsForChat,
  getTransactionsForExport,
} from './db/queries.js';
import { runScheduledScan, scanSingleSource, backfillSourceHistory } from './cron/scanner.js';
import { extractTokenFromRequest, verifyMagicToken } from './telegram/auth.js';
import { handleTelegramWebhook, sendNotifyEvent } from './telegram/bot.js';
import {
  handleGetTransactions,
  handleGetAnalytics,
  handleExportCsv,
} from './api/analytics.js';
import { renderAppHtml } from './ui/page.js';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function authenticateApi(request, env) {
  const token = extractTokenFromRequest(request);
  const verified = await verifyMagicToken(token, env.AUTH_SECRET);
  if (!verified.valid) return null;
  return verified.payload;
}

async function addAndSyncSource(env, chatId, rawUrlOrId, meta = {}) {
  const encodedId = extractEncodedId(rawUrlOrId);
  const sourceUrl = `https://statement.cake.vn/view?encoded_id=${encodedId}`;

  const preview = await fetchCakeStatement(encodedId, { maxPages: 1 });
  const g = preview.groupInfo || {};

  const source = await upsertCakeSource(env.DB, {
    chatId,
    chatType: meta.chatType || 'private',
    chatTitle: meta.chatTitle || null,
    encodedId,
    sourceUrl,
    aliasName: meta.aliasName || g.group_name || `Quỹ ${encodedId.slice(0, 6)}`,
    ownerName: g.owner_name || null,
    accountId: g.account_id || null,
    balance: g.balance || 0,
    totalIncome: g.total_income || 0,
    totalExpense: g.total_expense || 0,
    notifyType: meta.notifyType || 'all',
    minAmount: meta.minAmount || 0,
  });

  await scanSingleSource(env, source, {
    notifyCallback: (ev) => sendNotifyEvent(env, ev),
    sendInitialSummary: Boolean(meta.sendInitialSummary),
  });

  return source;
}

const botDeps = {
  addSource: (env, chatId, url, meta) =>
    addAndSyncSource(env, chatId, url, { ...meta, sendInitialSummary: true }),
  getSourcesStatus: (env, chatId) => getSourcesByChat(env.DB, chatId),
  scanChatSources: (env, chatId) =>
    runScheduledScan(env, {
      chatId,
      notifyCallback: (ev) => sendNotifyEvent(env, ev),
    }),
  setNotificationsPaused: (env, chatId, paused) =>
    setAllSourcesActiveForChat(env.DB, chatId, !paused),
  getPeriodReport: (env, chatId, startTs) => getPeriodReportStats(env.DB, chatId, startTs),
  getDailySeries: (env, chatId, startTs) => getDailySeriesForChat(env.DB, chatId, startTs),
  searchTransactions: (env, chatId, kw, limit) => searchTransactionsForChat(env.DB, chatId, kw, limit),
  getExportRows: (env, chatId, startTs) => getTransactionsForExport(env.DB, chatId, startTs),
};

export default {
  async fetch(request, env, ctx) {
    if (env?.DB) await ensureSchema(env.DB);
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/telegram/webhook') {
      return handleTelegramWebhook(request, env, ctx, botDeps);
    }

    if (pathname === '/' && request.method === 'GET') {
      const token = url.searchParams.get('token');
      let initialContext = {};
      if (token) {
        const verified = await verifyMagicToken(token, env.AUTH_SECRET);
        if (verified.valid) {
          initialContext = {
            token,
            chatTitle: verified.payload.chat_title,
            chatType: verified.payload.chat_type,
          };
        } else {
          initialContext = { error: 'Liên kết đăng nhập đã hết hạn hoặc không hợp lệ.' };
        }
      }
      return new Response(renderAppHtml(initialContext), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    if (pathname.startsWith('/api/')) {
      const auth = await authenticateApi(request, env);
      if (!auth) return json({ error: 'Unauthorized' }, 401);

      if (pathname === '/api/sources' && request.method === 'GET') {
        const items = await getSourcesByChat(env.DB, auth.chat_id);
        return json({ items });
      }

      if (pathname === '/api/sources' && request.method === 'POST') {
        try {
          const body = await request.json();
          const source = await addAndSyncSource(env, auth.chat_id, body.source_url, {
            chatType: auth.chat_type,
            chatTitle: auth.chat_title,
            aliasName: body.alias_name,
            notifyType: body.notify_type,
            minAmount: body.min_amount,
            sendInitialSummary: false,
          });
          return json({ ok: true, source }, 201);
        } catch (err) {
          return json({ error: err.message }, 400);
        }
      }

      const sourceMatch = pathname.match(/^\/api\/sources\/(\d+)$/);
      if (sourceMatch) {
        const sourceId = Number(sourceMatch[1]);
        if (request.method === 'PATCH') {
          const body = await request.json();
          const updated = await updateSourceSettings(env.DB, sourceId, auth.chat_id, {
            aliasName: body.alias_name,
            notifyType: body.notify_type,
            minAmount: body.min_amount,
            isActive: body.is_active,
          });
          return updated ? json({ ok: true, source: updated }) : json({ error: 'Not found' }, 404);
        }
        if (request.method === 'DELETE') {
          await deleteCakeSource(env.DB, sourceId, auth.chat_id);
          return json({ ok: true });
        }
      }

      const backfillMatch = pathname.match(/^\/api\/sources\/(\d+)\/backfill$/);
      if (backfillMatch && request.method === 'POST') {
        const source = await getSourceById(env.DB, Number(backfillMatch[1]), auth.chat_id);
        if (!source) return json({ error: 'Not found' }, 404);
        try {
          const res = await backfillSourceHistory(env, source, { maxPages: 25 });
          return json(res);
        } catch (err) {
          return json({ error: err.message }, 500);
        }
      }

      const scanOneMatch = pathname.match(/^\/api\/sources\/(\d+)\/scan$/);
      if (scanOneMatch && request.method === 'POST') {
        const res = await runScheduledScan(env, {
          chatId: auth.chat_id,
          sourceId: Number(scanOneMatch[1]),
          notifyCallback: (ev) => sendNotifyEvent(env, ev),
        });
        return json(res.results?.[0] || { ok: false, error: 'Source not found' });
      }

      if (pathname === '/api/scan' && request.method === 'POST') {
        const res = await runScheduledScan(env, {
          chatId: auth.chat_id,
          notifyCallback: (ev) => sendNotifyEvent(env, ev),
        });
        return json(res);
      }

      if (pathname === '/api/transactions' && request.method === 'GET') {
        return handleGetTransactions(request, env, auth);
      }
      if (pathname === '/api/analytics' && request.method === 'GET') {
        return handleGetAnalytics(request, env, auth);
      }
      if (pathname === '/api/export/csv' && request.method === 'GET') {
        return handleExportCsv(request, env, auth);
      }

      return json({ error: 'Not Found' }, 404);
    }

    return new Response('Not Found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      if (env?.DB) await ensureSchema(env.DB);
      await runScheduledScan(env, {
        notifyCallback: (ev) => sendNotifyEvent(env, ev),
      });
    })());
  },
};
