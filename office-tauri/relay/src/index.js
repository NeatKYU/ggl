// Skein 중계 서버 (2026-12-17, 「같은 Wi-Fi가 아니어도 바로 연동」): 맥의 브리지(src-tauri/src/relay.rs)와 폰 앱(mobile/lib/link.dart)이
// 둘 다 여기로 나와서 붙고, 서버는 둘 사이에서 받은 바이트를 넘기기만 한다. 내용은 맥과 폰 사이의 Noise 암호(종단 간)라 여기서는 못 읽는다.
//
// 주소: wss://<여기>/v1/<방>?side=mac|phone
//   방 = 맥 공개 열쇠에서 만든 32글자 (SHA-256("skein-room/1" + 공개 열쇠)의 앞 16바이트, 16진수). QR을 찍은 폰과 맥만 안다.
//   맥은 머리 `x-skein-token`(맥 비밀 열쇠에서 만든 64글자)을 낸다. 방에 처음 붙은 맥의 토큰을 (해시로) 기억하고,
//   다른 토큰으로 맥 자리를 차지하려 하면 거절한다.
// 방 하나 = Durable Object 하나. 맥 하나 · 폰 하나만 (새로 오면 같은 쪽의 예전 연결은 닫는다).
// 글 메시지 (제어, JSON):
//   서버 → 맥: hello (붙음) · open {s} (폰이 붙음, s = 세션 번호) · close {s} (폰이 떨어짐) · full (오늘 한도를 다 씀)
//   서버 → 둘 다: bye {code, why} (곧 닫는다: 받으면 스스로 닫는다. 4000 = 같은 쪽이 새로 붙음, 4001 = 맥이 다시 붙음,
//     4003 = 맥이 끊으라고 함, 4004 = 맥이 떠남, 4005 = 한도, 1009 = 너무 큰 메시지)
//   서버 → 폰: ok (맥이 있음, 이제 보내도 된다) · nomac (맥이 안 붙어 있음) · full. nomac · full을 받으면 폰이 닫는다
//   (붙자마자 서버가 닫으면 닫힘이 폰에 안 가기도 해서 폰에 맡긴다)
//   맥 → 서버: kick {s} (그 폰 연결을 끊어 달라)
//   "ping" → "pong"은 서버를 깨우지 않고 답한다 (쉬는 방은 돈이 안 든다).
// 바이너리 메시지: 폰 → 서버 → 맥은 그대로. 맥 → 서버는 앞 4바이트(빅 엔디언)에 세션 번호를 붙이고, 서버가 떼어서 그 세션의 폰에만 준다
//   (폰이 다시 붙은 줄 모르고 맥이 예전 세션으로 보낸 것이 새 폰에 가지 않게).
// 한도: 메시지 하나 64KB + 4바이트, 방마다 하루(UTC) 1GB. 넘으면 그날은 넘기지 않고 full.
import { DurableObject } from "cloudflare:workers";

const MAX_MSG = 65535 + 4;
const DAY_LIMIT = 1024 ** 3;
/** 쓴 양은 이만큼마다 저장한다 (메시지마다 저장하면 쓰기 한도를 금방 넘는다) */
const SAVE_EVERY = 8 * 1024 ** 2;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/v1\/([0-9a-f]{32})$/);
    if (!m) return new Response(url.pathname === "/" ? "Skein relay\n" : "not found\n", { status: url.pathname === "/" ? 200 : 404 });
    if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("websocket only\n", { status: 426 });
    const side = url.searchParams.get("side");
    if (side !== "mac" && side !== "phone") return new Response("side\n", { status: 400 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(req) {
    const side = new URL(req.url).searchParams.get("side");
    if (side === "mac") {
      const token = req.headers.get("x-skein-token") ?? "";
      if (!/^[0-9a-f]{64}$/.test(token)) return new Response("token\n", { status: 403 });
      const h = await sha256(token);
      const owner = await this.ctx.storage.get("owner");
      if (owner && owner !== h) return new Response("room taken\n", { status: 403 });
      if (!owner) await this.ctx.storage.put("owner", h);
    }
    const [client, server] = Object.values(new WebSocketPair());
    const mac = this.live("mac")[0];
    if (side === "mac") {
      // 맥이 새로 붙으면 그 전의 암호 대화는 이어 갈 수 없어서 폰도 끊는다 (폰이 다시 붙는다)
      for (const old of this.live("mac")) shut(old, 4000, "replaced");
      for (const p of this.live("phone")) shut(p, 4001, "mac came back");
      this.ctx.acceptWebSocket(server, ["mac"]);
      server.serializeAttachment({ side: "mac" });
      server.send(JSON.stringify({ t: "hello" }));
    } else {
      const s = crypto.getRandomValues(new Uint32Array(1))[0];
      for (const old of this.live("phone")) {
        const was = old.deserializeAttachment()?.s;
        shut(old, 4000, "replaced");
        mac?.send(JSON.stringify({ t: "close", s: was }));
      }
      this.ctx.acceptWebSocket(server, ["phone"]);
      server.serializeAttachment({ side: "phone", s });
      if (!mac) server.send(JSON.stringify({ t: "nomac" }));
      else if (!(await this.spend(0))) server.send(JSON.stringify({ t: "full" }));
      else {
        mac.send(JSON.stringify({ t: "open", s }));
        server.send(JSON.stringify({ t: "ok" }));
      }
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, msg) {
    const me = ws.deserializeAttachment() ?? {};
    if (typeof msg === "string") {
      if (me.side !== "mac") return;
      let m;
      try {
        m = JSON.parse(msg);
      } catch {
        return;
      }
      if (m.t === "kick") for (const p of this.live("phone")) if (p.deserializeAttachment()?.s === m.s) shut(p, 4003, "mac said bye");
      return;
    }
    const n = msg.byteLength;
    if (n > MAX_MSG) return shut(ws, 1009, "too big");
    if (!(await this.spend(n))) {
      for (const w of this.live("mac")) w.send(JSON.stringify({ t: "full" }));
      for (const p of this.live("phone")) {
        p.send(JSON.stringify({ t: "full" }));
        shut(p, 4005, "full");
      }
      return;
    }
    if (me.side === "phone") {
      for (const w of this.live("mac")) w.send(msg);
    } else if (n >= 4) {
      const want = new DataView(msg).getUint32(0);
      for (const p of this.live("phone")) if (p.deserializeAttachment()?.s === want) p.send(msg.slice(4));
    }
  }

  async webSocketClose(ws) {
    this.gone(ws);
  }

  async webSocketError(ws) {
    this.gone(ws);
  }

  gone(ws) {
    const me = ws.deserializeAttachment() ?? {};
    shut(ws, 1000, "bye");
    if (me.side === "phone") {
      for (const w of this.live("mac")) w.send(JSON.stringify({ t: "close", s: me.s }));
    } else if (me.side === "mac" && !this.live("mac").some((w) => w !== ws)) {
      // 맥이 떠났다 (새 맥이 이미 붙어 있으면 그대로)
      for (const p of this.live("phone")) shut(p, 4004, "mac left");
    }
  }

  /** 그쪽의 열린 연결들 */
  live(side) {
    return this.ctx.getWebSockets(side).filter((w) => w.readyState === WebSocket.OPEN);
  }

  /** 오늘 쓴 양에 더한다. 한도 안이면 참 */
  async spend(n) {
    const day = new Date().toISOString().slice(0, 10);
    if (this.day !== day) {
      const saved = (await this.ctx.storage.get("used")) ?? {};
      this.day = day;
      this.used = saved.day === day ? saved.bytes : 0;
      this.saved = this.used;
    }
    this.used += n;
    if (this.used - this.saved >= SAVE_EVERY) {
      this.saved = this.used;
      await this.ctx.storage.put("used", { day, bytes: this.used });
    }
    return this.used <= DAY_LIMIT;
  }
}

/** 닫는다. 닫힘 신호가 상대에게 늦게 가거나 안 가기도 해서 (wrangler dev에서는 아예 안 갔다) 먼저 bye를 보내고, 받은 쪽이 스스로 닫는다 */
function shut(ws, code, why) {
  try {
    ws.send(JSON.stringify({ t: "bye", code, why }));
    ws.close(code, why);
  } catch {
    // 이미 닫혔다
  }
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
