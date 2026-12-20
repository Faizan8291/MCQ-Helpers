import type { Question, QuestionOption, ValidatedQuestionDraft } from "./types";

/**
 * HTTP implementation of the persistence seam, talking to the Spring Boot API
 * in `backend/`. It implements the same QuestionRepository contract as the
 * in-memory version, so no component, page or hook changes when it is swapped
 * in — that was the point of keeping the interface async from day one.
 */

const DEFAULT_BASE_URL = "http://localhost:8080";

/**
 * NEXT_PUBLIC_API_URL is inlined by Next at build time, so it must be read as a
 * literal member expression and never destructured off `process.env`.
 * A trailing slash is stripped so paths do not end up with a double slash.
 */
export function resolveApiBaseUrl(raw: string | undefined = process.env.NEXT_PUBLIC_API_URL): string {
  const trimmed = (raw ?? "").trim();
  return (trimmed === "" ? DEFAULT_BASE_URL : trimmed).replace(/\/+$/, "");
}

/** Shape of the RFC 9457 problem+json body the API returns for every error. */
interface ProblemBody {
  title?: string;
  detail?: string;
  fieldErrors?: Record<string, string>;
}

/**
 * A failed API call. `status` is 0 when the request never reached the server
 * (backend down, CORS block, offline), which is otherwise indistinguishable
 * from a bug at the call site.
 *
 * `fieldErrors` carries the server's per-field messages, keyed exactly like
 * the frontend's own error map, so a future form revision can highlight fields
 * without a translation layer.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly fieldErrors: Record<string, string>;

  constructor(message: string, status: number, fieldErrors: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

/** The request body the API accepts; identity and timestamps are server-owned. */
interface QuestionPayload {
  questionText: string;
  options: QuestionOption[];
  correctOptionId: string;
  explanation: string;
  difficulty: ValidatedQuestionDraft["difficulty"];
  metadata: ValidatedQuestionDraft["metadata"];
}

function toPayload(value: ValidatedQuestionDraft): QuestionPayload {
  // Option ids are sent back so the correctOptionId the teacher picked keeps
  // referring to the same choice after the server replaces the option rows.
  return {
    questionText: value.questionText,
    options: value.options.map((option) => ({ id: option.id, text: option.text })),
    correctOptionId: value.correctOptionId,
    explanation: value.explanation,
    difficulty: value.difficulty,
    metadata: { ...value.metadata },
  };
}

/**
 * Normalizes a response body into a Question. The API always sends every
 * field, but QuestionCard and the form read `metadata.*` directly, so a null
 * or missing nested object is defaulted here rather than crashing a render.
 */
function toQuestion(body: unknown): Question {
  const raw = (body ?? {}) as Partial<Question>;
  const metadata = raw.metadata ?? ({} as Question["metadata"]);
  const options = Array.isArray(raw.options) ? raw.options : [];
  return {
    id: String(raw.id ?? ""),
    questionText: String(raw.questionText ?? ""),
    options: options.map((option) => ({ id: String(option.id ?? ""), text: String(option.text ?? "") })),
    correctOptionId: String(raw.correctOptionId ?? ""),
    explanation: String(raw.explanation ?? ""),
    difficulty: raw.difficulty as Question["difficulty"],
    sourceType: (raw.sourceType ?? "MANUAL") as Question["sourceType"],
    metadata: {
      exam: String(metadata.exam ?? ""),
      subject: String(metadata.subject ?? ""),
      chapter: String(metadata.chapter ?? ""),
      topic: String(metadata.topic ?? ""),
    },
    createdAt: String(raw.createdAt ?? ""),
    updatedAt: String(raw.updatedAt ?? ""),
  };
}

async function readProblem(response: Response): Promise<ProblemBody> {
  try {
    const body = (await response.json()) as unknown;
    return typeof body === "object" && body !== null ? (body as ProblemBody) : {};
  } catch {
    // A proxy or crash can return HTML/empty bodies; the status still stands.
    return {};
  }
}

function fallbackMessage(status: number): string {
  if (status === 400) return "The server rejected the question. Please check the values and try again.";
  if (status === 404) return "That question no longer exists.";
  if (status === 409) return "The question could not be saved because it conflicts with existing data.";
  return `The question API returned an unexpected response (HTTP ${status}).`;
}

export class HttpQuestionRepository {
  private readonly baseUrl: string;

  constructor(baseUrl: string = resolveApiBaseUrl()) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async list(): Promise<Question[]> {
    const response = await this.send("", { method: "GET" });
    const body = await this.expectJson(response);
    if (!Array.isArray(body)) {
      throw new ApiError("The question API returned an unexpected list payload.", response.status);
    }
    return body.map(toQuestion);
  }

  async get(id: string): Promise<Question | null> {
    const response = await this.send(`/${encodeURIComponent(id)}`, { method: "GET" });
    if (response.status === 404) return null;
    return toQuestion(await this.expectJson(response));
  }

  async create(value: ValidatedQuestionDraft): Promise<Question> {
    const response = await this.send("", {
      method: "POST",
      body: JSON.stringify(toPayload(value)),
    });
    return toQuestion(await this.expectJson(response));
  }

  async update(id: string, value: ValidatedQuestionDraft): Promise<Question> {
    const response = await this.send(`/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(toPayload(value)),
    });
    return toQuestion(await this.expectJson(response));
  }

  async remove(id: string): Promise<void> {
    const response = await this.send(`/${encodeURIComponent(id)}`, { method: "DELETE" });
    // 204 is the only success; anything else throws with the server's reason.
    if (!response.ok) await this.fail(response);
  }

  /** Performs the request and rewrites transport failures as ApiError(0). */
  private async send(path: string, init: RequestInit): Promise<Response> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (init.body !== undefined) headers["Content-Type"] = "application/json";

    try {
      return await fetch(`${this.baseUrl}/api/questions${path}`, { ...init, headers });
    } catch {
      throw new ApiError(
        `Could not reach the question API at ${this.baseUrl}. Is the backend running?`,
        0,
      );
    }
  }

  /** Returns the parsed body, or throws the server's problem detail. */
  private async expectJson(response: Response): Promise<unknown> {
    if (!response.ok) await this.fail(response);
    try {
      return (await response.json()) as unknown;
    } catch {
      throw new ApiError("The question API returned a response that was not valid JSON.", response.status);
    }
  }

  /** Converts a non-2xx response into an ApiError, preferring the server's wording. */
  private async fail(response: Response): Promise<never> {
    const problem = await readProblem(response);
    const message =
      typeof problem.detail === "string" && problem.detail.trim() !== ""
        ? problem.detail
        : fallbackMessage(response.status);

    const fieldErrors =
      problem.fieldErrors && typeof problem.fieldErrors === "object" ? problem.fieldErrors : {};

    throw new ApiError(message, response.status, fieldErrors);
  }
}
