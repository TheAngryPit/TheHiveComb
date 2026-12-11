---
name: write-integration-tests
description: "Write integration tests that run real collaborators together (a real database, HTTP stack, queue or file system) with their own setup and cleanup. Use when the risk is in how parts connect, such as SQL, migrations, serialization or contracts between services, which tests with mocks cannot catch. Not for testing one function in isolation."
license: MIT
---

# Write integration tests

## Steps

1. Pick the boundary to test and start the real dependencies, for example in containers or a test database.
2. Make each test own its data, with transactions or unique ids, and clean up afterwards.
3. Drive the system through its public entry point: the HTTP route, the job, the consumer.
4. Assert on what can be observed: responses, rows written, messages published.
5. Keep them fast enough to run in CI, in their own job if needed.

## Watch for

- Mocking the database in an integration test turns it back into a unit test.
- Tests that share state fail in a different order every run.
