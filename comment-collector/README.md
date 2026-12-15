# comment-collector — 审核制评论收集器 / Moderated comment collector

用 TapeRelay **免费消息层**收评论，不需要电路、不花 gas。观众端把钱包签名的评论信封加密发给收集器；收集器验签、去重、限流、查黑名单后落盘到待审队列，站长审核通过后再自行发布（例如写成签名指针）。本示例只做「收 + 审队列」，不做发布。

Collect comments over the TapeRelay **free messaging layer** — no circuit, no gas. Viewers send wallet-signed comment envelopes, end-to-end encrypted, to the collector. The collector verifies the signature, de-duplicates, rate-limits, checks a blocklist, and stores each comment in a moderation queue. Publishing approved comments (e.g. as a signed pointer) is left to your admin side; this example covers intake + queue only.

源自一个真实在用的电影站评论系统（TapeNO.1），信封里的 `film` 字段是条目 id，换成你自己的条目 id 即可；`kind: "tapeno1-comment"` 同理可改名，发送端与收集器同步即可。

Built for a real film site's comment system (TapeNO.1). The envelope's `film` field is just an item id — use your own; likewise rename `kind: "tapeno1-comment"` if you like, as long as sender and collector agree.

## 运行 / Run

需要 Node.js ≥ 22.12。/ Requires Node.js ≥ 22.12.

```bash
npm install
npm test                      # 离线自测 15 项，不联网、不花 gas / 15 offline checks, no network, no gas
cp .env.example .env          # 可改 PORT / TAPERELAY_HOST / DATA_DIR
npm start                     # 打印收集器地址 key:0x…@relay1.taperelay.com:4246
```

启动时加载或新建免费层身份 `.data/collector-identity.json`（0600），并把加密公钥公开到背书节点。观众端发评论用的就是打印出的这个地址。

On start it loads or creates a free-layer identity in `.data/collector-identity.json` (0600) and publishes its encryption public key. The printed address is what senders send to.

冒烟测试 / Smoke test:

```bash
npm start  # 终端 1 / terminal 1: note the printed collector address
COLLECTOR=key:0x…@relay1.taperelay.com:4246 npm run send-test  # 终端 2 / terminal 2
curl -s http://127.0.0.1:8787/queue    # 应出现这条测试评论 / the test comment appears
curl -s http://127.0.0.1:8787/health   # pending 应为 1 / pending should be 1
```

`scripts/send-test.mjs` 用的测试钱包私钥是公开固定值（`0x01…01`），无资金、仅供测试。

The smoke script's test wallet key is a public fixed value (`0x01…01`), unfunded, for testing only.

## 信封格式 / Envelope format

```json
{"v":1,"kind":"tapeno1-comment","film":"film-mx1pg8rt","address":"0x…","text":"…","createdAt":1796360000,"sig":"0x…"}
```

- 整条 JSON ≤ 2,700 字节（免费层上限约 2,800）。/ Whole envelope ≤ 2,700 bytes (free-layer limit ≈ 2,800).
- `sig` 是钱包对固定格式原文的 personal_sign（EIP-191），原文格式见 `lib/envelope.mjs` 的 `SIGN_TEXT`。/ `sig` is a personal_sign (EIP-191) over the fixed text in `SIGN_TEXT` (`lib/envelope.mjs`).
- `commentId` = 信封固定键序 JSON 的 SHA-256，用于去重。/ `commentId` is the SHA-256 of the canonical envelope JSON, used for de-duplication.

## 收信规则 / Intake rules

1. 免费层本机核对签名并解密（`subscribeNotices`）。/ Verify + decrypt via the free layer (`subscribeNotices`).
2. 解析信封：`v:1`、`kind` 匹配、字段齐全、≤ 2,700 字节。/ Parse: `v:1`, matching `kind`, complete fields, ≤ 2,700 bytes.
3. 钱包验签：`ethers.verifyMessage(原文, sig)` 须等于 `address`。/ Wallet check: `verifyMessage(text, sig)` must equal `address`.
4. 时间容差：`createdAt` 与收到时间差 > 10 分钟拒收（防重放）。/ Reject if `createdAt` is > 10 minutes off (anti-replay).
5. 去重：`commentId` 已存在则拒收，跨重启有效。/ De-dupe by `commentId`, persisted across restarts.
6. 限流：同一 address 每 10 分钟最多 3 条进入 pending。/ Rate limit: max 3 pending per address per 10 minutes.
7. 黑名单地址直接丢弃。/ Blocklisted addresses are dropped.

**免费层无离线暂存**：收集器离线时发来的评论会丢、不补发。发送端若发现收集器不可达，必须明说没发出去，不能假装成功。

**No store-and-forward on the free layer**: comments sent while the collector is offline are lost. Senders must say so honestly instead of pretending success.

## HTTP API（只绑 127.0.0.1，默认 8787）/ HTTP API (127.0.0.1 only, default 8787)

设置 `COLLECTOR_ADMIN_TOKEN` 后，所有管理接口需带 `Authorization: Bearer <token>`（常量时间比较），请求体上限 64KB（超限 413）。未设置时仅靠本机绑定，经隧道/代理对外暴露前必须设置。/ With `COLLECTOR_ADMIN_TOKEN` set, every admin endpoint requires `Authorization: Bearer <token>` (constant-time compare) and request bodies are capped at 64KB (413). Without it, localhost binding is the only guard — set it before any tunnel/proxy exposure.

| 方法 / Method | 路径 / Path | 说明 / What |
| --- | --- | --- |
| GET | `/health` | `{"ok":true,"account":"key:0x…","pending":n,"blocked":m}` |
| GET | `/queue` | 待审列表，按 receivedAt 升序 / pending list, oldest first |
| POST | `/queue/:id/approve` | 标记已批准并移出 pending / approve, remove from pending |
| POST | `/queue/:id/reject` | 标记已拒绝并移出 pending / reject, remove from pending |
| GET | `/blocklist` | `{"blocked":["0x…"]}` |
| POST | `/blocklist` | `{"address":"0x…"}` 拉黑 / block |
| DELETE | `/blocklist/:address` | 解封 / unblock |

批准本身不在收集器做：管理后台取原文、发布（上传 + 更新指针），成功后调 approve，拒绝调 reject。HTTP API 没有鉴权，**不要直接暴露到公网**，只绑本机或内网。

Approval publishing is not done here: your admin side fetches the text, publishes it (upload + pointer update), then calls approve/reject. Set `COLLECTOR_ADMIN_TOKEN` for Bearer auth on the HTTP API — and still bind localhost or a private network only; never expose it directly to the public internet.

## 安全 / Security

- `.data/collector-identity.json` 是收集器身份私钥：丢了它，观众发给旧地址的评论就再也收不到（新身份 = 新地址）。备份好，**绝不提交到 git**（已写进 `.gitignore`）。身份无资金，丢了不丢钱，只丢收信地址。
- The identity file is the collector's private key: lose it and comments to the old address are unreachable. Back it up, **never commit it** (git-ignored). It holds no funds — losing it loses the inbox address, not money.
- `.env`、`.data/`、`data/` 都已 gitignore。/ `.env`, `.data/`, `data/` are all git-ignored.

## 文件 / Files

- `server.mjs` — 接线：身份、订阅、HTTP API / wiring: identity, subscription, HTTP API
- `lib/envelope.mjs` — 签名原文、commentId、信封校验、钱包验签（纯函数）/ sign text, commentId, validation, wallet verify (pure)
- `lib/ingest.mjs` — 收信流水线 / intake pipeline
- `lib/queue.mjs` — 队列与黑名单落盘 / queue + blocklist persistence
- `lib/identity.mjs` / `lib/notify.mjs` — 身份与发信，改自 notify-bot 示例 / identity + sending, adapted from the notify-bot example
- `scripts/send-test.mjs` — 冒烟发信 / smoke sender
- `test/offline.mjs` — 离线自测 15 项 / 15 offline checks

License: MIT
