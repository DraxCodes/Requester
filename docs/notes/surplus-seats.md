# The Surplus provider and the model seats

This is about the tooling around the project, not the app. The seat assignments and the
current prices live in `AGENTS.md` → "Seat models"; this note records the mechanics that
cost time to work out.

## The catalogue is an API, not a local list

```bash
curl -H "Authorization: Bearer $SURPLUS_API_KEY" \
  https://api.surplusintelligence.ai/min80/v1/models
```

- The `models` tool reports only what this machine already declares or advertises — seven
  entries against 508 in the catalogue. Never answer "what is available" from it.
- Prices are per token; multiply by `1e6` for the per-million figures humans quote.
- There is no billing endpoint. A UI's token estimate is priced at list rates and is an
  upper bound, not an invoice.

## Listed is not routable

`/min80` enforces a **minimum 80% estimated discount** against the marketplace. A model can
appear in the catalogue and still fail before a token is spent:

> No marketplace sellers currently meet the minimum 80% estimated discount

That stops a commit as effectively as a 404, and the error looks like a transport problem.
Read the message, not the status code. When a seat's model is unroutable, repoint it to the
fallback `AGENTS.md` names, say why in the commit, and restore it when the market recovers.
Probing a candidate is one `subagent` call with a one-token brief.

## Reasoning effort is per-model

`glm-5.3` accepts `low`, `high` or `max` and **rejects `medium`**. `qwen3.8-flash` accepts
`medium`. A model id with an unsupported variant fails at call time, not at config time, so
a config that validates can still be unusable.

## Subagents and providers

`delegate_task` cannot reach these models; only the `opencode.json` → `subagent` routing
does. Comparing two models therefore means repointing the agent and running the same brief
sequentially, not calling both in parallel.

## The key

`SURPLUS_API_KEY` lives in the process environment (length 36, `inf…` prefix), not in
`.env`. It is not committed and must not appear in a note, a commit message or a brief.