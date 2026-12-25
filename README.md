# opencode-cliproxyapi-provider

[![CI](https://github.com/l0w3l/opencode-cliproxyapi-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/l0w3l/opencode-cliproxyapi-provider/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/opencode-cliproxyapi-provider.svg)](https://www.npmjs.com/package/opencode-cliproxyapi-provider)
[![Downloads](https://img.shields.io/npm/dm/opencode-cliproxyapi-provider.svg)](https://www.npmjs.com/package/opencode-cliproxyapi-provider)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**English** | [Русский](README.ru.md)

OpenCode V2 plugin that connects [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) as a provider and loads available models dynamically from `/v1/models`.

## Requirements

- OpenCode V2 (tested on `2.6.6`)
- Running CLIProxyAPI server

## Installation

```bash
opencode plugin add opencode-cliproxyapi-provider@latest
```

Then run `/connect` in the TUI or Desktop (or `opencode auth login`), select **CLIProxyAPI**, set the server URL (prefilled with the local default `http://127.0.0.1:8317/v1`) and paste your API key. Models will appear in `/models`.

To configure the server URL or API key through config, edit `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-cliproxyapi-provider@latest",
      "options": {
        "baseURL": "http://127.0.0.1:8317",
        "apiKey": "{env:CLIPROXY_API_KEY}"
      }
    }
  ]
}
```

Environment variables `CLIPROXY_BASE_URL` and `CLIPROXY_API_KEY` are also supported. If OpenCode's background service is already running, run `opencode service restart` after changing them.

Existing `providers.cliproxyapi` settings (`settings.baseURL`, `settings.apiKey`) are used automatically. When no URL is configured through the plugin options, `CLIPROXY_BASE_URL`, or `providers.cliproxyapi.settings.baseURL`, `/connect` asks for the server URL and stores it with the connection. Configured URLs take precedence over the connection URL and hide the URL prompt. A static `providers.cliproxyapi.models` map overrides discovered models; keep only the entries you want to customize.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `baseURL` | `http://127.0.0.1:8317/v1` | CLIProxyAPI URL, with or without `/v1`. Hides the URL prompt in `/connect`. |
| `apiKey` | — | CLIProxyAPI API key. |
| `providerID` | `cliproxyapi` | Provider ID used in `providerID/modelID`. |
| `providerName` | `CLIProxyAPI` | Display name in `/models` and `/connect`. |
| `protocol` | `chat` | Base protocol: `chat` (`/v1/chat/completions`) or `responses` (`/v1/responses`). |
| `anthropicRouting` | `true` | Route models with Anthropic metadata through `/v1/messages`. |
| `modelMetadataURL` | disabled | Optional models.dev `api.json` URL for extra metadata. |
| `modelCost` | `false` | Propagate model pricing from models.dev so OpenCode can estimate token costs. |
| `managementApiKey` | — | Optional CLIProxyAPI Management API key for `cliproxyapi_limits`, the TUI sidebar limits block, and slash commands. Also `CLIPROXY_MANAGEMENT_API_KEY` / `CLIPROXY_MANAGEMENT_KEY`. |
| `managementBaseURL` | derived from `baseURL` | Optional CLIProxyAPI server root for the Management API. |
| `codexCatalog` | `true` | Use CLIProxyAPI's Codex catalog for limits and reasoning levels. |
| `codexClientVersion` | `0.171.0` | `client_version` for the Codex catalog; `false` disables it. |
| `discoveryTimeoutMs` | `10000` | Discovery request timeout. |
| `refreshIntervalMs` | `300000` | Model list refresh interval (5 minutes). |
| `retryIntervalMs` | `30000` | Retry interval after a failed refresh. |

Model overrides can be placed under `providers.cliproxyapi.models`:

```jsonc
{
  "providers": {
    "cliproxyapi": {
      "models": {
        "gpt-6.2-astra": {
          "name": "GPT-6.2 Astra",
          "limit": { "context": 272000, "output": 128000 }
        }
      }
    }
  }
}
```

## Model metadata

Discovered models are enriched with display names, context/output limits, input modalities, reasoning levels, and a default reasoning variant from CLIProxyAPI's Codex catalog (`/v1/models?client_version=...`). Model status comes from OpenCode's models.dev catalog or `modelMetadataURL`; pricing is propagated only when `modelCost: true` is enabled. Models are ordered by CLIProxyAPI priority when available.

Extended `/v1/models` fields are also recognized when provided by a fork or response interceptor: `display_name`, `family`, `type`, `context_length`/`max_context_length`, `max_completion_tokens`/`max_tokens`, `input_modalities`/`supportedInputModalities`, `supported_reasoning_levels`/`thinking`, `default_reasoning_level`, `multi_agent_reasoning_effort`, `reasoning`, `tool_call`, `temperature`, `created`/`created_at`, and `priority`.

## Tools

- `cliproxyapi_refresh` — refresh models from CLIProxyAPI.
- `cliproxyapi_status` — show provider status and last discovery error.
- `cliproxyapi_limits` — show OAuth account health, quota windows, and aggregated remaining limits from the Management API (requires `managementApiKey` or `CLIPROXY_MANAGEMENT_API_KEY`).

When the Management API key is configured, the TUI sidebar shows a **Limits** block with aggregated subscription quota windows next to the **Context** block. Codex quota windows are read from the passive response-header observations CLIProxyAPI already stores per credential (`quota.signals` / `model_quotas`), the same way the official Codex client uses `x-codex-primary-*` and `x-codex-secondary-*` response headers. The direct `chatgpt.com/backend-api/wham/usage` call is used only when no usable passive observation exists. The server plugin caches the snapshot for 30 minutes, and the sidebar computes reset countdowns locally without extra API requests. Automatic refreshes are triggered by session activity (throttled to once every 10 minutes) or when a quota reset time passes; opening the sidebar reuses a fresh cache, and manual slash commands force a refresh.

Slash commands in the TUI and Desktop (Desktop GUI part requests the `server-rpc` capability):

- `/cliproxyapi-limits` (TUI alias `/cpa-limits`) — compact overview of aggregated pool limits, percentages, and reset times.
- `/cliproxyapi-accounts` (TUI alias `/cpa-accounts`) — detailed per-account health, quota windows, reset times, and usage metrics.

## Troubleshooting

- **No models:** check CLIProxyAPI answers on `/v1/models` and verify the URL/key with `opencode models`.
- **HTTP 401/403:** re-check the key in `/connect` or `CLIPROXY_API_KEY`.
- **Plugin not loaded:** make sure the entry is under `plugins` (not `plugin`) and OpenCode is V2.

## License

MIT.
