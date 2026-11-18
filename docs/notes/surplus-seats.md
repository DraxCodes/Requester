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

**Measured 2026-11-18, and it moves within a task.** `deepseek-v4.1-flash-1017` routed the
quality gate at 07:0x and then failed two fresh `subagent` calls at 07:2x with "Best
otherwise-eligible estimated discount is 65%", while the session already running on that
model kept answering normally. Routability is therefore **per new request, not per
session**: a seat can die between two calls of the same work item, and a green result from
an earlier call is not evidence the next one will route. Treat the failure as a routing
decision, not a bug to retry — repoint to the fallback, name it in the artifact, and put it
back when the offer clears 80%.

## Reasoning effort is per-model

`glm-5.3` accepts `low`, `high` or `max` and **rejects `medium`**. `qwen3.8-flash` accepts
`medium`. A model id with an unsupported variant fails at call time, not at config time, so
a config that validates can still be unusable.

## Modality is per-model, and it decides the gate seat

The catalogue carries `architecture.input_modalities`. Read it before seating a model on a
task that needs to look at something:

| Model | Input |
| --- | --- |
| `deepseek-v4.1-flash-1017` | text, image |
| `glm-5.3` | text |
| `claude-sonnet-5` | text |
| `qwen3.8-flash` | text, image, video |
| `claude-haiku-4.5` | text, image |
| `gemini-4-argon` | text, image, audio, video, file |

`quality-gatekeeper` is seated on `deepseek-v4.1-flash-1017#high`, whose input is
`text,image`, so a `perception` gate opens the `docs/evidence/*.png` files itself. That was
not always true: while the seat was on `glm-5.3` (text only) opening a PNG failed with
`InternalError.Algo.InvalidParameter: The current model only supports text modality`, and
the visual gate was run once on `gemini-4-argon` with the user's approval instead. On
2026-11-18 the user moved the gate to DeepSeek 4.1 Flash, so that exception is no longer
needed.

If a seat cannot take images, never score a visual artifact from a description of the
screenshots without labelling the score text-only in the scorecard. The `models` tool does
not report modalities; read the catalogue endpoint at the top of this note.

## Subagents and providers

`delegate_task` cannot reach these models; only the `opencode.json` → `subagent` routing
does. Comparing two models therefore means repointing the agent and running the same brief
sequentially, not calling both in parallel.

## The key

`SURPLUS_API_KEY` lives in the process environment (length 36, `inf…` prefix), not in
`.env`. It is not committed and must not appear in a note, a commit message or a brief.