import { decodeBase64, encodeBase64 } from "jsr:@std/encoding/base64";

type Board = "upstairs" | "downstairs";
type Command =
  | { action: "list"; board: Board }
  | { action: "add" | "complete" | "reopen"; board: Board; task: string };
type TodoIntent = Command | { action: "add"; board: null; task: string };

const laundryCue =
  /\b(?:laundry|sheets?|bedding|pillowcases?|clothes|clothing|towels?|pants|socks?)\b/i;
const laundryAction =
  /^(?:wash|fold|dry|sort|hang|put away|change|do (?:the |some |a load of )?laundry|start|move|take out)\b/i;
const namedTaskPattern = /^add a (?:task|chore|to[ -]?do)(?: to)?[:, ]+(.+)$/i;
const taskOnListPattern =
  /^add (.+?) (?:to|on) (?:the |our )?(?:family )?(?:to[ -]?do list|chore list|whiteboard|board|list)$/i;

const boardPattern =
  "(upstairs|downstairs)(?: (?:to[ -]?do |chore )?(?:list|whiteboard|board))?";
const addPattern = new RegExp(
  `^(?:add|put) (.+) (?:to|on) (?:the )?${boardPattern}$`,
  "i",
);
const completePattern = new RegExp(
  `^(?:check off|mark done|cross off) (.+) (?:on|from) (?:the )?${boardPattern}$`,
  "i",
);
const listPattern = new RegExp(
  `^(?:what's on|what is on|read|show me|list) (?:the )?${boardPattern}$`,
  "i",
);

export function matchFamilyTodo(transcript: string): TodoIntent | null {
  const text = transcript.trim().replace(/[’‘]/g, "'").replace(/\s+/g, " ")
    .replace(/^(?:hey )?mynah[, ]+/i, "").replace(/[.!?]+$/, "");
  const list = text.match(listPattern);
  if (list) return { action: "list", board: list[1].toLowerCase() as Board };

  const add = text.match(addPattern);
  const match = add ?? text.match(completePattern);
  if (match) {
    return {
      action: add ? "add" : "complete",
      board: match[2].toLowerCase() as Board,
      task: match[1].trim(),
    };
  }

  if (transcript.trimEnd().endsWith("?")) return null;
  const namedTask = text.match(namedTaskPattern)?.[1] ??
    text.match(taskOnListPattern)?.[1];
  const task = (namedTask ?? text.replace(/^(?:add|(?:i|we) need to) /i, ""))
    .trim();
  if (
    namedTask ||
    ((laundryAction.test(task) || /^laundry$/i.test(task)) &&
      laundryCue.test(task))
  ) {
    return { action: "add", board: null, task };
  }
  return null;
}

function inferBoard(task: string, routing: unknown): Board | null {
  const floors = task.match(/\b(?:upstairs|downstairs)\b/gi);
  if (floors) {
    const named = new Set(floors.map((floor) => floor.toLowerCase()));
    return named.size === 1 ? floors[0].toLowerCase() as Board : null;
  }
  if (
    laundryCue.test(task) && routing && typeof routing === "object" &&
    "laundry" in routing &&
    (routing.laundry === "upstairs" || routing.laundry === "downstairs")
  ) {
    return routing.laundry;
  }
  return null;
}

function taskKey(task: string): string {
  return task.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
}

function boardItems(content: string) {
  return content.split("\n").flatMap((line, index) => {
    const item = line.match(/^- \[([ xX])\] (\S.*)$/);
    return item ? [{ index, task: item[2].trim(), done: item[1] !== " " }] : [];
  });
}

export function updateFamilyBoard(content: string, command: Command) {
  const lines = content.split("\n");
  const items = boardItems(content);
  const open = items.filter((item) => !item.done);
  const name = command.board === "upstairs" ? "Upstairs" : "Downstairs";
  if (command.action === "list") {
    const items = open.slice(0, 10).map(({ task }) => task).join("; ");
    return {
      reply: open.length
        ? `${name}: ${items}.${
          open.length > 10 ? ` Plus ${open.length - 10} more on the board.` : ""
        }`
        : `Nothing is open on the ${name} board.`,
    };
  }

  const reopening = command.action === "reopen";
  const candidates = reopening ? items.filter((item) => item.done) : open;
  const matches = candidates.filter(({ task }) =>
    taskKey(task) === taskKey(command.task)
  );
  if (command.action === "add") {
    if (matches.length) {
      return { reply: `That's already on the ${name} board.` };
    }
    return {
      content: `${content.trimEnd()}\n- [ ] ${command.task}\n`,
      reply: `Added ${command.task} to the ${name} board.`,
    };
  }

  if (matches.length !== 1) {
    return {
      reply: matches.length
        ? `I found multiple copies on the ${name} board. Update the right one in GitHub.`
        : `I couldn't find that ${
          reopening ? "completed" : "open"
        } item on the ${name} board. Ask me to read the board for the exact wording.`,
    };
  }
  const { index, task } = matches[0];
  lines[index] = lines[index].replace(
    /^- \[.\]/,
    reopening ? "- [ ]" : "- [x]",
  );
  return {
    content: lines.join("\n"),
    reply: `${
      reopening ? "Reopened" : "Checked off"
    } ${task} on the ${name} board.`,
  };
}

export async function familyRepo(auth: string): Promise<string | null> {
  if (!/^Bearer \S+$/i.test(auth)) return null;
  const url = Deno.env.get("SUPABASE_URL");
  const apikey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !apikey) throw new Error("Supabase auth is unavailable");
  const response = await fetch(`${url.replace(/\/$/, "")}/auth/v1/user`, {
    headers: { Authorization: auth, apikey },
  });
  if ([401, 403].includes(response.status)) return null;
  if (!response.ok) throw new Error(`Family auth HTTP ${response.status}`);
  const user = await response.json() as {
    id?: string;
    email?: string;
    email_confirmed_at?: string;
  };
  if (!user.id) return null;

  const map = JSON.parse(
    Deno.env.get("MYNAH_FAMILY_TODO_REPO_MAP_JSON") ??
      Deno.env.get("FAMILY_RHYTHM_REPO_MAP_JSON") ?? "{}",
  ) as {
    user_ids?: Record<string, string>;
    emails?: Record<string, string>;
  };
  const value = map.user_ids?.[user.id.toLowerCase()] ??
    (user.email_confirmed_at && user.email
      ? map.emails?.[user.email.toLowerCase()]
      : undefined);
  if (typeof value !== "string") return null;
  const repo = value.includes("/") ? value : `CastaliaInstitute/${value}`;
  return /^CastaliaInstitute\/castalia-(?:family-)?[a-z0-9][a-z0-9-]*$/i.test(
      repo,
    )
    ? repo
    : null;
}

export class FamilyBoardError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function familyBoards(auth: string) {
  const repo = await familyRepo(auth);
  if (!repo) {
    throw new FamilyBoardError(
      403,
      "Sign in with a Castalia account linked to your family boards.",
    );
  }
  const token = (Deno.env.get("MYNAH_FAMILY_TODO_GITHUB_TOKEN") ??
    Deno.env.get("FAMILY_RHYTHM_GITHUB_TOKEN"))?.trim();
  if (!token) {
    throw new FamilyBoardError(
      503,
      "The family boards aren't connected to Mynah yet.",
    );
  }
  return {
    contentsUrl: `https://api.github.com/repos/${repo}/contents/todos`,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
    },
  };
}

async function readBoard(url: string, headers: HeadersInit) {
  const current = await fetch(url, { headers });
  if (!current.ok) throw new Error(`GitHub board read HTTP ${current.status}`);
  const file = await current.json() as {
    sha?: string;
    content?: string;
    encoding?: string;
  };
  if (!file.sha || !file.content || file.encoding !== "base64") {
    throw new Error("GitHub did not return a Markdown board");
  }
  return {
    sha: file.sha,
    content: new TextDecoder().decode(
      decodeBase64(file.content.replace(/\s/g, "")),
    ),
  };
}

export async function listFamilyBoards(auth: string) {
  const { contentsUrl, headers } = await familyBoards(auth);
  const [upstairs, downstairs] = await Promise.all([
    readBoard(`${contentsUrl}/upstairs.md`, headers),
    readBoard(`${contentsUrl}/downstairs.md`, headers),
  ]);
  return {
    upstairs: boardItems(upstairs.content).map(({ task, done }) => ({
      task,
      done,
    })),
    downstairs: boardItems(downstairs.content).map(({ task, done }) => ({
      task,
      done,
    })),
  };
}

export async function applyFamilyTodo(
  auth: string,
  intent: TodoIntent,
): Promise<string> {
  const { contentsUrl, headers } = await familyBoards(auth);
  if (intent.action !== "list" && intent.task.length > 240) {
    throw new FamilyBoardError(
      400,
      "Please use a shorter task description for the board.",
    );
  }

  let command: Command;
  if (intent.board === null) {
    const routingResponse = await fetch(`${contentsUrl}/routing.json`, {
      headers: { ...headers, Accept: "application/vnd.github.raw+json" },
    });
    if (!routingResponse.ok && routingResponse.status !== 404) {
      throw new Error(`GitHub board routing HTTP ${routingResponse.status}`);
    }
    const routing = routingResponse.ok ? await routingResponse.json() : null;
    const board = inferBoard(intent.task, routing);
    if (!board) {
      return `Which board should I use? Say “Add ${intent.task} to the upstairs board” or name the downstairs board.`;
    }
    command = { ...intent, board };
  } else {
    command = intent;
  }
  const url = `${contentsUrl}/${command.board}.md`;

  for (let attempt = 0; attempt < 3; attempt++) {
    const { sha, content } = await readBoard(url, headers);
    const result = updateFamilyBoard(content, command);
    if (result.content === undefined) return result.reply;

    const saved = await fetch(url, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        message: `Update ${command.board} family to-do board`,
        content: encodeBase64(new TextEncoder().encode(result.content)),
        sha,
      }),
    });
    await saved.body?.cancel();
    if (saved.ok) return result.reply;
    if (saved.status !== 409) {
      throw new Error(`GitHub board write HTTP ${saved.status}`);
    }
  }
  throw new FamilyBoardError(
    409,
    "The board is changing right now. Please try again.",
  );
}

export async function runFamilyTodo(
  auth: string,
  intent: TodoIntent,
): Promise<string> {
  try {
    return await applyFamilyTodo(auth, intent);
  } catch (error) {
    if (error instanceof FamilyBoardError) return error.message;
    console.error(
      "Family to-do board:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return "I couldn't confirm the family board update. Please check the board or try again.";
  }
}
