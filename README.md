# CI flakiness dashboard

A reusable GitHub Actions workflow that charts the daily failure rate of a
repository's workflows and jobs, and publishes it to the repository's GitHub
Pages. Each repository runs it in its own repository and gets its own
dashboard.

## Usage

Add this to `.github/workflows/ci-dashboard.yml` in the repository you want to
track:

```yaml
name: CI dashboard

on:
  schedule:
    - cron: "0 6 * * *" # daily at 06:00 UTC
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

jobs:
  dashboard:
    uses: SimoneDutto/flakiness-dashboard-action/.github/workflows/dashboard.yml@master
```

Then enable GitHub Pages in the repository settings, with **Source: GitHub
Actions**. The dashboard is published at
`https://<owner>.github.io/<repo>/`.

No secrets are needed: the workflow uses the repository's own
`GITHUB_TOKEN` to read its Actions data.

## Inputs

| Input  | Default | Description                                 |
| ------ | ------- | ------------------------------------------- |
| `days` | `14`    | Days of history to collect on the first run |

## How it works

- `collect.sh` lists the repository's workflows and requests each one's runs
  with their jobs, one request per page of 100 runs. It only asks for runs
  newer than the ones already stored, so a daily update costs a handful of
  requests.
- The history is kept in the Actions cache between runs, so nothing is
  committed to the repository and no `gh-pages` branch is needed. GitHub
  evicts a cache entry after 7 days without access, so a workflow that runs
  daily keeps its history; one that runs less often starts over.
- `index.html`, `style.css` and `app.js` render it: a bar chart of the daily
  failure rate, with a list of workflows and their jobs to switch between.

## Failure definition

A run or job counts as failed when its conclusion is `failure`, `timed_out`
or `startup_failure`. Jobs with a conclusion of `skipped`, `cancelled`,
`action_required`, `stale` or `neutral` are left out of the rate, so they do
not dilute it.

## Local preview

```bash
GH_TOKEN=$(gh auth token) bash collect.sh owner/repo 14 data.json
python3 -m http.server 8000
# open http://localhost:8000
```
