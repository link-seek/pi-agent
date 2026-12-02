const base = process.argv[2] ?? "https://pi.linkseek.net.cn";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { session } = await (await fetch(`${base}/api/session`)).json();
const ws = new WebSocket(`${base.replace("https", "wss")}/agents/pi-agent/${session}`);
const inbox = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  inbox.push(m);
  if (m.type === "error") console.log("ERR", JSON.stringify(m));
  if (m.type === "view") console.log("VIEW live=", JSON.stringify(m.view.docs?.["pi.live"] ?? null).slice(0, 2000), "entries=", m.view.entries?.length);
  if (m.type === "ops") console.log("OPS", JSON.stringify(m.ops).slice(0, 1500));
});
await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
ws.send(JSON.stringify({ type: "watch", id: "w0" }));
await sleep(1000);
ws.send(JSON.stringify({ type: "submit", id: "m1", operationId: "m1", input: "What is the current UTC time? Call the current_time tool, then answer with the time in one sentence." }));
for (let i = 0; i < 10; i++) {
  await sleep(5000);
  ws.send(JSON.stringify({ type: "watch", id: `w${i + 1}` }));
}
ws.close();
