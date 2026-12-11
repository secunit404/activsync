.PHONY: install dev dev-api dev-web dev-fresh dev-real dev-api-real dev-real-fresh dev-real-check dev-real-db-check dev-real-port-check test test-rust test-web lint-rust docker

CARGO ?= $(shell command -v cargo 2>/dev/null || echo $(HOME)/.cargo/bin/cargo)
SERVER = $(CARGO) run --manifest-path rust/Cargo.toml

# Install the frontend dependencies and fetch the server's crates.
install:
	npm install
	$(CARGO) fetch --manifest-path rust/Cargo.toml

# Run the React app on :8382 and the mock-only API on :8383.
# Never touches the real database or contacts Garmin/Strava.
dev:
	npx concurrently --kill-others --names api,web --prefix-colors blue,green "$(MAKE) dev-api" "npm run dev:web"

dev-api:
	ACTIVSYNC_DEV_MOCK_DATA=1 ACTIVSYNC_DEV_SEED_OWNER=$${ACTIVSYNC_DEV_SEED_OWNER:-1} ACTIVSYNC_DB_PATH=data/activsync-dev.db $(SERVER)

dev-web:
	npm run dev:web

# Wipe the dev database first, then run the dev server. Starts at a clean
# first-run setup wizard, claim step included (the setup code is printed in
# this terminal), so the whole onboarding flow can be tested.
dev-fresh:
	rm -f data/activsync-dev.db data/activsync-dev.db-shm data/activsync-dev.db-wal
	ACTIVSYNC_DEV_SEED_OWNER=0 $(MAKE) dev

# Run the development branch against real account state. Garmin and Strava
# polling stay disabled; the Hevy leg runs with matched workouts held for an
# explicit per-workout strategy choice by default. The normal app must be
# stopped so two instances cannot act on the same database/accounts.
REAL_DB_PATH ?= data/activsync.db
GARMIN_TOKEN_DIR ?= data/.garminconnect

dev-real: dev-real-check
	npx concurrently --kill-others --names api-real,web --prefix-colors yellow,green "$(MAKE) dev-api-real" "npm run dev:web"

dev-api-real: dev-real-port-check
	ACTIVSYNC_DEV_MOCK_DATA=0 ACTIVSYNC_MANUAL_ONLY=1 ACTIVSYNC_DB_PATH="$(REAL_DB_PATH)" ACTIVSYNC_GARMIN_TOKEN_DIR="$(GARMIN_TOKEN_DIR)" $(SERVER)

# Real accounts from a clean slate: a database and Garmin session of its own,
# wiped first, so the setup wizard connects your accounts anew. The database
# behind `dev-real` is never touched.
FRESH_DB_PATH ?= data/activsync-real-fresh.db
FRESH_TOKEN_DIR ?= data/.garminconnect-fresh

dev-real-fresh: dev-real-port-check
	@test "$(FRESH_DB_PATH)" != "$(REAL_DB_PATH)" || (echo "Refusing to wipe $(FRESH_DB_PATH): it is the dev-real database"; exit 1)
	@test "$(FRESH_TOKEN_DIR)" != "$(GARMIN_TOKEN_DIR)" || (echo "Refusing to wipe $(FRESH_TOKEN_DIR): it is the dev-real Garmin session"; exit 1)
	rm -rf "$(FRESH_DB_PATH)" "$(FRESH_DB_PATH)-shm" "$(FRESH_DB_PATH)-wal" "$(FRESH_TOKEN_DIR)"
	npx concurrently --kill-others --names api-real,web --prefix-colors yellow,green \
		"$(MAKE) dev-api-real REAL_DB_PATH=$(FRESH_DB_PATH) GARMIN_TOKEN_DIR=$(FRESH_TOKEN_DIR)" "npm run dev:web"

dev-real-check: dev-real-db-check dev-real-port-check

dev-real-db-check:
	@test -f "$(REAL_DB_PATH)" || (echo "Refusing to start: real database not found at $(REAL_DB_PATH)"; exit 1)

dev-real-port-check:
	@if curl -fsS --max-time 1 http://127.0.0.1:8381/health >/dev/null 2>&1; then \
		echo "Refusing to start: ActivSync is already running on :8381. Stop it first to avoid two instances using your real accounts."; \
		exit 1; \
	fi

# Run the test suite.
test: test-rust test-web

test-rust:
	$(CARGO) test --manifest-path rust/Cargo.toml

lint-rust:
	$(CARGO) fmt --manifest-path rust/Cargo.toml --check
	$(CARGO) clippy --manifest-path rust/Cargo.toml --all-targets -- -D warnings

test-web:
	npm run typecheck
	npm run lint
	npm test

docker:
	docker build -t activsync .
