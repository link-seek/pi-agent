# Pi Agent

> **状态：休眠（2026-12 起）。** OpenCode Go 订阅已于 2026-12-18 到期，本仓代码里的
> `opencode-go/beam-contributor`（`src/server.ts`）和 `opencode-go/muse-spark-1.3-contributor`
> （`src/client.tsx`）已不可用。恢复部署前必须先迁到统一 chat 轨：
> `deepseek-v4.1-flash-eco` @ `https://amr-link.open-design.ai/v1`（key `OPENDESIGN_KEY`），
> 或把 `MODEL` 指到 Workers AI 的 `@cf/...` 模型。未迁移前不要 dispatch `deploy` / `probe-opencode`。


A small personal agent built on Cloudflare's **PiHarness**. It runs the
[Pi](https://pi.dev/) agent loop inside a Durable Object, stores the transcript
and inbox in the object's SQLite database, and keeps working across evictions,
crashes, and deploys.

Based on `link-seek/pi-lite`, itself derived from Cloudflare's Pi harness
example. Pi and the Agents SDK are MIT licensed; see `licenses/`.

- Worker: `pi-agent`
- Entry: `https://pi.linkseek.net.cn` (Cloudflare Access protected)
- Model: `opencode-go/beam-contributor` (Beam Contributor, the current
  Beam Free id; unlimited) through the org `OPENCODE_API_KEY` — still free,
  no Workers AI neurons used
- Pi 1.6.1's catalog only knows the old `beam-free` id, so `src/server.ts`
  registers `beam-contributor` by cloning the `beam-free` metadata.
- Other models this key can see: `iceman-contributor-free` (free, trains on
  data), `hy4-flash`, `muse-spark-1.3-contributor` (monthly quota), and
  `deepseek-v4.1-flash` (paid allowance). Or set `MODEL` to a `@cf/...` id
  for Workers AI.
- Runtime: Workers Free limits are enough for personal use

## What is in here

| Path | Purpose |
| --- | --- |
| `src/server.ts` | The `PiAgent` Durable Object, PiHarness setup, system prompt, tools |
| `src/sockets.ts` | One Pi session per hibernating WebSocket |
| `src/client.tsx` | Browser UI |
| `wrangler.jsonc` | Worker name, SQLite Durable Object, AI binding, custom domain |
| `.github/workflows/deploy.yml` | The only deploy path: build, deploy, sync secret, verify |

Tools: `current_time` and `fetch_url` (http/https, 12k chars, 15s timeout).
No code execution or durable workspace on the free plan.

## Deploy

Deployment is declarative and CI-only; do not `wrangler deploy` from a laptop
for the shared instance.

```sh
gh workflow run deploy.yml --repo link-seek/pi-agent
gh run watch --repo link-seek/pi-agent
```

Pushing to `main` also deploys. Required GitHub secrets (org-level, already
available to all `link-seek` repos):

- `CF_PARENT_TOKEN` — Cloudflare API token with Workers Scripts edit
- `OPENCODE_API_KEY` — model provider key, pushed as a Worker secret

> Keep this repository **public**, or add repo-level copies of both secrets.
> GitHub Free does not expose organization secrets to private repositories,
> which makes the deploy fail with an empty `CLOUDFLARE_API_TOKEN`.

The workflow pins `agents@0.34.1` and `@earendil-works/*@~1.6.1`. Pi Durable
is experimental; each `agents` minor supports one Pi minor, and rolling back
across a Pi minor can make existing transcripts unreadable. Change both
together, never one alone.

## Access

`https://pi.linkseek.net.cn` is gated by Cloudflare Access:

- App: `Pi Agent` (`8ef4bb02-b81a-491e-ac5f-2469f069ad1c`)
- Team domain: `delicate-dawn-3f9e.cloudflareaccess.com`
- Allowed emails (one-time PIN): `122306789@qq.com`, `xieyucheng@outlook.com`

Re-run the idempotent setup if the app or policy is lost:

```sh
gh workflow run setup-access.yml --repo link-seek/pi-agent
```

`scripts/smoke-ws.mjs` talks to the Worker directly, so it only works while
Access is not enforcing (or through an Access bypass/service token).

## Rollback

Git is the source of truth:

```sh
git revert <bad-commit>
git push origin main
```

or pick the previous Worker version:

```sh
wrangler deployments list
wrangler rollback <version-id>
```

## Local development

Needs Node 22.19+ and pnpm 11.17:

```sh
pnpm install
pnpm run start
```

`vite dev` runs the Worker locally with a remote Workers AI binding. Model
requests go to `opencode-go`; everything else stays local.

## Free-tier notes

- Durable Objects on the Free plan are SQLite-backed only — which is exactly
  what PiHarness uses.
- Daily limits: 100k Worker requests, 100k DO requests, 13,000 GB-s DO
  duration, 5M SQLite row reads, 100k row writes, 5 GB storage.
- Exceeding a free limit fails that operation until 00:00 UTC. This is a
  personal-scale service, not an SLA.
- Keep `workers_dev: false`. The custom domain plus Access is the only public
  entry; a `workers.dev` URL would bypass Access.
