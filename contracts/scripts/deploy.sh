#!/usr/bin/env bash
# Deploy Soroban contract to testnet and output contract ID
# Requires: stellar CLI v22.0.1+

set -euo pipefail

usage() {
  echo "Usage: $0 <path-to-contract.wasm>" >&2
}

if [ $# -lt 1 ] || [ -z "${1:-}" ]; then
  usage
  exit 1
fi

WASM_FILE="$1"
NETWORK="${NETWORK:-testnet}"
DEPLOYER_SECRET="${DEPLOYER_SECRET:-}" # Set this in your environment or pass as env var
OUTPUT_FILE="${OUTPUT_FILE:-contract-deployment.json}"

if [ ! -f "$WASM_FILE" ]; then
  echo "WASM file not found: $WASM_FILE" >&2
  exit 1
fi

if [ -z "$DEPLOYER_SECRET" ]; then
  echo "DEPLOYER_SECRET environment variable not set." >&2
  exit 1
fi

# Register an ephemeral CLI identity via stdin/env so the secret never appears in argv or ps.
DEPLOYER_IDENTITY="ancore-deployer-$$"
cleanup() {
  stellar keys rm "$DEPLOYER_IDENTITY" >/dev/null 2>&1 || true
}
trap cleanup EXIT

printf '%s\n' "$DEPLOYER_SECRET" | STELLAR_SECRET_KEY="$DEPLOYER_SECRET" \
  stellar keys add "$DEPLOYER_IDENTITY" --secret-key --overwrite >/dev/null

# Fund deployer account if needed (Stellar testnet); fail on real funding errors.
if ! FUND_OUTPUT="$(stellar keys fund "$DEPLOYER_IDENTITY" --network "$NETWORK" 2>&1)"; then
  if ! printf '%s' "$FUND_OUTPUT" | grep -qiE "already[[:space:]_-]*exist|already[[:space:]]+funded"; then
    echo "Failed to fund deployer account on $NETWORK: $FUND_OUTPUT" >&2
    exit 1
  fi
fi

# Deploy contract
DEPLOY_OUTPUT="$(stellar contract deploy --network "$NETWORK" --source "$DEPLOYER_IDENTITY" --wasm "$WASM_FILE")"
CONTRACT_ID="$(printf '%s\n' "$DEPLOY_OUTPUT" | grep 'Contract ID:' | awk '{print $NF}')"

if [ -z "$CONTRACT_ID" ]; then
  echo "Contract deployment failed." >&2
  exit 1
fi

# Output contract ID to JSON file
cat <<EOF > "$OUTPUT_FILE"
{
  "network": "$NETWORK",
  "contract_id": "$CONTRACT_ID"
}
EOF

echo "Contract deployed to $NETWORK with ID: $CONTRACT_ID"
echo "Deployment info written to $OUTPUT_FILE"
