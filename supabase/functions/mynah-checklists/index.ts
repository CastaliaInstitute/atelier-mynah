import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  applyFamilyTodo,
  FamilyBoardError,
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
    if (body.action === "list") {
      return json({ boards: await listFamilyBoards(auth) });
    }
    if (body.action !== "add" && body.action !== "complete") {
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
