const base = process.argv[2] ?? "https://pi.linkseek.net.cn";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { session } = await (await fetch(`${base}/api/session`)).json();
const ws = new WebSocket(`${base.replace("https", "wss")}/agents/pi-agent/${session}`);
const inbox = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  inbox.push(m);
  if (m.type === "error") console.log("ERR", m.message);
});
await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
await sleep(500);
console.log("hello", inbox.find((m) => m.type === "hello")?.tools?.map((t) => t.name));
ws.send(JSON.stringify({ type: "submit", id: "m1", operationId: "m1", input: "What is the current UTC time? Call the current_time tool, then answer with the time in one sentence." }));
for (let i = 0; i < 12; i++) {
  await sleep(5000);
  ws.send(JSON.stringify({ type: "entries", id: `e${i}`, query: {}, limit: 50 }));
  await sleep(1000);
  const page = inbox.filter((m) => m.type === "result" && m.id === `e${i}`).at(-1);
  const items = page?.result?.items ?? page?.result ?? [];
  const kinds = items.map((x) => x.kind ?? x.entry?.kind ?? "?").join(",");
  console.log(`t=${(i + 1) * 6}s entries=${items.length} kinds=${kinds}`);
  if (items.some((x) => JSON.stringify(x).includes("assistant"))) {
    console.log(JSON.stringify(items, null, 2).slice(0, 8000));
    break;
  }
}
ws.close();
