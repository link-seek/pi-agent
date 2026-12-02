import { DurableObject } from "cloudflare:workers";
import type { CredentialStore } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { opencodeGoProvider } from "@earendil-works/pi-ai/providers/opencode-go";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";
import { routeAgentRequest } from "agents";
import { PiHarness } from "agents/harness/pi";
import { Lifecycle } from "agents/lifecycle";
import { createAI } from "agents/models/pi-ai";
import { WebSockets } from "agents/websockets";
import { PiSessionSockets } from "./sockets";

const MODEL_ID = "beam-contributor";

// Module-scope collection just to build the static model reference for
// PiHarness defaults. Request-time auth comes from the factory collection's
// credential store (wired to the worker secret OPENCODE_API_KEY).
// `beam-contributor` is the current Beam Free id, but pi-ai 1.6.1 only
// knows its predecessor `beam-free`. Register the model under the new id by
// cloning the old entry's metadata.
function opencodeGoWithBeamContributor() {
  const provider = opencodeGoProvider();
  const base = provider.getModels().find((model) => model.id === "beam-free");
  if (base === undefined) return provider;
  const model = { ...base, id: "beam-contributor", name: "Beam Contributor" };
  const models = [...provider.getModels(), model];
  return {
    ...provider,
    getModels: () => models,
    ...(provider.getAllModels === undefined
      ? {}
      : { getAllModels: () => [...provider.getAllModels!(), model] })
  };
}

const opencodeModels = createModels();
opencodeModels.setProvider(opencodeGoWithBeamContributor());
const DEFAULT_MODEL = opencodeModels.getModel("opencode-go", MODEL_ID);

// The free-plan default: no provider key, no per-token bill. Switch to
// `MODEL=opencode-go` in wrangler vars once the OpenCode key has quota.
const WORKERS_AI_MODEL = "@cf/zai-org/glm-4.7-flash";

const PREAMBLE =
  "You are Pi, a concise personal assistant running durably on Cloudflare. " +
  "Answer directly, use tools when they help, and say plainly when something " +
  "is outside your reach: you cannot run code, read local files, or control " +
  "the user's machines. Keep answers short unless asked to expand.";

// Free-tier note: no durable workspace / exec here. Those need Dynamic
// Workers + Containers (paid-only, wrangler code 10195). This object only
// runs the chat loop and the two read-only tools below.
const CurrentTime = obj({});

const currentTime: ToolRegistration<typeof CurrentTime> = {
  name: "current_time",
  description: "Return the current UTC time.",
  parameters: CurrentTime,
  replay: "safe",
  async execute() {
    return { output: [{ type: "text", text: new Date().toISOString() }] };
  }
};

const FetchInput = obj({ url: str() });

const fetchUrl: ToolRegistration<typeof FetchInput> = {
  name: "fetch_url",
  description:
    "Fetch an http(s) URL and return its response body as text, truncated to 12,000 characters.",
  parameters: FetchInput,
  replay: "safe",
  async execute({ url }) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return {
        output: [{ type: "text", text: `Invalid URL: ${url}` }],
        isError: true
      };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        output: [{ type: "text", text: "Only http(s) URLs are allowed." }],
        isError: true
      };
    }
    try {
      const response = await fetch(parsed.toString(), {
        redirect: "follow",
        signal: AbortSignal.timeout(15_000),
        headers: { "user-agent": "pi-agent/0.1" }
      });
      const body = await response.text();
      const clipped =
        body.length > 12_000
          ? `${body.slice(0, 12_000)}\n\n[truncated ${body.length - 12_000} chars]`
          : body;
      return {
        output: [{ type: "text", text: `HTTP ${response.status}\n\n${clipped}` }]
      };
    } catch (error) {
      return {
        output: [
          {
            type: "text",
            text: `Fetch failed: ${error instanceof Error ? error.message : String(error)}`
          }
        ],
        isError: true
      };
    }
  }
};

/** Free-tier pi session backed by one Durable Object (SQLite only). */
export class PiAgent extends DurableObject<Env> {
  // Workers AI and AI Gateway over the AI binding, as a pi-ai provider.
  readonly ai = createAI({ binding: this.env.AI });
  readonly registry = createRegistry();
  // Org model key (wrangler secret OPENCODE_API_KEY, from org secret).
  // A stored credential owns its provider: env lookup is skipped.
  readonly credentials: CredentialStore = {
    read: async (providerId) =>
      providerId === "opencode-go" && this.env.OPENCODE_API_KEY
        ? { type: "api_key", key: this.env.OPENCODE_API_KEY }
        : undefined,
    list: async () => [],
    modify: async (providerId, fn) =>
      fn(
        providerId === "opencode-go" && this.env.OPENCODE_API_KEY
          ? { type: "api_key", key: this.env.OPENCODE_API_KEY }
          : undefined
      ),
    delete: async () => {}
  };
  readonly harness = new PiHarness({
    harness: async ({ storage, context, onWake }) => {
      // pi's own extension: the system prompt and the free-tier tools.
      this.registry.install({
        name: "assistant",
        sections: [{ key: "preamble", render: () => PREAMBLE, tag: false }],
        tools: [currentTime, fetchUrl]
      });
      const models = createModels({ credentials: this.credentials });
      models.setProvider(opencodeGoWithBeamContributor());
      models.setProvider(this.ai.provider);
      return Harness.open(
        storage,
        {
          models,
          registry: this.registry,
          onWake,
          settings: {
            // pi doubles the delay before each retry: 1, 2, 4, 8 and 16 seconds,
            // so a rate-limited model gets about 30 seconds to recover.
            retry: { enabled: true, maxRetries: 5, baseDelayMs: 1000 }
          },
          onReport: (report) => console.warn("pi report", report)
        },
        context
      );
    },
    defaults: {
      model:
        this.env.MODEL === "opencode-go"
          ? DEFAULT_MODEL
          : this.ai(this.env.MODEL ?? WORKERS_AI_MODEL),
      thinkingLevel: "low"
    }
  });

  // App glue, not the harness: how this app puts sessions on a socket.
  readonly sockets = new PiSessionSockets(this.harness, this.registry, (tag) =>
    this.ctx.getWebSockets(tag)
  );
  readonly webSockets = new WebSockets(this.sockets.options());
  readonly lifecycle = Lifecycle.install(this)
    .use(this.webSockets)
    .use(this.harness);

  /** Host startup, after the harness has opened pi. */
  async onStart(): Promise<void> {
    await this.sockets.reattach();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === "/api/session") {
      // A fresh session id for the client to open its WebSocket against.
      return Response.json({ session: crypto.randomUUID() });
    }
    try {
      return (
        (await routeAgentRequest(request, env, { cors: true })) ??
        new Response("Not found", { status: 404 })
      );
    } catch (error) {
      console.error("Pi agent request failed", error);
      return Response.json(
        { error: error instanceof Error ? error.message : String(error) },
        { status: 500 }
      );
    }
  }
} satisfies ExportedHandler<Env>;
