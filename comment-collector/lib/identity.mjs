// 用户身份（免费消息层）：一把签名私钥 + 一对加密密钥，存在本地 JSON 文件里。
// 身份加载/新建，改自 taperelay-community-examples 的 notify-bot 示例（MIT）。
// （尖刺 1 已验证的参考实现），未改动加密逻辑，只改了默认身份文件名相关的注释。
// User identity for the free messaging layer: a signing key plus an encryption key pair, kept in a local JSON file.
//
// 免费层不需要电路、不读链、不花 gas。身份写成 key:0x<地址>@<背书节点>，换节点就是换身份。
// The free layer needs no circuit, no chain reads and no gas. An identity looks like key:0x<address>@<host>.
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  newSelfIdentity, selfAuth, generateKeyPair, publicKeyOf, hex, fromHex,
  publishSelfKey, fetchSelfKey,
} from '@taperelay/client';

export const DEFAULT_HOST = process.env.TAPERELAY_HOST || 'relay1.taperelay.com:4246';
export const nowSec = () => Math.floor(Date.now() / 1000);

/** 漏写 key: 前缀时自动补上，地址统一小写。Add a missing "key:" prefix and lowercase the address. */
export const normalizeAddress = (s) => {
  const t = String(s ?? '').trim().toLowerCase();
  return /^0x[0-9a-f]{40}@/.test(t) ? `key:${t}` : t;
};

/** 读身份文件；没有就新建一个（文件只给自己读写）。Load the identity file, or create it. */
export function loadOrCreateIdentity(file, { host = DEFAULT_HOST } = {}) {
  if (existsSync(file)) {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return fromStored(j);
  }
  const { privateKey, account } = newSelfIdentity({ host });
  const enc = generateKeyPair();
  const stored = { account, host, privateKey: hex(privateKey), encryptionSecretKey: hex(enc.secretKey), createdAt: nowSec() };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(stored, null, 2) + '\n', { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch { /* Windows */ }
  return { ...fromStored(stored), created: true };
}

function fromStored(j) {
  const privateKey = fromHex(j.privateKey);
  const secretKey = fromHex(j.encryptionSecretKey);
  const keyPair = { secretKey, publicKey: publicKeyOf(secretKey) };
  const auth = selfAuth(privateKey, j.host);
  if (auth.account !== j.account) throw new Error(`身份文件里的 account 和私钥对不上 / account does not match the key: ${j.account}`);
  return { account: j.account, host: j.host, auth, keyPair, created: false };
}

/**
 * 确保自己的加密公钥已经公开在背书节点上（别人要用它给你加密）。
 * Make sure our encryption public key is published on our node, so others can encrypt to us.
 */
export async function ensurePublishedKey(id, { http = fetch } = {}) {
  try {
    const { key } = await fetchSelfKey(http, id.account);
    if (hex(key) === hex(id.keyPair.publicKey)) return 'already';
  } catch (e) {
    if (e?.code !== 'no-encryption-key') throw e;
  }
  try {
    await publishSelfKey(http, id.auth, id.keyPair.publicKey, { now: nowSec() });
  } catch (e) {
    if (e?.reason === 'not-admitted') {
      throw new Error(`节点 ${id.host} 要求准入，换一台开放注册的节点（设置 TAPERELAY_HOST）/ This node requires admission; pick an open node via TAPERELAY_HOST`);
    }
    throw e;
  }
  return 'published';
}
