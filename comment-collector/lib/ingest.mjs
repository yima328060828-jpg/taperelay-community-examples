// 收信流水线（可离线测的纯逻辑）：解析 → 验签 → 时间容差 → 去重 → 限流 → 黑名单 → 入队。
// 顺序与任务书一致。任何一步失败都返回 { ok:false, reason }，不进队列，由调用方记日志。
import { parseEnvelope, verifyEnvelope, commentId, TIME_TOLERANCE_SEC } from './envelope.mjs';

/** 同一 address 每 10 分钟最多 3 条进入 pending。 */
export const RATE_LIMIT_WINDOW_SEC = TIME_TOLERANCE_SEC;
export const RATE_LIMIT_MAX = 3;

export function ingestEnvelope(store, rawText, nowSec) {
  const parsed = parseEnvelope(rawText);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const envelope = parsed.envelope;

  const verified = verifyEnvelope(envelope, nowSec);
  if (!verified.ok) return { ok: false, reason: verified.reason };

  const id = commentId(envelope);
  if (store.has(id)) return { ok: false, reason: 'duplicate', id };

  const address = envelope.address.toLowerCase();
  if (store.countRecentByAddress(address, nowSec, RATE_LIMIT_WINDOW_SEC) >= RATE_LIMIT_MAX) {
    return { ok: false, reason: 'rate-limited', id };
  }
  if (store.isBlocked(address)) return { ok: false, reason: 'blocked', id };

  store.add({
    id,
    film: envelope.film,
    address,
    text: envelope.text,
    createdAt: envelope.createdAt,
    sig: envelope.sig,
    receivedAt: nowSec,
    status: 'pending',
  });
  return { ok: true, id };
}
