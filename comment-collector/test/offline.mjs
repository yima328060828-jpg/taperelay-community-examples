// 离线自测：不联网、不花 gas。覆盖验签、时间容差、去重、限流、黑名单、队列落盘读回。
// 确定性测试钱包：私钥 0x01…01（公开固定值，无资金，仅供测试）。
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Wallet } from 'ethers';
import { SIGN_TEXT, commentId, parseEnvelope, verifyEnvelope, MAX_ENVELOPE_BYTES } from '../lib/envelope.mjs';
import { QueueStore } from '../lib/queue.mjs';
import { ingestEnvelope } from '../lib/ingest.mjs';
import { isAuthorized, readBodyLimited, MAX_ADMIN_BODY_BYTES } from '../lib/admin-auth.mjs';
import { EventEmitter } from 'node:events';

const wallet = new Wallet('0x' + '01'.repeat(32));
const other = new Wallet('0x' + '02'.repeat(32));
const NOW = 1796360000;
let n = 0;
const ok = (name) => console.log(`✓ ${++n}. ${name}`);

async function signedEnvelope({ film = 'film-mx1pg8rt', text = '这部片子太好看了', createdAt = NOW, signer = wallet } = {}) {
  const sig = await signer.signMessage(SIGN_TEXT({ filmId: film, text, createdAt }));
  return { v: 1, kind: 'tapeno1-comment', film, address: signer.address, text, createdAt, sig };
}
const freshStore = () => new QueueStore(mkdtempSync(join(tmpdir(), 'tapeno1-collector-')));

// 1. 签名原文格式与契约 §1 一字不差
assert.equal(
  SIGN_TEXT({ filmId: 'film-mx1pg8rt', text: '你好', createdAt: 1796360000 }),
  'TapeNO.1 评论\nfilm: film-mx1pg8rt\ncreatedAt: 1796360000\ntext:\n你好',
);
ok('签名原文格式与契约一致');

// 2. 验签通过（正确签名 + 地址一致 + 时间在容差内）
const env = await signedEnvelope();
assert.equal(verifyEnvelope(env, NOW).ok, true);
ok('验签通过');

// 3. 验签失败：正文被改过（签名对不上原文）
const tampered = { ...env, text: '这部片子不好看' };
assert.equal(verifyEnvelope(tampered, NOW).ok, false);
assert.equal(verifyEnvelope(tampered, NOW).reason, 'address-mismatch');
ok('验签失败：正文被篡改');

// 4. 验签失败：address 写成别人的地址
const wrongAddr = { ...env, address: other.address };
assert.equal(verifyEnvelope(wrongAddr, NOW).reason, 'address-mismatch');
ok('验签失败：address 与签名人不符');

// 5. 验签失败：签名本身是乱填的
const badSig = { ...env, sig: '0x' + 'ab'.repeat(65) };
assert.equal(verifyEnvelope(badSig, NOW).ok, false);
ok('验签失败：非法签名');

// 6. 时间容差：边界 ±600 秒收，±601 秒拒
assert.equal(verifyEnvelope(await signedEnvelope({ createdAt: NOW - 600 }), NOW).ok, true);
assert.equal(verifyEnvelope(await signedEnvelope({ createdAt: NOW + 600 }), NOW).ok, true);
assert.equal(verifyEnvelope(await signedEnvelope({ createdAt: NOW - 601 }), NOW).reason, 'time-out-of-range');
assert.equal(verifyEnvelope(await signedEnvelope({ createdAt: NOW + 601 }), NOW).reason, 'time-out-of-range');
ok('时间容差 ±10 分钟边界正确');

// 7. commentId 稳定：同一信封两次相同；键序打乱不影响；sig 不同则不同
const id1 = commentId(env);
const shuffled = { sig: env.sig, createdAt: env.createdAt, text: env.text, address: env.address, film: env.film, kind: env.kind, v: env.v };
assert.equal(commentId(shuffled), id1);
assert.match(id1, /^[0-9a-f]{64}$/);
const env2 = await signedEnvelope({ text: '另一条评论' });
assert.notEqual(commentId(env2), id1);
ok('commentId 稳定且与键序无关');

// 8. 入队成功：进 pending，字段齐全
const store = freshStore();
const r1 = ingestEnvelope(store, JSON.stringify(env), NOW);
assert.equal(r1.ok, true);
assert.equal(r1.id, id1);
assert.equal(store.pending().length, 1);
assert.equal(store.pending()[0].status, 'pending');
assert.equal(store.pending()[0].receivedAt, NOW);
ok('入队成功');

// 9. 去重：同一信封再发一次被拒，不进队列
const rDup = ingestEnvelope(store, JSON.stringify(env), NOW + 10);
assert.equal(rDup.ok, false);
assert.equal(rDup.reason, 'duplicate');
assert.equal(store.pending().length, 1);
ok('去重：重复信封被拒');

// 10. 限流：同一地址 10 分钟内第 4 条被拒；换地址不受影响；窗口过后恢复
const store2 = freshStore();
for (let i = 0; i < 3; i++) {
  const e = await signedEnvelope({ text: `评论 ${i}`, createdAt: NOW + i });
  assert.equal(ingestEnvelope(store2, JSON.stringify(e), NOW + i).ok, true);
}
const fourth = await signedEnvelope({ text: '评论 3', createdAt: NOW + 3 });
assert.equal(ingestEnvelope(store2, JSON.stringify(fourth), NOW + 3).reason, 'rate-limited');
const otherAddr = await signedEnvelope({ text: '别人的评论', createdAt: NOW + 3, signer: other });
assert.equal(ingestEnvelope(store2, JSON.stringify(otherAddr), NOW + 3).ok, true);
const afterWindow = await signedEnvelope({ text: '窗口后的评论', createdAt: NOW + 601 });
assert.equal(ingestEnvelope(store2, JSON.stringify(afterWindow), NOW + 601).ok, true);
ok('限流：每地址每 10 分钟最多 3 条');

// 11. 黑名单：拉黑后丢弃，解封后恢复
const store3 = freshStore();
store3.block(wallet.address);
const blockedEnv = await signedEnvelope();
assert.equal(ingestEnvelope(store3, JSON.stringify(blockedEnv), NOW).reason, 'blocked');
assert.equal(store3.pending().length, 0);
store3.unblock(wallet.address);
assert.equal(ingestEnvelope(store3, JSON.stringify(blockedEnv), NOW).ok, true);
ok('黑名单：拉黑丢弃、解封恢复');

// 12. 格式错误：非 JSON、错 kind、错版本、超 2,700 字节一律拒收
assert.equal(parseEnvelope('not json').reason, 'not-json');
assert.equal(parseEnvelope(JSON.stringify({ ...env, kind: 'other' })).reason, 'bad-kind');
assert.equal(parseEnvelope(JSON.stringify({ ...env, v: 2 })).reason, 'bad-version');
const huge = await signedEnvelope({ text: '汉'.repeat(1500) });
const hugeJson = JSON.stringify(huge);
assert.ok(Buffer.byteLength(hugeJson, 'utf8') > MAX_ENVELOPE_BYTES);
assert.equal(parseEnvelope(hugeJson).reason, 'too-long');
assert.equal(ingestEnvelope(freshStore(), hugeJson, NOW).reason, 'too-long');
ok('格式错误与超限信封被拒');

// 13. 队列落盘读回：重启后数据还在；approve/reject 移出 pending
const dir = mkdtempSync(join(tmpdir(), 'tapeno1-collector-'));
const storeA = new QueueStore(dir);
const eA = await signedEnvelope({ text: '待批准' });
const eB = await signedEnvelope({ text: '待拒绝' });
ingestEnvelope(storeA, JSON.stringify(eA), NOW);
ingestEnvelope(storeA, JSON.stringify(eB), NOW);
assert.equal(storeA.setStatus(commentId(eA), 'approved'), true);
assert.equal(storeA.setStatus(commentId(eB), 'rejected'), true);
assert.equal(storeA.setStatus('0'.repeat(64), 'approved'), false);
const storeB = new QueueStore(dir); // 模拟重启读回
assert.equal(storeB.pending().length, 0);
assert.equal(storeB.items.length, 2);
assert.equal(storeB.items.find((i) => i.id === commentId(eA)).status, 'approved');
assert.equal(storeB.items.find((i) => i.id === commentId(eB)).status, 'rejected');
// 去重键跨重启仍有效：已批准过的信封重发仍判重复
assert.equal(ingestEnvelope(storeB, JSON.stringify(eA), NOW + 5).reason, 'duplicate');
ok('队列落盘读回，approve/reject 持久化，去重跨重启有效');

// 14. 黑名单落盘读回
const dir2 = mkdtempSync(join(tmpdir(), 'tapeno1-collector-'));
const storeC = new QueueStore(dir2);
storeC.block('0xAbC1230000000000000000000000000000000000');
const storeD = new QueueStore(dir2);
assert.deepEqual(storeD.blockedList(), ['0xabc1230000000000000000000000000000000000']);
ok('黑名单落盘读回（地址存小写）');

// 15. pending 按 receivedAt 升序
const storeE = freshStore();
const eLate = await signedEnvelope({ text: '后到的', createdAt: NOW });
const eEarly = await signedEnvelope({ text: '先到的', createdAt: NOW });
ingestEnvelope(storeE, JSON.stringify(eLate), NOW + 20);
ingestEnvelope(storeE, JSON.stringify(eEarly), NOW + 10);
const pend = storeE.pending();
assert.equal(pend[0].text, '先到的');
assert.equal(pend[1].text, '后到的');
ok('pending 按 receivedAt 升序');

// 16. 管理 API 鉴权：未配置 token 时放行（仅 localhost 旧行为）；配置后必须 Bearer 且精确匹配
assert.equal(isAuthorized({ headers: {} }, ''), true);
assert.equal(isAuthorized({ headers: {} }, 's3cret-token'), false);
assert.equal(isAuthorized({ headers: { authorization: 'Bearer wrong' } }, 's3cret-token'), false);
assert.equal(isAuthorized({ headers: { authorization: 'Bearer s3cret-token' } }, 's3cret-token'), true);
assert.equal(isAuthorized({ headers: { authorization: 's3cret-token' } }, 's3cret-token'), false);
ok('管理 API Bearer 鉴权');

// 17. 请求体上限：64KB 内正常读，超限抛 BODY_TOO_LARGE
const fakeReq = (chunks) => { const e = new EventEmitter(); e.destroy = () => {}; process.nextTick(() => { for (const c of chunks) e.emit('data', Buffer.from(c)); e.emit('end'); }); return e; };
assert.equal(await readBodyLimited(fakeReq(['{"a":', '1}'])), '{"a":1}');
await assert.rejects(readBodyLimited(fakeReq(['x'.repeat(MAX_ADMIN_BODY_BYTES + 1)])), (e) => e.code === 'BODY_TOO_LARGE');
ok('请求体 64KB 上限');

console.log(`\n全部通过 / all ${n} checks passed`);
