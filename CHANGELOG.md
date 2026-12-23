# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/).

## [1.2.1] - 2026-12-23

### Changed

- Model pricing propagation from models.dev is now opt-in via the `modelCost` option and disabled by default.

## [1.2.0] - 2026-12-23

### Added

- Extended `/v1/models` metadata parsing for forks and response interceptors: display names, families, types, limits, input modalities, reasoning/thinking levels, tool and temperature flags, release timestamps, and priority.
- Default reasoning variant (`experimental.defaultVariant`) from `default_reasoning_level` when it matches an available variant.
- Full input modality preservation, including `pdf`, `audio`, and `video`.
- Cost and model status propagation from models.dev metadata, including context-based pricing tiers and cache pricing.
- Model ordering by Codex catalog and `/v1/models` priority.

## [1.1.0] - 2026-12-22

### Added

- CLIProxyAPI server URL field in the `/connect` flow (TUI, Desktop, and CLI). The URL is stored with the connection and defaults to `http://localhost:8317/v1`.
- The URL prompt is hidden when a URL is configured through the plugin option `baseURL`, `CLIPROXY_BASE_URL`, or `providers.<id>.settings.baseURL`.

### Fixed

- Removing a connection restores the configured or default CLIProxyAPI URL instead of keeping the previous connection's URL.

## [1.0.0] - 2026-12-22

### Added

- OpenCode V2 provider plugin for CLIProxyAPI with dynamic model discovery from `/v1/models`.
- Background catalog refresh with retry and retention of the last successful model list during outages.
- `/connect` integration with API-key and `CLIPROXY_API_KEY` environment methods.
- Metadata enrichment from OpenCode's built-in models.dev catalog and optional CLIProxyAPI Codex catalog.
- Anthropic-compatible routing for models with Anthropic metadata, plus Responses API support via `protocol: "responses"`.
- Image, video, audio, and embedding model type detection and appropriate provider packages.
- Per-model overrides in `providers.<id>.models`.
- `cliproxyapi_refresh` and `cliproxyapi_status` tools.
- Unit tests for catalog parsing, metadata lookup, model assembly, and option parsing.
