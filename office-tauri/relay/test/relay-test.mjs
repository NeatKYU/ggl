// 중계 서버 시험: 맥 · 폰 흉내를 붙여서 넘기기 · 세션 번호 · 맥 없음 · 방 차지 거절 · 다시 붙기를 본다.
//   cd office-tauri/relay && npm run dev   (다른 창에서)
//   RELAY=ws://127.0.0.1:8787 npm test
// Node 22의 WebSocket은 머리를 못 붙여서 맥 쪽은 undici(wrangler가 끌어오는 것)의 WebSocket으로 붙는다.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const base = process.env.RELAY ?? "ws://127.0.0.1:8787";
const room = randomBytes(16).toString("hex");
const token = randomBytes(32).toString("hex");

/** 맥 흉내: 머리에 토큰을 붙여 WebSocket을 연다 (Node의 WebSocket은 머리를 못 붙여서 undici를 쓴다) */
async function mac(tok = token) {
  const { WebSocket } = await import("undici");
  return open(new WebSocket(`${base}/v1/${room}?side=mac`, { headers: { "x-skein-token": tok } }));
}
function phone() {
  return open(new WebSocket(`${base}/v1/${room}?side=phone`));
}
/** 열고, 받은 것을 줄로 모은다 */
function open(ws) {
  ws.binaryType = "arraybuffer";
  const got = [];
  const waiters = [];
  ws.onmessage = (e) => {
    got.push(typeof e.data !== "string" ? new Uint8Array(e.data) : e.data.startsWith("{") ? JSON.parse(e.data) : e.data);
    waiters.splice(0).forEach((w) => w());
  };
  ws.onclose = (e) => {
    ws.closedWith = e.code;
    waiters.splice(0).forEach((w) => w());
  };
  ws.next = async (ms = 3000) => {
    const end = Date.now() + ms;
    while (!got.length) {
      if (ws.closedWith !== undefined) return { closed: ws.closedWith };
      if (Date.now() > end) throw new Error("기다린 메시지가 안 왔어요");
      await new Promise((r) => {
        waiters.push(r);
        setTimeout(r, 100);
      });
    }
    return got.shift();
  };
  return new Promise((ok, no) => {
    ws.onopen = () => ok(ws);
    ws.onerror = (e) => no(new Error(`못 붙었어요: ${e.message ?? e.type}`));
  });
}
/** 맥이 받을 다음 메시지. 예전 세션의 늦은 close {s}는 건너뛴다 (맥은 지금 세션이 아니면 버린다) */
async function macNext(ws, stale) {
  for (;;) {
    const m = await ws.next();
    if (m.t === "close" && stale.includes(m.s)) continue;
    return m;
  }
}
const bin = (...b) => new Uint8Array(b);
const tagged = (s, ...b) => {
  const out = new Uint8Array(4 + b.length);
  new DataView(out.buffer).setUint32(0, s);
  out.set(b, 4);
  return out;
};

// 맥이 없으면 폰은 nomac을 받는다 (폰이 닫는다)
let p = await phone();
assert.deepEqual(await p.next(), { t: "nomac" });
p.close(1000);

// 맥이 붙는다
const m = await mac();
assert.deepEqual(await m.next(), { t: "hello" });

// 남의 토큰으로 맥 자리를 차지하려 하면 거절
await assert.rejects(mac(randomBytes(32).toString("hex")));

// 폰이 붙으면 폰은 ok, 맥은 open {s}
p = await phone();
assert.deepEqual(await p.next(), { t: "ok" });
const open1 = await m.next();
assert.equal(open1.t, "open");

// 폰 → 맥 그대로, 맥 → 폰은 세션 번호를 떼고
p.send(bin(1, 2, 3));
assert.deepEqual(await m.next(), bin(1, 2, 3));
m.send(tagged(open1.s, 9, 8));
assert.deepEqual(await p.next(), bin(9, 8));
// 다른 세션 번호로 보낸 것은 버린다
m.send(tagged(open1.s + 1, 7));
m.send(tagged(open1.s, 6));
assert.deepEqual(await p.next(), bin(6));

// ping은 서버가 바로 pong
p.send("ping");
assert.equal(await p.next(), "pong");

// 새 폰이 붙으면 예전 폰은 bye(4000)를 받고 맥은 close {예전 s} → open {새 s}
const p2 = await phone();
assert.equal((await p.next()).code, 4000);
assert.deepEqual(await p2.next(), { t: "ok" });
const msgs = [await m.next(), await m.next()];
assert.deepEqual(msgs[0], { t: "close", s: open1.s });
assert.equal(msgs[1].t, "open");
const s2 = msgs[1].s;

// 맥이 kick하면 그 폰이 닫히고 맥은 close {s}
m.send(JSON.stringify({ t: "kick", s: s2 }));
assert.equal((await p2.next()).code, 4003);
assert.deepEqual(await macNext(m, [open1.s]), { t: "close", s: s2 });

// 폰이 스스로 떠나면 맥에 close
const p3 = await phone();
assert.deepEqual(await p3.next(), { t: "ok" });
const s3 = (await macNext(m, [open1.s, s2])).s;
p3.close(1000);
assert.deepEqual(await macNext(m, [open1.s, s2]), { t: "close", s: s3 });

// 맥이 떠나면 폰도 닫힌다
const p4 = await phone();
assert.deepEqual(await p4.next(), { t: "ok" });
assert.equal((await macNext(m, [open1.s, s2, s3])).t, "open");
m.close(1000);
assert.equal((await p4.next()).code, 4004);

// 같은 맥 토큰으로는 다시 붙는다
const m2 = await mac();
assert.deepEqual(await m2.next(), { t: "hello" });
m2.close(1000);

// 방 이름이 아니면 404
const res = await fetch(base.replace("ws", "http") + "/v1/nope");
assert.equal(res.status, 404);
console.log("중계 서버 시험 통과");
process.exit(0);
