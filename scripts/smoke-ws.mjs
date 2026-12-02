// End-to-end smoke test for the deployed Pi agent.
// Usage: node scripts/smoke-ws.mjs https://pi.linkseek.net.cn
const base = process.argv[2] ?? "https://pi.linkseek.net.cn";
const prompt =
  process.argv[3] ??
  "What is the current UTC time? Call the current_time tool, then answer with the time in one sentence.";
const expect = process.argv[4] ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function collectText(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectText(item, out);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === "text" && typeof v === "string") out.push(v);
      else collectText(v, out);
    }
  }
  return out;
}

const { session } = await (await fetch(`${base}/api/session`)).json();
if (!session) throw new Error("no session id");

const ws = new WebSocket(`${base.replace("https", "wss")}/agents/pi-agent/${session}`);
const inbox = [];
const waiters = new Map();

function waitFor(predicate, timeoutMs, label) {
  for (const m of inbox) if (predicate(m)) return Promise.resolve(m);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${label}`)), timeoutMs);
    waiters.set(predicate, (m) => {
      clearTimeout(timer);
      resolve(m);
    });
  });
}

ws.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  inbox.push(message);
  for (const [predicate, resolve] of [...waiters]) {
    if (predicate(message)) {
      waiters.delete(predicate);
      resolve(message);
    }
  }
  if (message.type === "error") console.error("server error:", message.message);
});

await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
});

const hello = await waitFor((m) => m.type === "hello", 15000, "hello");
console.log("tools:", hello.tools.map((t) => t.name).join(", "));

const promptText = prompt;
ws.send(JSON.stringify({ type: "submit", id: "m1", operationId: "m1", input: promptText }));

await waitFor((m) => m.type === "result" && m.id === "m1", 30000, "submit receipt");
console.log("submitted");

// Give the model and tool round time to finish, then read the transcript.
await sleep(20000);
ws.send(JSON.stringify({ type: "entries", id: "e1", query: {}, limit: 50 }));
const page = await waitFor((m) => m.type === "result" && m.id === "e1", 30000, "entries");
const items = page.result?.items ?? page.result ?? [];
const texts = collectText(items).filter((t) => t.trim().length > 0);
console.log("transcript text:");
for (const t of texts) console.log("-", t.slice(0, 500));

ws.close();
if (expect !== null && !texts.some((t) => t.includes(expect))) {
  console.error(`expected transcript to contain ${JSON.stringify(expect)}`);
  process.exit(1);
}
