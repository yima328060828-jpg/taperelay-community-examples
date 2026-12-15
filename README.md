# TapeRelay Community Examples

开源、能运行、方便复用的 [TapeRelay](https://taperelay.com) 示例。每个示例都是独立的小项目：`npm install`、`npm test`（离线自测）、照着 README 跑。

Open-source, runnable, reusable examples for [TapeRelay](https://taperelay.com). Each folder is a standalone project with an offline self-test.

| 示例 / Example | 做什么 / What it does | 需要电路？/ Circuit? | 用到的能力 / Features |
|---|---|---|---|
| [**notify-bot**](./notify-bot) | 盯住 X Layer 合约事件，推送端到端加密通知 / Watch X Layer events, push E2E-encrypted notices | ❌ 不需要，零成本 / No, free | 免费消息层、加密公钥、批准名单、SSE 实时推送 / free messaging layer, key publishing, sender allow-list, live push |
| [**video-share**](./video-share) | 加密视频分享，打开链接边下边播、可拖动 / Encrypted video sharing that streams with seeking in any browser | ✅ 需要 / Yes | 分块加密、faststart、多节点上传、分享链接、`mountPlayer` / chunked encryption, faststart, multi-node upload, share links, `mountPlayer` |
| [**pointer-status**](./pointer-status) | 地址不变、内容可更新的状态页，附网页 / Fixed-address, updatable status page with web viewer | ✅ 需要 / Yes | 签名指针、TapeStore 上传、链上持有人核对 / signed pointers, TapeStore upload, on-chain holder check |
| [**comment-collector**](./comment-collector) | 钱包签名评论收集与审核队列 / Wallet-signed comment collection with moderation queue | ❌ 不需要，零成本 / No, free | 免费消息层、EIP-191 验签、去重、限流、黑名单 / free messaging layer, EIP-191 verify, dedup, rate limit, blocklist |

三个示例都已在 TapeRelay 测试网络（X Layer 主网，2026-12-03）上实际跑通：加密通知收发、指针发布与更新、视频上传到 3 台节点并在浏览器里边下边播。

All three examples were run end-to-end against the live TapeRelay network on X Layer mainnet (2026-12-03).

## 环境 / Requirements

- Node.js ≥ 22.12
- `@taperelay/client` / `@tapestore/client` `0.1.0-test.132`（测试期，接口可能变 / test period, APIs may change）

```bash
cd notify-bot && npm install && npm test
cd ../pointer-status && npm install && npm test
cd ../video-share && npm install && npm test
```

## 安全 / Security

- 私钥、开发者密钥（`trk1_…`）只放在 `.env` 和 `.data/`，都已写进 `.gitignore`，**永远不要提交**。
- Keys live only in `.env` and `.data/` (git-ignored). Never commit them.

## 参与 / Contributing

欢迎 PR：新示例请放在独立目录，带 `README.md`（中英）、`.env.example` 和不联网的 `npm test`。

PRs welcome: put each example in its own folder with a bilingual README, `.env.example`, and an offline `npm test`.

License: [MIT](./LICENSE)
