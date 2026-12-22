# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/).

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
