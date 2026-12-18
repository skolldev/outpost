#!/usr/bin/env bash
# Checks src/examples/kubernetes.yaml without a cluster: every object against the
# Kubernetes schema, and Outpost's environment variable names against the ones
# src/examples/compose.yml sets. Nothing here applies it, so apply it to a
# cluster by hand when it changes. Needs Docker, and the network for the schemas.
#   scripts/check-kubernetes.sh
set -euo pipefail

cd "$(dirname "$0")/../src/examples"

kubeconform=ghcr.io/yannh/kubeconform:v0.8.0
yq=mikefarah/yq:4.55.1

fail() {
  echo "::error::$1"
  exit 1
}

docker run --rm -q -i "$kubeconform" -strict -summary - < kubernetes.yaml \
  || fail "kubernetes.yaml does not match the Kubernetes schema."

env_names() {
  docker run --rm -q -i "$yq" "$1" | sort
}

compose=$(env_names '.services.outpost.environment | keys | .[]' < compose.yml)
kubernetes=$(env_names 'select(.kind == "Deployment") | .spec.template.spec.containers[] | select(.name == "outpost") | .env[].name' < kubernetes.yaml)

[ -n "$compose" ] || fail "compose.yml sets no environment variables for Outpost, or not as a map."
if [ "$compose" != "$kubernetes" ]; then
  diff <(echo "$compose") <(echo "$kubernetes") | sed 's/^</  only in compose.yml:/; s/^>/  only in kubernetes.yaml:/' | grep '^ ' || true
  fail "kubernetes.yaml and compose.yml set different environment variables for Outpost."
fi
echo "kubernetes.yaml sets the same $(wc -l <<< "$compose" | tr -d ' ') environment variables as compose.yml."
