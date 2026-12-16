import { parentPort, type MessagePort } from "node:worker_threads";
import { createServer, type Server, type ServerResponse } from "node:http";

export interface ToolCallScript {
  name: string;
  args: Record<string, unknown>;
}

export type ManagerTurn = ToolCallScript | { text: string };

export interface GhRequest {
  method: string;
  path: string;
  body?: unknown;
}

export interface LlmRequest {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  messageRoles: string[];
  stream?: unknown;
  bodyKeys?: string[];
}

export interface FakePullRequestComment {
  databaseId: number;
  author: { login: string } | null;
  createdAt: string;
}

export interface FakePullRequest {
  number: number;
  state: string;
  merged: boolean;
  isDraft?: boolean;
  reviewDecision: string | null;
  // CI check status of the PR head (GitHub StatusState) or null/undefined
  // when the head has no checks. Reshaped into the commits connection the
  // evidence parser expects.
  checkStatus?: string | null;
  headRefName: string;
  headRefOid: string;
  comments: FakePullRequestComment[];
  // Inline review comments grouped into threads, mirroring the GraphQL
  // reviewThreads shape the evidence parser expects.
  reviewThreads?: Array<{ comments: FakePullRequestComment[] }>;
}

export interface FakeGithub {
  user: { login: string };
  issues: unknown[];
  comments: Record<number, unknown[]>;
  pullRequests?: FakePullRequest[];
}

interface WorkerState {
  github: FakeGithub;
  managerTurns: ManagerTurn[];
  workerFinalText: string;
  managerModel: string;
}

interface AssistantMessage {
  role: "assistant";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

const port = parentPort as MessagePort;

let state: WorkerState = {
  github: { user: { login: "openspec-bot" }, issues: [], comments: {} },
  managerTurns: [],
  workerFinalText: "worker completed its task",
  managerModel: "small-model",
};
const ghRequests: GhRequest[] = [];
const llmRequests: LlmRequest[] = [];
let callCounter = 0;

function assistantMessageFor(turn: ManagerTurn): AssistantMessage {
  if ("name" in turn) {
    callCounter += 1;
    return {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: `call_${callCounter}`,
          type: "function",
          function: { name: turn.name, arguments: JSON.stringify(turn.args) },
        },
      ],
    };
  }
  return { role: "assistant", content: turn.text };
}

interface StreamChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: Record<string, unknown>;
    finish_reason: string | null;
  }>;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

function streamChunk(
  id: string,
  created: number,
  model: string,
  delta: Record<string, unknown>,
  finishReason: string | null,
  usage?: StreamChunk["usage"]
): string {
  const chunk: StreamChunk = {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
  if (usage) {
    chunk.usage = usage;
  }
  return JSON.stringify(chunk);
}

// writeStreamResponse emits the assistant message as OpenAI-style SSE chunks,
// which is what the Pi SDK's streaming client expects.
function writeStreamResponse(
  res: ServerResponse,
  model: string,
  message: AssistantMessage
): void {
  const id = `chatcmpl-test-${callCounter}`;
  const created = Math.floor(Date.now() / 1000);
  const events: string[] = [];

  const firstDelta: Record<string, unknown> = { role: "assistant" };
  if (message.content !== null) {
    firstDelta.content = message.content;
  }
  events.push(streamChunk(id, created, model, firstDelta, null));

  if (message.tool_calls) {
    for (const [index, toolCall] of message.tool_calls.entries()) {
      events.push(
        streamChunk(id, created, model, {
          tool_calls: [
            {
              index,
              id: toolCall.id,
              type: "function",
              function: { name: toolCall.function.name, arguments: "" },
            },
          ],
        }, null)
      );
      const args = toolCall.function.arguments;
      const step = 64;
      for (let pos = 0; pos < args.length; pos += step) {
        events.push(
          streamChunk(id, created, model, {
            tool_calls: [
              { index, function: { arguments: args.slice(pos, pos + step) } },
            ],
          }, null)
        );
      }
    }
  }

  events.push(
    streamChunk(
      id,
      created,
      model,
      {},
      message.tool_calls ? "tool_calls" : "stop",
      { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
    )
  );

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  for (const event of events) {
    res.write(`data: ${event}\n\n`);
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

function stringifyContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        typeof part === "object" && part !== null && "text" in part
          ? String((part as { text: unknown }).text)
          : ""
      )
      .join("\n");
  }
  return "";
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const json = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(json),
  });
  res.end(json);
}

function handleLlm(res: ServerResponse, body: string): void {
  const parsed = body ? (JSON.parse(body) as Record<string, unknown>) : {};
  const model = typeof parsed.model === "string" ? parsed.model : "";
  const messages = (parsed.messages ?? []) as Array<Record<string, unknown>>;
  const systemMessage = messages.find((message) => message.role === "system");
  const userMessages = messages.filter((message) => message.role === "user");
  const lastUser = userMessages[userMessages.length - 1];
  llmRequests.push({
    model,
    systemPrompt: stringifyContent(systemMessage?.content),
    userPrompt: stringifyContent(lastUser?.content),
    stream: parsed.stream,
    bodyKeys: Object.keys(parsed),
    messageRoles: messages.map((message) => {
      const role = String(message.role ?? "?");
      if (message.tool_calls !== undefined) {
        return `${role}+tool_calls`;
      }
      if (message.role === "tool") {
        return `tool(${String((message as Record<string, unknown>).tool_call_id ?? "?")})`;
      }
      return role;
    }),
  });

  const isManager = model === state.managerModel;
  let turn: ManagerTurn;
  if (isManager) {
    const managerIndex = llmRequests.filter(
      (request) => request.model === state.managerModel
    ).length;
    turn =
      managerIndex <= state.managerTurns.length
        ? state.managerTurns[managerIndex - 1]
        : { text: "cycle complete" };
  } else {
    turn = { text: state.workerFinalText };
  }

  writeStreamResponse(res, model, assistantMessageFor(turn));
}

// buildGraphQlEvidence serves the evidence fixture derived from harness state:
// REST-style issue and comment fixtures and PR fixtures (conversation comments
// plus inline review threads) are reshaped into the GraphQL node/connection
// shape the agent's evidence parser expects.
function buildGraphQlEvidence(): unknown {
  const issues = (state.github.issues as Array<Record<string, unknown>>).map(
    (issue) => {
      const number = Number(issue.number ?? 0);
      const comments = (state.github.comments[number] ?? []) as Array<
        Record<string, unknown>
      >;
      return {
        number,
        labels: { nodes: issue.labels ?? [] },
        comments: {
          nodes: comments.map((comment) => ({
            databaseId: comment.id,
            author: comment.user ?? null,
            createdAt: comment.created_at,
          })),
        },
      };
    }
  );
  const pullRequests = (state.github.pullRequests ?? []).map((pr) => ({
    ...pr,
    comments: { nodes: pr.comments ?? [] },
    reviewThreads: {
      nodes: (pr.reviewThreads ?? []).map((thread) => ({
        comments: { nodes: thread.comments ?? [] },
      })),
    },
    commits: {
      nodes: pr.checkStatus
        ? [{ commit: { statusCheckRollup: { state: pr.checkStatus } } }]
        : [],
    },
  }));
  return {
    data: {
      repository: {
        issues: { nodes: issues },
        pullRequests: { nodes: pullRequests },
        refs: { nodes: [] },
      },
    },
  };
}

function handleGithub(
  method: string,
  path: string,
  body: string,
  res: ServerResponse
): void {
  let parsedBody: unknown;
  if (body) {
    try {
      parsedBody = JSON.parse(body);
    } catch {
      parsedBody = undefined;
    }
  }
  ghRequests.push({ method, path, body: parsedBody });

  if (method === "GET" && path === "/user") {
    sendJson(res, 200, state.github.user);
    return;
  }
  if (method === "POST" && path === "/graphql") {
    sendJson(res, 200, buildGraphQlEvidence());
    return;
  }
  const commentsMatch = path.match(
    /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/
  );
  if (commentsMatch) {
    const issueNumber = Number(commentsMatch[1]);
    if (method === "GET") {
      sendJson(res, 200, state.github.comments[issueNumber] ?? []);
      return;
    }
    if (method === "POST") {
      sendJson(res, 201, { id: Date.now() });
      return;
    }
  }
  if (method === "GET" && /^\/repos\/[^/]+\/[^/]+\/issues$/.test(path)) {
    sendJson(res, 200, state.github.issues);
    return;
  }
  sendJson(res, 404, { message: `unrouted: ${method} ${path}` });
}

const server: Server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      handleLlm(res, body);
    } else {
      handleGithub(req.method ?? "GET", url.pathname, body, res);
    }
  });
});

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  const listenPort =
    typeof address === "object" && address !== null ? address.port : 0;
  port.postMessage({ type: "ready", port: listenPort });
});

port.on("message", (message: { type: string; id?: number; [key: string]: unknown }) => {
  if (message.type === "state") {
    state = {
      github: message.github as FakeGithub,
      managerTurns: (message.managerTurns ?? []) as ManagerTurn[],
      workerFinalText: (message.workerFinalText as string) ?? state.workerFinalText,
      managerModel: (message.managerModel as string) ?? state.managerModel,
    };
    port.postMessage({ type: "ack", id: message.id });
    return;
  }
  if (message.type === "requests") {
    port.postMessage({
      type: "requests-response",
      id: message.id,
      gh: ghRequests,
      llm: llmRequests,
    });
    return;
  }
});
