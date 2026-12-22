#!/usr/bin/env bash
# Setup local Stellar sandbox and fund deployer account
# Requires: stellar CLI v22.0.1+

set -euo pipefail

NETWORK="${NETWORK:-local}"
DEPLOYER_SECRET="${DEPLOYER_SECRET:-}" # Set this in your environment or pass as env var

if [ -z "$DEPLOYER_SECRET" ]; then
  echo "DEPLOYER_SECRET environment variable not set." >&2
  exit 1
fi

# Start Stellar sandbox (if not running)
if ! pgrep -f "stellar serve" > /dev/null; then
  echo "Starting Stellar sandbox..."
  stellar serve --network "$NETWORK" &
  sleep 2
fi

# Register an ephemeral CLI identity via stdin/env so the secret never appears in argv or ps.
DEPLOYER_IDENTITY="ancore-local-deployer-$$"
cleanup() {
  stellar keys rm "$DEPLOYER_IDENTITY" >/dev/null 2>&1 || true
}
trap cleanup EXIT

printf '%s\n' "$DEPLOYER_SECRET" | STELLAR_SECRET_KEY="$DEPLOYER_SECRET" \
  stellar keys add "$DEPLOYER_IDENTITY" --secret-key --overwrite >/dev/null

# Fund deployer account; fail if funding fails.
if ! FUND_OUTPUT="$(stellar keys fund "$DEPLOYER_IDENTITY" --network "$NETWORK" 2>&1)"; then
  if ! printf '%s' "$FUND_OUTPUT" | grep -qiE "already[[:space:]_-]*exist|already[[:space:]]+funded"; then
    echo "Failed to fund deployer account on $NETWORK: $FUND_OUTPUT" >&2
    exit 1
  fi
fi

echo "Local Stellar sandbox setup complete."
