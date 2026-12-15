// 管理 API 鉴权与请求体上限（2026-12-14 安全补强）。
// 背景：admin API 原本无认证、仅靠绑 127.0.0.1；一旦经隧道/代理暴露，
// 任何人都能批准评论、拉黑地址。现支持 COLLECTOR_ADMIN_TOKEN 环境变量：
// 设置后所有管理接口（含 /health 的详细版）必须带 Authorization: Bearer <token>；
// 未设置时维持仅 localhost 的旧行为并在启动日志报警，对外暴露前必须设置。
import { timingSafeEqual } from 'node:crypto';

export const MAX_ADMIN_BODY_BYTES = 64 * 1024;

export function isAuthorized(req, token) {
  if (!token) return true; // 未配置 token：仅 localhost 旧行为，启动时已报警
  const header = req?.headers?.authorization ?? '';
  const match = /^Bearer (.+)$/.exec(header);
  if (!match) return false;
  const given = Buffer.from(match[1]);
  const expected = Buffer.from(token);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(given, expected);
}

export function readBodyLimited(req, maxBytes = MAX_ADMIN_BODY_BYTES) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        const err = new Error('body-too-large');
        err.code = 'BODY_TOO_LARGE';
        rejectBody(err);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}
