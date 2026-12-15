// 给一个用户身份发一条端到端加密的消息（不付 gas）。
// 发一条加密消息，改自 taperelay-community-examples 的 notify-bot 示例（MIT）。
// （尖刺 1 已验证的参考实现），未改动加密逻辑。收集器本服务只用它做冒烟测试发信。
// Send one end-to-end encrypted message to a user identity (no gas).
import { fetchSelfKey, makeSelfNotice, signSelfNotice, submitSelfNotice } from '@taperelay/client';
import { nowSec } from './identity.mjs';

/** 免费层一条消息加密后最多 4 KiB，原文约 2,800 字节。Free-layer limit: ~2,800 bytes of plain text. */
export const MAX_TEXT_BYTES = 2800;

/** 截断到字节上限，不切坏 UTF-8。Trim to a byte budget without breaking UTF-8. */
export function clip(text, max = MAX_TEXT_BYTES) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  let out = new TextDecoder().decode(bytes.subarray(0, max - 3));
  out = out.replace(/�+$/, '');
  return out + '...';
}

/** 收件人加密公钥的缓存（每个地址取一次）。Cache of recipients' encryption keys. */
export function createKeyCache({ http = fetch, ttlSec = 600 } = {}) {
  const cache = new Map();
  return async (account) => {
    const hit = cache.get(account);
    if (hit && hit.at + ttlSec > nowSec()) return hit.key;
    const { key } = await fetchSelfKey(http, account);
    cache.set(account, { key, at: nowSec() });
    return key;
  };
}

/** 做好、签好一条消息（离线也能做）。Build and sign a notice (works offline). */
export async function buildNotice(id, to, text, recipientKey, { createdAt = nowSec() } = {}) {
  const notice = makeSelfNotice({
    from: id.account, to, message: clip(text), recipientKey, ownKey: id.keyPair.publicKey, createdAt,
  });
  return signSelfNotice(id.auth, notice);
}

/** 发出去：取对方公钥 → 加密签名 → 交给自己的节点。Fetch key, seal, sign, submit. */
export async function sendText(id, to, text, { keyOf, http = fetch } = {}) {
  const recipientKey = await (keyOf ?? createKeyCache({ http }))(to);
  const signed = await buildNotice(id, to, text, recipientKey);
  return submitSelfNotice(http, id.auth, signed, { now: nowSec() });
}
