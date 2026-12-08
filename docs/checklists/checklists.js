import { base, anon } from "./config.js";
import { setupMedia } from "./media.js?v=8";

const select = (id) => document.getElementById(id);
const names = { upstairs: "Upstairs", downstairs: "Downstairs" };
const preferencesKey = "mynah-checklists-display";
const sessionKey = "mynah-checklists-session";
const kioskKey = "mynah-checklists-kiosk";
const boardNodes = {};
let data = {};
let requestQueue = Promise.resolve();
let wakeLock;
let installPrompt;
let refreshPromise;
let session = storedSession();
const media = setupMedia({
  status,
  sendVoice: async (audioBase64, source) => {
    const auth = await accessToken();
    try {
      return await request("/functions/v1/mynah-checklists", {
        auth,
        body: { action: "voice", audioBase64, wakeWord: source === "wake" },
      });
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error("The tablet couldn’t reach Mynah. Check Wi-Fi and try again.");
      }
      throw error;
    }
  },
  onChange: () => sync(),
});

function storedSession() {
  try {
    return JSON.parse(localStorage.getItem(sessionKey) ?? "null");
  } catch {
    return null;
  }
}

function setSession(next) {
  session = next;
  if (next) localStorage.setItem(sessionKey, JSON.stringify(next));
  else localStorage.removeItem(sessionKey);
}

function status(message = "", error = false) {
  select("status").textContent = message;
  select("status").dataset.error = error;
}

async function request(path, { method = "POST", auth, body, signal } = {}) {
  const response = await fetch(base + path, {
    method, signal, cache: "no-store",
    headers: {
      apikey: anon,
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(
    new Error(data.error_description ?? data.message ?? data.error ?? "Mynah is unavailable. Try again."),
    { status: response.status },
  );
  return data;
}

async function accessToken() {
  if (!session) throw new Error("Sign in to open your boards.");
  if (session.expiresAt > Date.now() + 60_000) return session.access;
  if (!refreshPromise) {
    const refresh = async () => {
      const current = storedSession();
      if (!current) throw new Error("Sign in to open your boards.");
      if (current.expiresAt > Date.now() + 60_000) {
        session = current;
        return current.access;
      }
      const next = await request("/auth/v1/token?grant_type=refresh_token", {
        body: { refresh_token: current.refresh },
      });
      if (storedSession()?.refresh !== current.refresh) throw new Error("Sign in to open your boards.");
      saveTokens(next);
      return session.access;
    };
    refreshPromise = (navigator.locks
      ? navigator.locks.request(sessionKey, refresh)
      : refresh()).finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

function saveTokens(tokens) {
  setSession({
    access: tokens.access_token,
    refresh: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  });
}

function applyDisplay() {
  const display = select("display").value;
  select("boards").dataset.display = display;
  for (const [board, node] of Object.entries(boardNodes)) {
    node.hidden = display !== "both" && display !== board;
  }
}

async function applyKiosk(enabled) {
  document.body.classList.toggle("kiosk", enabled);
  select("exit-kiosk").hidden = !enabled || !session;
  if (!enabled || !session || document.hidden) {
    await wakeLock?.release();
    wakeLock = undefined;
  } else if (navigator.wakeLock && (!wakeLock || wakeLock.released)) {
    wakeLock = await navigator.wakeLock.request("screen").catch(() => undefined);
  }
}

function render(boards) {
  for (const [board, node] of Object.entries(boardNodes)) {
    if (JSON.stringify(data[board]) === JSON.stringify(boards[board])) continue;
    const items = boards[board];
    const openCount = items.filter((item) => !item.done).length;
    node.querySelector(".count").textContent = `${openCount} open`;
    node.querySelector(".empty").hidden = items.length > 0;
    node.querySelector(".tasks").replaceChildren(...items.map(({ task, done }) => {
      const li = document.createElement("li");
      const row = document.createElement(done ? "div" : "button");
      row.className = done ? "item item-done" : "item";
      const box = document.createElement("span");
      box.className = "box";
      box.setAttribute("aria-hidden", "true");
      const label = document.createElement(done ? "s" : "span");
      label.textContent = task;
      if (done) {
        box.textContent = "✓";
        const completed = document.createElement("span");
        completed.className = "sr-only";
        completed.textContent = "Completed: ";
        row.append(completed);
      } else {
        row.type = "button";
        row.setAttribute("aria-label", `Check off ${task}`);
        row.onclick = async () => {
          row.disabled = true;
          await sync({ action: "complete", board, task });
          row.disabled = false;
        };
      }
      row.append(box, label);
      li.append(row);
      return li;
    }));
  }
  data = boards;
  select("boards").hidden = false;
}

function sync(body = { action: "list" }) {
  const operation = requestQueue.then(() => syncBoards(body));
  requestQueue = operation;
  return operation;
}

async function syncBoards(body) {
  if (!session) return false;
  try {
    const access = await accessToken();
    const result = await request("/functions/v1/mynah-checklists", { auth: access, body });
    if (!session || session.access !== access) return false;
    render(result.boards);
    if (result.message || select("status").dataset.error === "true") status(result.message);
    return true;
  } catch (error) {
    if (error.status === 401 || (error.status === 400 && body.action === "list")) {
      setSession(null);
      showSession();
    }
    if (error.status === 403) select("boards").hidden = true;
    status(error.status === 403
      ? "This Castalia account isn’t linked to the family boards. Sign out to use a different account."
      : error.message, true);
    return false;
  }
}

function showSession() {
  select("sign-in-panel").hidden = Boolean(session);
  select("toolbar").hidden = !session;
  select("media-controls").hidden = !session;
  if (!session) {
    media.close();
    select("boards").hidden = true;
    data = {};
    for (const node of Object.values(boardNodes)) {
      for (const list of node.querySelectorAll("ul")) list.replaceChildren();
      node.querySelector("input").value = "";
    }
  }
  void applyKiosk(Boolean(session) && localStorage.getItem(kioskKey) === "true");
}

for (const [board, name] of Object.entries(names)) {
  const node = select("board-template").content.firstElementChild.cloneNode(true);
  node.querySelector("h2").textContent = name;
  const form = node.querySelector("form");
  const input = form.querySelector("input");
  input.setAttribute("aria-label", `Add a chore to ${name}`);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const task = input.value.trim();
    if (!task) return;
    const button = form.querySelector("button");
    button.disabled = true;
    if (await sync({ action: "add", board, task }) && input.value.trim() === task) input.value = "";
    button.disabled = false;
  };
  boardNodes[board] = node;
  select("boards").append(node);
}

let pairing;

function clearSignInCode() {
  select("sign-in-code").hidden = true;
  select("sign-in-code").removeAttribute("src");
  select("sign-in").hidden = true;
  select("sign-in").removeAttribute("href");
}

async function startSignIn() {
  if (session || pairing) return;
  const attempt = new AbortController();
  pairing = attempt;
  const { signal } = attempt;
  select("new-sign-in-code").hidden = true;
  status("Getting a sign-in code…");

  try {
    const pair = await request("/functions/v1/mynah-castalia-link/start", { signal });
    const query = new URLSearchParams({ pair_id: pair.pair_id, pair_secret: pair.pair_secret });
    const login = new URLSearchParams({ pair: pair.pair_id, key: pair.pair_secret });
    const url = `${base}/functions/v1/mynah-castalia-link?${login}`;
    if (signal.aborted || session) return;
    select("sign-in").href = url;
    select("sign-in").hidden = false;

    try {
      const { default: makeQR } = await import("./vendor/qrcode.mjs");
      if (signal.aborted || session) return;
      const code = makeQR(0, "M");
      code.addData(url);
      code.make();
      select("sign-in-code").src = code.createDataURL(5);
      select("sign-in-code").hidden = false;
      status();
    } catch {
      status("The QR code couldn’t load. You can still sign in on this device.", true);
    }

    const expiresAt = Date.now() + 10 * 60_000;
    while (Date.now() < expiresAt) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (signal.aborted || session) return;
      const result = await request(`/functions/v1/mynah-castalia-link/poll?${query}`, {
        method: "GET", signal,
      });
      if (signal.aborted || session) return;
      if (result.status === "ready") {
        saveTokens(result);
        showSession();
        status();
        await sync();
        return;
      }
      if (result.status === "consumed") break;
    }
    throw new Error("This sign-in code has expired. Get a new code to try again.");
  } catch (error) {
    if (!signal.aborted && !session) status(error.message, true);
  } finally {
    pairing = undefined;
    clearSignInCode();
    select("new-sign-in-code").hidden = Boolean(session);
  }
}

select("new-sign-in-code").onclick = () => void startSignIn();

select("sign-out").onclick = () => {
  const access = session?.access;
  setSession(null);
  showSession();
  status();
  if (access) void request("/auth/v1/logout?scope=local", { auth: access }).catch(() => {});
  void startSignIn();
};

const preferred = localStorage.getItem(preferencesKey);
select("display").value = ["upstairs", "downstairs"].includes(preferred) ? preferred : "both";
select("display").onchange = () => {
  localStorage.setItem(preferencesKey, select("display").value);
  applyDisplay();
};
select("kiosk").onclick = () => {
  localStorage.setItem(kioskKey, "true");
  void applyKiosk(true);
};
select("exit-kiosk").onclick = () => {
  localStorage.removeItem(kioskKey);
  void applyKiosk(false);
};
document.addEventListener("visibilitychange", () => {
  void applyKiosk(Boolean(session) && localStorage.getItem(kioskKey) === "true");
  if (!document.hidden) void sync();
});
window.addEventListener("storage", (event) => {
  if (event.key === sessionKey) {
    session = storedSession();
    showSession();
    if (session) {
      pairing?.abort();
      void sync();
    } else {
      void startSignIn();
    }
  }
});
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  select("install").hidden = false;
});
select("install").onclick = async () => {
  await installPrompt?.prompt();
  select("install").hidden = true;
};
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
setInterval(() => { if (!document.hidden) void sync(); }, 30_000);
applyDisplay();
showSession();
if (session) void sync();
else void startSignIn();
