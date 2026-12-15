// 队列与黑名单的落盘读写（纯文件操作，可离线测）。
// 落盘格式：data/queue.json（每条含 status pending/approved/rejected）、
// data/blocklist.json。地址一律存小写。
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';

function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  // 同目录内重命名，原子落盘，避免中途崩溃写坏队列。
  renameSync(tmp, file);
}

export class QueueStore {
  constructor(dir) {
    this.dir = dir;
    this.queueFile = join(dir, 'queue.json');
    this.blockFile = join(dir, 'blocklist.json');
    const q = readJson(this.queueFile, { version: 1, items: [] });
    this.items = Array.isArray(q.items) ? q.items : [];
    const b = readJson(this.blockFile, { version: 1, blocked: [] });
    this.blocked = new Set((Array.isArray(b.blocked) ? b.blocked : []).map((a) => String(a).toLowerCase()));
  }

  saveQueue() { writeJson(this.queueFile, { version: 1, items: this.items }); }
  saveBlocklist() { writeJson(this.blockFile, { version: 1, blocked: [...this.blocked].sort() }); }

  /** 待审列表，按 receivedAt 升序。 */
  pending() {
    return this.items.filter((i) => i.status === 'pending').sort((a, b) => a.receivedAt - b.receivedAt);
  }

  has(id) { return this.items.some((i) => i.id === id); }

  add(item) {
    this.items.push(item);
    this.saveQueue();
  }

  /** 改状态（approve/reject），不存在返回 false。 */
  setStatus(id, status) {
    const item = this.items.find((i) => i.id === id);
    if (!item) return false;
    item.status = status;
    this.saveQueue();
    return true;
  }

  isBlocked(address) { return this.blocked.has(String(address).toLowerCase()); }

  block(address) {
    const a = String(address).toLowerCase();
    if (this.blocked.has(a)) return false;
    this.blocked.add(a);
    this.saveBlocklist();
    return true;
  }

  unblock(address) {
    const a = String(address).toLowerCase();
    if (!this.blocked.delete(a)) return false;
    this.saveBlocklist();
    return true;
  }

  blockedList() { return [...this.blocked].sort(); }

  /** 该地址在最近 windowSec 秒内进入 pending 的条数（不限当前状态，进过 pending 就算）。 */
  countRecentByAddress(address, nowSec, windowSec) {
    const a = String(address).toLowerCase();
    return this.items.filter((i) => i.address.toLowerCase() === a && i.receivedAt > nowSec - windowSec).length;
  }
}
