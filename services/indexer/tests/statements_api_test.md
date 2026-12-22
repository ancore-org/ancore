# Statements rows integration test

The `statements_api_test` integration test requires a dedicated, migrated PostgreSQL test database. Set `TEST_DATABASE_URL` to that database before running it. The test is ignored by default.

From `services/indexer`:

```sh
cargo test --test statements_api_test -- --ignored
cargo fmt --check
cargo clippy -- -D warnings
cargo test
```

Use a disposable test database: the integration test deletes and inserts activity records for its fixture account. The default `cargo test` does not run ignored tests.

Related issue: #1681.
