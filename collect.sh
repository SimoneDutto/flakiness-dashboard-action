#!/usr/bin/env bash
# Copyright 2026 Canonical Ltd. All rights reserved.
# Collect workflow runs and their jobs into data.json, merging with any
# existing history. Only runs newer than the newest stored run are requested.
# Raw pages are cached per workflow, so a failure never costs the requests
# already made.
# Requires: gh (authenticated via GH_TOKEN), jq
set -euo pipefail

REPO="${1:?usage: collect.sh owner/repo [days] [data.json]}"
DAYS="${2:-14}"
OUT="${3:-data.json}"
CACHE="$(dirname "$OUT")/.collect-cache"
mkdir -p "$CACHE"

OWNER="${REPO%%/*}"
NAME="${REPO#*/}"

# Only request runs newer than what is already stored.
since="$(date -u -d "-$DAYS days" +%Y-%m-%dT%H:%M:%SZ)"
if [[ -f "$OUT" ]]; then
  newest="$(jq -r '.runs[-1].created_at // empty' "$OUT")"
  [[ -n "$newest" ]] && since="$newest"
fi

# Workflow node IDs, one per workflow in the repository.
# The GraphQL schema has no workflows field on Repository, so the IDs come
# from the REST endpoint, which returns them in a single request.
workflow_ids() {
  gh api "repos/$OWNER/$NAME/actions/workflows?per_page=100" --paginate \
    | jq -r '.workflows[] | "\(.node_id)\t\(.name)"'
}

# Runs of one workflow, newest first, with the jobs of each run.
# Each page is a single request returning up to 100 runs and their jobs.
# Pages are cached, so a re-run only requests what is missing.
workflow_runs() {
  local id="$1" name="$2" after="" page=0
  while :; do
    local file="$CACHE/$id.$page.json"
    if [[ ! -s "$file" ]]; then
      gh api graphql -f query='
        query($id:ID!, $after:String) {
          node(id: $id) {
            ... on Workflow {
              runs(first: 100, after: $after, orderBy: {field: CREATED_AT, direction: DESC}) {
                pageInfo { hasNextPage endCursor }
                nodes {
                  databaseId
                  createdAt
                  event
                  url
                  runAttempt
                  checkSuite {
                    conclusion
                    checkRuns(first: 100) { nodes { name conclusion detailsUrl } }
                  }
                }
              }
            }
          }
        }' -f id="$id" -f after="$after" > "$file.tmp"
      mv "$file.tmp" "$file"
    fi
    echo "$page" >&2
    jq -c --arg name "$name" --arg since "$since" '
      .data.node.runs.nodes[]
      | select(.createdAt > $since)
      | {
          id: .databaseId,
          workflow: $name,
          event,
          conclusion: (.checkSuite.conclusion // "" | ascii_downcase),
          created_at: .createdAt,
          attempt: .runAttempt,
          url,
          jobs: [.checkSuite.checkRuns.nodes[] | {
            name,
            conclusion: (.conclusion // "" | ascii_downcase),
            url: .detailsUrl
          }]
        }' "$file"
    if [[ "$(jq -r '.data.node.runs.pageInfo.hasNextPage' "$file")" != "true" ]]; then
      break
    fi
    # Stop paging once a page is entirely older than the requested window.
    if [[ -z "$(jq -c --arg since "$since" '.data.node.runs.nodes[] | select(.createdAt > $since)' "$file")" ]]; then
      break
    fi
    after="$(jq -r '.data.node.runs.pageInfo.endCursor' "$file")"
    page=$((page + 1))
  done
}

{
  while IFS=$'\t' read -r id name; do
    workflow_runs "$id" "$name"
  done < <(workflow_ids)
} > new_runs.ndjson

# Merge with the existing history, drop duplicates, sort by time.
if [[ -s "$OUT" ]]; then
  jq -n --arg repo "$REPO" --slurpfile old "$OUT" --slurpfile new new_runs.ndjson '
    ($old[0].runs + $new) | unique_by(.id) | sort_by(.created_at)
    | {repo: $repo, generated_at: (now | todate), runs: .}
  ' > "$OUT.new"
else
  jq -n --arg repo "$REPO" --slurpfile new new_runs.ndjson '
    $new | unique_by(.id) | sort_by(.created_at)
    | {repo: $repo, generated_at: (now | todate), runs: .}
  ' > "$OUT.new"
fi
mv "$OUT.new" "$OUT"
rm -f new_runs.ndjson
