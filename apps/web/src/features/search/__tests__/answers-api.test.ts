import { describe, expect, it } from "vitest";
import { isApiError } from "@/lib/http/errors";
import { type AnswerEvent, parseAnswerEvent, streamAnswer } from "../answers-api";

const source = { n: 1, kind: "file", title: "Launch plan.md", path: "/Fernway/docs/Launch plan.md", nodeId: "n1", passage: "Launch day is Dec 25." };

/** A fetch that answers with `body`, as the API streams it. */
function fakeFetch(status: number, body: string): typeof fetch {
  return async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          const bytes = new TextEncoder().encode(body);
          // In two pieces, cut in the middle of an event.
          controller.enqueue(bytes.slice(0, 40));
          controller.enqueue(bytes.slice(40));
          controller.close();
        },
      }),
      { status, headers: { "content-type": status === 200 ? "text/event-stream" : "application/json" } },
    );
}

describe("an answer's events", () => {
  it("reads what the stream sends, leaving out what it can't open", () => {
    expect(parseAnswerEvent("answer.started", JSON.stringify({ answerId: "a1", parentId: null, sources: [source, { n: 2, kind: "chat", title: "x" }, { n: 3, kind: "folder" }] }))).toEqual({
      type: "answer.started",
      answerId: "a1",
      parentId: null,
      sources: [
        { n: 1, kind: "file", title: "Launch plan.md", path: "/Fernway/docs/Launch plan.md", nodeId: "n1", taskId: null, chatId: null, messageId: null, commentId: null, userId: null, teamId: null, status: null, passage: "Launch day is Dec 25.", updatedAt: null },
      ],
    });
    expect(parseAnswerEvent("answer.delta", '{"text":"Launch "}')).toEqual({ type: "answer.delta", text: "Launch " });
    expect(parseAnswerEvent("answer.completed", '{"answerId":"a1","text":"Done [1].","citations":[1]}')).toEqual({ type: "answer.completed", answerId: "a1", text: "Done [1].", citations: [1] });
    expect(parseAnswerEvent("answer.none", "{}")).toEqual({ type: "answer.none", message: "Nothing you can open answers this." });
    expect(parseAnswerEvent("answer.unknown", "{}")).toBeNull();
    expect(parseAnswerEvent("answer.delta", "not json")).toBeNull();
  });

  it("streams events over fetch, and throws a refusal with its code", async () => {
    const events: AnswerEvent[] = [];
    const stream =
      `: answering\n\nevent: answer.started\ndata: ${JSON.stringify({ answerId: "a1", parentId: null, sources: [source] })}\n\n` +
      'event: answer.delta\ndata: {"text":"Dec 25 [1]."}\n\nevent: answer.completed\ndata: {"answerId":"a1","text":"Dec 25 [1].","citations":[1]}\n\n';
    await streamAnswer({ workspaceId: "w1", q: "When?" }, (event) => events.push(event), new AbortController().signal, fakeFetch(200, stream));
    expect(events.map((event) => event.type)).toEqual(["answer.started", "answer.delta", "answer.completed"]);

    const refused = await streamAnswer(
      { workspaceId: "w1", q: "When?" },
      () => undefined,
      new AbortController().signal,
      fakeFetch(409, JSON.stringify({ error: { code: "no_model", message: "Answers need a model." } })),
    ).catch((error: unknown) => error);
    expect(isApiError(refused, "no_model")).toBe(true);
    expect((refused as Error).message).toBe("Answers need a model.");
  });
});
