import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, HttpQuestionRepository, resolveApiBaseUrl } from "./httpRepository";
import type { Question, ValidatedQuestionDraft } from "./types";

const BASE_URL = "http://api.test:8080";

function buildValue(overrides: Partial<ValidatedQuestionDraft> = {}): ValidatedQuestionDraft {
  return {
    questionText: "What is 2 + 2?",
    options: [
      { id: "opt-a", text: "2" },
      { id: "opt-b", text: "3" },
      { id: "opt-c", text: "4" },
      { id: "opt-d", text: "5" },
    ],
    correctOptionId: "opt-c",
    explanation: "Two plus two is four.",
    difficulty: "EASY",
    metadata: { exam: "SSC CGL", subject: "Maths", chapter: "Arithmetic", topic: "Addition" },
    ...overrides,
  };
}

function apiQuestion(overrides: Partial<Question> = {}): Question {
  return {
    id: "q-1",
    ...buildValue(),
    sourceType: "MANUAL",
    createdAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-11-01T10:00:00Z",
    ...overrides,
  };
}

/**
 * Minimal Response stand-in. jsdom does not implement fetch/Response, and these
 * tests only need ok/status/json, so stubbing the shape keeps them independent
 * of the runtime (and of undici internals).
 */
function fakeResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  } as unknown as Response;
}

function problem(status: number, detail: string, fieldErrors?: Record<string, string>): Response {
  return fakeResponse(status, {
    type: "about:blank",
    title: status === 400 ? "Validation failed" : "Not found",
    status,
    detail,
    ...(fieldErrors ? { fieldErrors } : {}),
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveApiBaseUrl", () => {
  it("defaults to localhost:8080 when the variable is unset or blank", () => {
    expect(resolveApiBaseUrl(undefined)).toBe("http://localhost:8080");
    expect(resolveApiBaseUrl("   ")).toBe("http://localhost:8080");
  });

  it("trims the value and any trailing slashes", () => {
    expect(resolveApiBaseUrl(" https://api.example.com/ ")).toBe("https://api.example.com");
  });
});

describe("HttpQuestionRepository", () => {
  const repo = new HttpQuestionRepository(BASE_URL);

  it("lists questions from GET /api/questions", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(200, [apiQuestion()]));

    const questions = await repo.list();

    expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/questions`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    expect(questions).toHaveLength(1);
    expect(questions[0]?.questionText).toBe("What is 2 + 2?");
    expect(questions[0]?.metadata.subject).toBe("Maths");
  });

  it("defaults missing metadata instead of returning a partial object", async () => {
    fetchMock.mockResolvedValueOnce(
      fakeResponse(200, [{ id: "q-1", questionText: "Q", options: [], correctOptionId: "", difficulty: "EASY" }]),
    );

    const [question] = await repo.list();

    expect(question?.metadata).toEqual({ exam: "", subject: "", chapter: "", topic: "" });
    expect(question?.sourceType).toBe("MANUAL");
  });

  it("returns null when the API answers 404 for an id", async () => {
    fetchMock.mockResolvedValueOnce(problem(404, "Question missing not found."));

    expect(await repo.get("missing")).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/questions/missing`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
  });

  it("GETs a single question", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(200, apiQuestion()));

    const question = await repo.get("q-1");

    expect(question?.id).toBe("q-1");
    expect(question?.correctOptionId).toBe("opt-c");
  });

  it("creates with POST and sends the draft without server-owned fields", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(201, apiQuestion()));

    const created = await repo.create(buildValue());

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/api/questions`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      Accept: "application/json",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(init.body as string)).toEqual(buildValue());
    expect(created.id).toBe("q-1");
  });

  it("updates with PUT and keeps option ids so the answer stays valid", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(200, apiQuestion({ questionText: "What is 3 + 3?" })));

    const updated = await repo.update("q-1", buildValue({ questionText: "What is 3 + 3?" }));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/api/questions/q-1`);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body as string).options[2]).toEqual({ id: "opt-c", text: "4" });
    expect(updated.questionText).toBe("What is 3 + 3?");
  });

  it("URL-encodes ids", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(204, undefined));

    await repo.remove("a b/c");

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${BASE_URL}/api/questions/a%20b%2Fc`);
  });

  it("removes with DELETE and accepts 204", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(204, undefined));

    await expect(repo.remove("q-1")).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/api/questions/q-1`);
    expect(init.method).toBe("DELETE");
    expect(init.body).toBeUndefined();
  });

  it("surfaces the server's detail message for a missing id on update", async () => {
    fetchMock.mockResolvedValueOnce(problem(404, "Question q-9 not found."));

    const error = await repo.update("q-9", buildValue()).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(404);
    expect((error as ApiError).message).toBe("Question q-9 not found.");
  });

  it("exposes validation errors keyed like the form's error map", async () => {
    fetchMock.mockResolvedValueOnce(
      problem(400, "Validation failed.", { options: "Option B duplicates Option A. Options must be different." }),
    );

    const error = (await repo.create(buildValue()).catch((caught: unknown) => caught)) as ApiError;

    expect(error.status).toBe(400);
    expect(error.message).toBe("Validation failed.");
    expect(error.fieldErrors).toEqual({
      options: "Option B duplicates Option A. Options must be different.",
    });
  });

  it("falls back to a status-based message when the body has no detail", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(404, {}));

    const error = (await repo.remove("q-9").catch((caught: unknown) => caught)) as ApiError;

    expect(error.status).toBe(404);
    expect(error.message).toBe("That question no longer exists.");
  });

  it("reports an unreachable API instead of leaking 'Failed to fetch'", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const error = (await repo.list().catch((caught: unknown) => caught)) as ApiError;

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.message).toBe(
      `Could not reach the question API at ${BASE_URL}. Is the backend running?`,
    );
  });

  it("reports a non-JSON success body as an ApiError", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(200, undefined));

    const error = (await repo.list().catch((caught: unknown) => caught)) as ApiError;

    expect(error.status).toBe(200);
    expect(error.message).toContain("not valid JSON");
  });

  it("tolerates a trailing slash on the configured base URL", async () => {
    fetchMock.mockResolvedValueOnce(fakeResponse(200, []));

    await new HttpQuestionRepository("http://api.test:8080//").list();

    expect(fetchMock.mock.calls[0]?.[0]).toBe("http://api.test:8080/api/questions");
  });
});
