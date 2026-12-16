#!/usr/bin/env bash
# Confirm both the published package metadata and the source in npm's Sigstore attestation.
set -euo pipefail
version=${1:?package version required}
expected_commit=${2:-}
repo=https://github.com/decionis/n8n-nodes
registry=https://registry.npmjs.org
name=n8n-nodes-decionis
record=$(curl --fail --silent --show-error "$registry/$name/$version")
jq -e --arg version "$version" --arg repo "$repo" '
  .name == "n8n-nodes-decionis" and .version == $version and .license == "MIT"
  and (.repository.url | sub("^git\\+"; "") | rtrimstr(".git")) == $repo
  and (.dist.attestations.url | type) == "string"
' <<< "$record" >/dev/null
curl --fail --silent --show-error "$registry/-/npm/v1/attestations/$name@$version" |
  jq -e --arg repo "$repo" --arg expected "$expected_commit" '
    any(.attestations[] | select(.predicateType == "https://slsa.dev/provenance/v1")
      | .bundle.dsseEnvelope.payload | @base64d | fromjson | .predicate.buildDefinition;
      .externalParameters.workflow.repository == $repo
      and .externalParameters.workflow.path == ".github/workflows/publish.yml"
      and any(.resolvedDependencies[]; (.digest.gitCommit // "") | test("^[0-9a-f]{40}$") and ($expected == "" or . == $expected)))
  ' >/dev/null
