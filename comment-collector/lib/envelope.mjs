// 评论信封的纯函数：签名原文、commentId、结构校验、钱包验签、时间容差。
// 信封契约见 README「信封格式 / Envelope format」。改格式须同步发送端与收集器。
// 全部可离线测，不联网、不花 gas。
import { createHash } from 'node:crypto';
import { verifyMessage } from 'ethers';

export const ENVELOPE_VERSION = 1;
export const ENVELOPE_KIND = 'tapeno1-comment';
/** 整条信封 JSON 明文 ≤ 2,700 字节（免费层上限约 2,800）。 */
export const MAX_ENVELOPE_BYTES = 2700;
/** createdAt 与收到时间之差 > 10 分钟拒收（防重放旧评论）。 */
export const TIME_TOLERANCE_SEC = 600;

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SIG_RE = /^0x[0-9a-fA-F]{130}$/;

/**
 * 签名原文（personal_sign，EIP-191），字段顺序与换行固定。
 * Sign text for personal_sign (EIP-191); field order and newlines are fixed by the contract.
 */
export function SIGN_TEXT({ filmId, text, createdAt }) {
  return `TapeNO.1 评论\nfilm: ${filmId}\ncreatedAt: ${createdAt}\ntext:\n${text}`;
}

/** 按 v,kind,film,address,text,createdAt,sig 固定键序序列化（与输入对象的键序无关）。 */
export function canonicalEnvelope(envelope) {
  return {
    v: envelope.v,
    kind: envelope.kind,
    film: envelope.film,
    address: envelope.address,
    text: envelope.text,
    createdAt: envelope.createdAt,
    sig: envelope.sig,
  };
}

/**
 * id（去重键）：对固定键序 JSON.stringify 后的 SHA-256 hex。
 * 与 fork 的 web/shared/comments.js 的 commentId() 同一算法。
 */
export function commentId(envelope) {
  const json = JSON.stringify(canonicalEnvelope(envelope));
  return createHash('sha256').update(json, 'utf8').digest('hex');
}

/**
 * 解析并校验信封结构。返回 { ok:true, envelope } 或 { ok:false, reason }。
 * reason: 'not-json' | 'not-object' | 'bad-version' | 'bad-kind' | 'bad-film'
 *       | 'bad-address' | 'bad-text' | 'bad-created-at' | 'bad-sig' | 'too-long'
 */
export function parseEnvelope(rawText) {
  if (typeof rawText !== 'string' || Buffer.byteLength(rawText, 'utf8') > MAX_ENVELOPE_BYTES) {
    return { ok: false, reason: 'too-long' };
  }
  let envelope;
  try {
    envelope = JSON.parse(rawText);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return { ok: false, reason: 'not-object' };
  }
  if (envelope.v !== ENVELOPE_VERSION) return { ok: false, reason: 'bad-version' };
  if (envelope.kind !== ENVELOPE_KIND) return { ok: false, reason: 'bad-kind' };
  if (typeof envelope.film !== 'string' || envelope.film.length === 0) return { ok: false, reason: 'bad-film' };
  if (typeof envelope.address !== 'string' || !ADDRESS_RE.test(envelope.address)) return { ok: false, reason: 'bad-address' };
  if (typeof envelope.text !== 'string' || envelope.text.trim().length === 0) return { ok: false, reason: 'bad-text' };
  if (!Number.isSafeInteger(envelope.createdAt)) return { ok: false, reason: 'bad-created-at' };
  if (typeof envelope.sig !== 'string' || !SIG_RE.test(envelope.sig)) return { ok: false, reason: 'bad-sig' };
  return { ok: true, envelope };
}

/**
 * 验钱包签名 + 时间容差。返回 { ok:true } 或 { ok:false, reason }。
 * reason: 'bad-signature' | 'address-mismatch' | 'time-out-of-range'
 * nowSec 可注入，便于离线测试。
 */
export function verifyEnvelope(envelope, nowSec) {
  const message = SIGN_TEXT({ filmId: envelope.film, text: envelope.text, createdAt: envelope.createdAt });
  let recovered;
  try {
    recovered = verifyMessage(message, envelope.sig);
  } catch {
    return { ok: false, reason: 'bad-signature' };
  }
  if (recovered.toLowerCase() !== envelope.address.toLowerCase()) {
    return { ok: false, reason: 'address-mismatch' };
  }
  if (Math.abs(nowSec - envelope.createdAt) > TIME_TOLERANCE_SEC) {
    return { ok: false, reason: 'time-out-of-range' };
  }
  return { ok: true };
}
