# mcq-api — question bank backend

Spring Boot API + MySQL persistence for the MCQ Builder. Milestone 2 delivered
the CRUD service; Milestone 3 connected the Next.js frontend to it, so
`frontend/src/features/questions/httpRepository.ts` is now the app's store.

## What it does

`/api/questions` exposes exactly the five operations the frontend's
`QuestionRepository` interface already declares:

| Method | Path                | Success | Notes                                            |
| ------ | ------------------- | ------- | ------------------------------------------------ |
| GET    | `/api/questions`    | 200     | Newest first (`updated_at` descending).          |
| GET    | `/api/questions/{id}` | 200   | 404 when the id is unknown.                      |
| POST   | `/api/questions`    | 201     | `Location` header points at the new question.    |
| PUT    | `/api/questions/{id}` | 200   | Options replaced wholesale; the id is stable.     |
| DELETE | `/api/questions/{id}` | 204   | 404 when the id is unknown.                      |

Validation errors return **400** as RFC 9457 `application/problem+json` with a
`fieldErrors` map keyed the same way the frontend's error map is
(`questionText`, `options`, `explanation`, `difficulty`, `exam`, …), so the UI
can highlight fields without a translation layer.

The server enforces the same rules as `frontend/src/features/questions/validation.ts`
— required text, exactly four options, unique option text, correct answer must
be one of the options, length limits, and four-source metadata. The messages
match the frontend's wording on purpose.

## Running it

The database is a **project-local MySQL 8 instance on port 3307** with its data
directory inside the repo at `.mysql/` (git-ignored). It never touches a MySQL
you already run on 3306.

```bash
./scripts/dev-db.sh start      # start MySQL on 3307 (stop/status also work)
cd backend && ./mvnw spring-boot:run
```
//For Stopping the connected connections
 ./scripts/dev-db.sh stop 

The API then listens on <http://localhost:8080>; `GET /actuator/health`
reports `{"status":"UP"}`.

First-time database bootstrap (only needed on a fresh machine): start the
instance, then as root create the schemas and the least-privilege app user —

```sql
CREATE DATABASE mcq      CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE mcq_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'mcq'@'%' IDENTIFIED BY 'mcq_dev_pass';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES
  ON mcq.* TO 'mcq'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES
  ON mcq_test.* TO 'mcq'@'%';
```

The local instance's `root` account is passwordless (created with
`--initialize-insecure`) and it only accepts connections from 127.0.0.1, so it
is reachable from this machine alone. Never reuse that setup for anything
shared.

Flyway creates the tables on first start; Hibernate runs with
`ddl-auto: validate`, so a migration that drifts from the entities fails the
build instead of silently reshaping the schema.

## Configuration

All settings have dev defaults in `src/main/resources/application.yml` and can
be overridden by environment variables:

| Variable              | Default                       |
| --------------------- | ----------------------------- |
| `DB_URL`              | `jdbc:mysql://127.0.0.1:3307/mcq` |
| `DB_USER`             | `mcq`                         |
| `DB_PASSWORD`         | `mcq_dev_pass`                |
| `TEST_DB_URL`         | `jdbc:mysql://127.0.0.1:3307/mcq_test` |
| `CORS_ALLOWED_ORIGINS`| `http://localhost:3000`       |

CORS is locked to the frontend origin; any other origin is rejected with 403.

## Tests

```bash
./scripts/dev-db.sh start
cd backend && ./mvnw test
```

- `QuestionRulesTest` — the validation rules, no Spring context.
- `QuestionApiTest` — full HTTP round trips against the real `mcq_test`
  database (create, read, update, delete, ordering, every rejection path).
- `BackendApplicationTests` — context + migration smoke test.

There is no in-memory/h2 substitute on purpose: the tests exercise MySQL
semantics (unique constraints, `utf8mb4`, timestamps) that an embedded database
would hide.
