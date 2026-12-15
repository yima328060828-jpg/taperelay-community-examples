#!/usr/bin/env node
// 冒烟测试发信脚本：用确定性测试钱包签一条评论信封，经免费消息层发给收集器。
// 测试钱包私钥是公开的固定值（0x01…01），无资金、仅供本地测试，绝不用它签任何真实操作。
// 用法：COLLECTOR=key:0x…@relay1.taperelay.com:4246 node scripts/send-test.mjs [--film film-mx1pg8rt] [--text "…"]
// 收集器地址也可从 server.mjs 启动日志里复制。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Wallet } from 'ethers';
import { loadOrCreateIdentity } from '../lib/identity.mjs';
import { sendText } from '../lib/notify.mjs';
import { SIGN_TEXT, commentId } from '../lib/envelope.mjs';
import { nowSec } from '../lib/identity.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const collector = process.env.COLLECTOR || opt('--collector', '');
if (!collector) {
  console.error('用法：COLLECTOR=key:0x…@relay1.taperelay.com:4246 node scripts/send-test.mjs [--film <id>] [--text "…"]');
  process.exit(2);
}
const film = opt('--film', 'film-mx1pg8rt');
const text = opt('--text', '冒烟测试：这条评论很好看，期待审核通过。');

// 确定性测试钱包（公开固定值，仅供测试）
const wallet = new Wallet('0x' + '01'.repeat(32));
const createdAt = nowSec();
const sig = await wallet.signMessage(SIGN_TEXT({ filmId: film, text, createdAt }));
const envelope = { v: 1, kind: 'tapeno1-comment', film, address: wallet.address, text, createdAt, sig };
const id = commentId(envelope);

// 发件用临时身份（放系统临时目录，不进 .data/，不与收集器身份混淆）
const dir = mkdtempSync(join(tmpdir(), 'tapeno1-sender-'));
const sender = loadOrCreateIdentity(join(dir, 'sender-identity.json'));
const r = await sendText(sender, collector, JSON.stringify(envelope));
console.log(`✓ 已发给收集器 ${collector}`);
console.log(`  免费层消息 id：${r.id}`);
console.log(`  评论 id：${id}`);
console.log(`  钱包地址：${wallet.address}`);
console.log(`  film：${film}，createdAt：${createdAt}`);
console.log(`查队列：curl -s http://127.0.0.1:8787/queue`);
