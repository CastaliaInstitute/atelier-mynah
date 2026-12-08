import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  applyFamilyTodo,
  FamilyBoardError,
  familyRepo,
  listFamilyBoards,
} from "../_shared/familyTodos.ts";

const origin = "https://mynah.castalia.institute";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth) return json({ error: "Sign in to open your family boards." }, 401);
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return json({ error: "Invalid request." }, 400);
  }

  try {
    if (body.action === "voice") {
      if (!(await familyRepo(auth))) {
        return json({ error: "Sign in with a linked Castalia account." }, 403);
      }
      if (
        typeof body.audioBase64 !== "string" || !body.audioBase64 ||
        body.audioBase64.length > 920_000 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(body.audioBase64)
      ) {
        return json(
          { error: "Record a short voice command and try again." },
          400,
        );
      }
      const backend = Deno.env.get("SUPABASE_URL");
      const apikey = Deno.env.get("SUPABASE_ANON_KEY");
      if (!backend || !apikey) {
        return json({ error: "Mynah voice is unavailable." }, 503);
      }
      const response = await fetch(
        `${backend.replace(/\/$/, "")}/functions/v1/voice-pipeline`,
        {
          method: "POST",
          headers: {
            apikey,
            Authorization: auth,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            audioBase64: body.audioBase64,
            sampleRateHertz: 16000,
            interactionMode: "family-todo",
            wakeWord: body.wakeWord === true,
          }),
          signal: AbortSignal.timeout(45000),
        },
      );
      const voice = await response.json().catch(() => null);
      if (response.status === 401) {
        return json({ error: "Sign in again to use Mynah voice." }, 401);
      }
      if (response.status === 422) {
        return json({ error: "Mynah didn’t hear a command. Try again." }, 422);
      }
      if (!response.ok || !voice) {
        return json({
          error: "Mynah voice couldn’t finish this command. Try again.",
        }, 502);
      }
      return json({ reply: voice.reply, audioBase64: voice.audioBase64 });
    }
    if (body.action === "list") {
      return json({ boards: await listFamilyBoards(auth) });
    }
    if (
      body.action !== "add" && body.action !== "complete" &&
      body.action !== "reopen"
    ) {
      return json({ error: "Choose an available checklist action." }, 400);
    }
    if (body.board !== "upstairs" && body.board !== "downstairs") {
      return json({ error: "Choose the upstairs or downstairs board." }, 400);
    }
    const task = typeof body.task === "string"
      ? body.task.replace(/\s+/g, " ").trim()
      : "";
    if (!task) return json({ error: "Enter a chore first." }, 400);
    const message = await applyFamilyTodo(auth, {
      action: body.action,
      board: body.board,
      task,
    });
    return json({ message, boards: await listFamilyBoards(auth) });
  } catch (error) {
    if (error instanceof FamilyBoardError) {
      return json({ error: error.message }, error.status);
    }
    console.error(
      "Mynah checklists:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return json({ error: "Couldn't reach the family boards. Try again." }, 502);
  }
});
