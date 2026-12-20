// @vitest-environment node
import { describe, expect, it } from "vitest";
import { ApiError, HttpQuestionRepository } from "./httpRepository";
import type { ValidatedQuestionDraft } from "./types";

/**
 * Runs the real repository against the real Spring Boot API and MySQL. Opt-in
 * because it needs the backend up, so it stays out of the default `npm test`:
 *
 *   ../scripts/dev-db.sh start
 *   cd backend && ./mvnw spring-boot:run
 *   cd frontend && RUN_API_INTEGRATION=1 npm test
 *
 * Every record it creates is deleted again, so it leaves the dev database as
 * it found it.
 */
const enabled = process.env.RUN_API_INTEGRATION === "1";
const baseUrl = process.env.API_BASE_URL ?? "http://localhost:8080";

function buildValue(questionText: string): ValidatedQuestionDraft {
  return {
    questionText,
    options: [
      { id: "it-opt-a", text: "Alpha" },
      { id: "it-opt-b", text: "Bravo" },
      { id: "it-opt-c", text: "Charlie" },
      { id: "it-opt-d", text: "Delta" },
    ],
    correctOptionId: "it-opt-b",
    explanation: "Bravo is the second letter.",
    difficulty: "MEDIUM",
    metadata: { exam: "Integration", subject: "Testing", chapter: "M3", topic: "HTTP" },
  };
}

describe.runIf(enabled)("HttpQuestionRepository against the live API", () => {
  const repo = new HttpQuestionRepository(baseUrl);
  const marker = `integration ${Date.now().toString(36)}`;

  it("runs the full create → read → list → update → delete cycle", async () => {
    const created = await repo.create(buildValue(`${marker} question`));
    expect(created.id).toBeTruthy();
    expect(created.sourceType).toBe("MANUAL");
    expect(created.createdAt).toBe(created.updatedAt);

    try {
      const fetched = await repo.get(created.id);
      expect(fetched?.questionText).toBe(`${marker} question`);
      // Server-side trimming: values arrive normalized.
      expect(fetched?.metadata.exam).toBe("Integration");

      const listed = await repo.list();
      expect(listed.some((question) => question.id === created.id)).toBe(true);
      expect(listed[0]?.id).toBe(created.id);

      const updated = await repo.update(created.id, buildValue(`${marker} edited`));
      expect(updated.id).toBe(created.id);
      expect(updated.createdAt).toBe(created.createdAt);
      expect(updated.questionText).toBe(`${marker} edited`);
      expect(updated.options[1]?.id).toBe("it-opt-b");

      await repo.remove(created.id);
      expect(await repo.get(created.id)).toBeNull();
    } finally {
      // Best effort: a failed assertion above must not leave rows behind.
      await repo.remove(created.id).catch(() => undefined);
    }
  });

  it("returns null for an unknown id", async () => {
    expect(await repo.get("does-not-exist")).toBeNull();
  });

  it("raises the server's validation detail as an ApiError", async () => {
    const invalid = { ...buildValue("duplicate options"), options: buildValue("x").options.map((o) => ({ ...o, text: "Same" })) };

    const error = (await repo.create(invalid).catch((caught: unknown) => caught)) as ApiError;

    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.fieldErrors.options).toContain("duplicates");
  });
});
