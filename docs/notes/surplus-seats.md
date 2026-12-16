# The Surplus provider and the model seats

This is about the tooling around the project, not the app. The seat assignments and the
current prices live in `AGENTS.md` → "Seat models"; this note records the mechanics that
cost time to work out.

## The catalogue is an API, not a local list

```bash
curl -H "Authorization: Bearer $SURPLUS_API_KEY" \
  https://api.surplusintelligence.ai/min20/v1/models
```

- The project moved from `/min80` to `/min20` on 2026-12-16 when the 80% floor stopped
  routing the chosen seats. There is no bare `/v1/models` route; `/min20` is the floor
  currently in use.
- The `models` tool reports only what this machine already declares or advertises — a
  handful of entries against hundreds in the catalogue. Never answer "what is available"
  from it.
- Prices are per token; multiply by `1e6` for the per-million figures humans quote.
- There is no billing endpoint. A UI's token estimate is priced at list rates and is an
  upper bound, not an invoice.

## Listed is not routable

`/min20` enforces a **minimum 20% estimated discount** against the marketplace (the old
`/min80` required 80%). A model can still appear in the catalogue and fail before a token
is spent:

> No marketplace sellers currently meet the minimum 20% estimated discount

That stops a commit as effectively as a 404, and the error looks like a transport problem.
Read the message, not the status code. When a seat's model is unroutable, repoint it to the
fallback `AGENTS.md` names, say why in the commit, and restore it when the market recovers.
Probing a candidate is one `subagent` call with a one-token brief.

**Measured 2026-11-18, and it moves within a task.** `deepseek-v4.1-flash-1017` routed the
quality gate at 07:0x and then failed two fresh `subagent` calls at 07:2x with "Best
otherwise-eligible estimated discount is 65%" while the floor was still 80%, while the
session already running on that model kept answering normally. Routability is therefore
**per new request, not per session**: a seat can die between two calls of the same work
item, and a green result from an earlier call is not evidence the next one will route.
Treat the failure as a routing decision, not a bug to retry — repoint to the fallback,
name it in the artifact, and put it back when the offer clears the route floor.

## Reasoning effort is per-model

A model id with an unsupported variant fails at call time, not at config time, so a config that
validates can still be unusable. The seats are set in `opencode.json` →
`agents.<name>.model`, with the variant after `#`.

| Model | Accepts | Rejects |
| --- | --- | --- |
| `deepseek-v4.1-flash-1214` | `none`, `low`, `high`, `max` | `medium` (catalogue lists none/low/high/max) |
| `deepseek-v4.1-flash-1017` | `none`, `low`, `high`, `xhigh`, `max` | `medium` |
| `glm-5.3` | `low`, `high`, `max` | `medium` |
| `qwen3.8-flash` | `medium` (measured when it was the gate) | — |
| `gemini-4-neon` / `gemini-4-hydrogen` | `low`, `medium`, `high`, `xhigh` | — |

**The `models` tool's `variants` array is not authoritative.** On 2026-11-18 it advertised
`["low","medium","high"]` for *every* Surplus model, including the two above that reject
`medium`. The catalogue endpoint's `supported_parameters` names `reasoning_effort` but does not
enumerate the accepted values either, so neither source can tell you a variant is valid. Take the
values from the model family's own error message or documentation, and keep this table current.

The failure looks like this, and it arrives as a provider error rather than a config error:

> reasoning_effort 'medium' is not supported for this model; supported values:
> ['none', 'low', 'high', 'xhigh', 'max']

The `plan-architect` seat sat on `#medium` from when the file was written until 2026-11-18
(Surplus request id `01M7R3QRBE59ZD8085EZZN5JPD`); the first plan run on it would have failed
before a token was spent. When repointing a seat, check the variant against this table, not
against the `models` tool.

## Modality is per-model, and it decides the gate seat

The catalogue carries `architecture.input_modalities`. Read it before seating a model on a
task that needs to look at something:

| Model | Input |
| --- | --- |
| `deepseek-v4.1-flash-1214` | text, image |
| `deepseek-v4.1-flash-1017` | text, image |
| `glm-5.3` | text |
| `claude-sonnet-5` | text |
| `qwen3.8-flash` | text, image, video |
| `claude-haiku-4.5` | text, image |
| `gemini-4-argon` | text, image, audio, video, file |
| `gemini-4-neon` | text, image, audio, video, file |
| `gemini-4-hydrogen` | text, image, audio, video, file |

`quality-gatekeeper` is seated on `deepseek-v4.1-flash-1214#high` (moved from 1017 on
2026-12-16), whose input is `text,image`, so a `perception` gate opens the
`docs/evidence/*.png` files itself. That was not always true: while the seat was on
`glm-5.3` (text only) opening a PNG failed with
`InternalError.Algo.InvalidParameter: The current model only supports text modality`, and
the visual gate was run once on `gemini-4-argon` with the user's approval instead. On
2026-11-18 the user moved the gate to DeepSeek 4.1 Flash, so that exception is no longer
needed.

If a seat cannot take images, never score a visual artifact from a description of the
screenshots without labelling the score text-only in the scorecard. The `models` tool does
not report modalities; read the catalogue endpoint at the top of this note.

## Subagents and providers

The `opencode.json` provider lists the models this machine may route to; the native
`subagent` tool can pick any declared model by `provider/model#variant` when the user has
approved the model (as they did for `deepseek-v4.1-flash-1214` and the Gemini 4
Neon/Hydrogen models on 2026-12-16). T3's `delegate_task` does not reach these models;
it routes only through its own configured providers. Comparing two models therefore still
means running the same brief separately per model.

## The key

`SURPLUS_API_KEY` lives in the process environment (length 36, `inf…` prefix), not in
`.env`. It is not committed and must not appear in a note, a commit message or a brief.