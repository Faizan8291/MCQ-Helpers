This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

The app stores questions in the Spring Boot API in `../backend`, which needs
MySQL. Start all three, in this order:

```bash
./scripts/dev-db.sh start          # project-local MySQL on port 3307
cd backend && ./mvnw spring-boot:run   # API on http://localhost:8080
cd frontend && npm run dev         # UI on http://localhost:3000
```

If the API is not running, the question list shows an error state with a retry
button rather than hanging.

Point the UI at a different API host by copying `.env.example` to `.env.local`
and editing `NEXT_PUBLIC_API_URL` (default `http://localhost:8080`). The value
is inlined at build time, and that origin must be listed in the backend's
`CORS_ALLOWED_ORIGINS`.

## How data flows

`src/features/questions/repository.ts` exports the `QuestionRepository`
interface and the single instance the app uses — an `HttpQuestionRepository`
(`httpRepository.ts`) that speaks to `/api/questions`. Components, hooks and
pages depend on the interface only, so the in-memory implementation
(`InMemoryQuestionRepository`, seeded from `mockData.ts`) can be swapped back in
for offline UI work without touching them.

Server rejections are raised as `ApiError`, which carries the HTTP status and
the API's `fieldErrors` map.

## Tests

```bash
npm test        # unit + component tests, no backend needed
```

The repository is tested twice: `httpRepository.test.ts` stubs `fetch`, while
`httpRepository.integration.test.ts` drives the real API and MySQL and is
therefore opt-in — start the database and backend first, then:

```bash
RUN_API_INTEGRATION=1 npm test
```

It deletes everything it creates, so it is safe to run against the dev
database.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
