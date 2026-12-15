#!/usr/bin/env node
// TapeNO.1 评论收集器：只收、不审、不发指针。
// 启动：加载或新建免费层身份 → 公开加密公钥 → 订阅实时消息 → 每条解密后走 ingest 流水线入队。
// HTTP API（只绑 127.0.0.1）供管理后台取待审队列、批复、管黑名单，见 README。
// 部署时请保持 HTTP API 只绑本机或内网，不要直接暴露到公网。
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { subscribeNotices } from '@taperelay/client';
import { loadOrCreateIdentity, ensurePublishedKey, nowSec } from './lib/identity.mjs';
import { QueueStore } from './lib/queue.mjs';
import { ingestEnvelope } from './lib/ingest.mjs';
import { isAuthorized, readBodyLimited } from './lib/admin-auth.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const ADMIN_TOKEN = process.env.COLLECTOR_ADMIN_TOKEN || '';
if (!ADMIN_TOKEN) console.warn('⚠ COLLECTOR_ADMIN_TOKEN 未设置：管理 API 无认证、仅靠 127.0.0.1 绑定；经隧道/代理对外暴露前必须设置该环境变量');
const PORT = Number(process.env.PORT || 8787);
const HOST = '127.0.0.1';
const DATA_DIR = resolve(ROOT, process.env.DATA_DIR || 'data');
const IDENTITY_FILE = resolve(ROOT, process.env.IDENTITY_FILE || '.data/collector-identity.json');
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

const log = (msg) => console.log(`[${new Date().toISOString()}] ${msg}`);
const warn = (msg) => console.warn(`[${new Date().toISOString()}] ${msg}`);

const id = loadOrCreateIdentity(IDENTITY_FILE);
if (id.created) log(`✓ 新收集器身份已保存到 ${IDENTITY_FILE}（0600，备份好，丢了就收不到发给旧地址的评论）`);
const keyStatus = await ensurePublishedKey(id);
log(`✓ 加密公钥已公开（${keyStatus}）`);
log(`收集器地址 / collector account:\n  ${id.account}`);

const store = new QueueStore(DATA_DIR);
log(`队列：${store.pending().length} 条待审，黑名单 ${store.blockedList().length} 个地址（${DATA_DIR}）`);

// 免费层无离线暂存（尖刺 1）：只有在线时收到的消息才会进队列，离线期间发的会丢。
const seenNoticeIds = new Set();
const stop = subscribeNotices(fetch, id.auth, {
  keyPair: id.keyPair, // 收到就在本机核对签名并解密
  now: nowSec,
  onNotice: (n) => {
    if (seenNoticeIds.has(n.id)) return; // 重连时可能重复推，按免费层消息 id 去重
    seenNoticeIds.add(n.id);
    const now = nowSec();
    const r = ingestEnvelope(store, n.text ?? '', now);
    if (r.ok) {
      log(`✓ 入队 ${r.id} from ${n.from}`);
    } else {
      warn(`✗ 丢弃消息 ${n.id} from ${n.from}：${r.reason}`);
    }
  },
  onError: (e) => warn(`⚠ 订阅出错（会自动重连）：${e.message ?? e}`),
});
log('📡 正在收评论…（Ctrl+C 退出）');

// ---- HTTP API（只绑 127.0.0.1，不对外暴露）----
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const readBody = (req) => readBodyLimited(req); // 64KB 上限，超限抛 BODY_TOO_LARGE

const server = http.createServer(async (req, res) => {
  try {
    if (!isAuthorized(req, ADMIN_TOKEN)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    const path = url.pathname;

    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, { ok: true, account: id.account, pending: store.pending().length, blocked: store.blockedList().length });
      return;
    }
    if (req.method === 'GET' && path === '/queue') {
      sendJson(res, 200, { pending: store.pending() });
      return;
    }
    const decision = path.match(/^\/queue\/([0-9a-f]{64})\/(approve|reject)$/);
    if (req.method === 'POST' && decision) {
      const [, commentId, action] = decision;
      const ok = store.setStatus(commentId, action === 'approve' ? 'approved' : 'rejected');
      if (!ok) { sendJson(res, 404, { ok: false, error: 'not-found' }); return; }
      log(`${action === 'approve' ? '批准' : '拒绝'} ${commentId}`);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (req.method === 'GET' && path === '/blocklist') {
      sendJson(res, 200, { blocked: store.blockedList() });
      return;
    }
    if (req.method === 'POST' && path === '/blocklist') {
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (e) {
        if (e?.code === 'BODY_TOO_LARGE') { sendJson(res, 413, { ok: false, error: 'body-too-large' }); return; }
        sendJson(res, 400, { ok: false, error: 'bad-json' }); return;
      }
      if (typeof body?.address !== 'string' || !ADDRESS_RE.test(body.address)) {
        sendJson(res, 400, { ok: false, error: 'bad-address' });
        return;
      }
      store.block(body.address);
      log(`拉黑 ${body.address.toLowerCase()}`);
      sendJson(res, 200, { ok: true });
      return;
    }
    const unblock = path.match(/^\/blocklist\/(0x[0-9a-fA-F]{40})$/);
    if (req.method === 'DELETE' && unblock) {
      store.unblock(unblock[1]);
      log(`解封 ${unblock[1].toLowerCase()}`);
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 404, { ok: false, error: 'not-found' });
  } catch (e) {
    warn(`HTTP 出错：${e.message ?? e}`);
    sendJson(res, 500, { ok: false, error: 'internal' });
  }
});

server.listen(PORT, HOST, () => {
  log(`HTTP API 监听 http://${HOST}:${PORT}（仅本机）`);
});

function shutdown(signal) {
  log(`收到 ${signal}，正在退出…`);
  stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
