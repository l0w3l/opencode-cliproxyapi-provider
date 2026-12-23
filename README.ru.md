# opencode-cliproxyapi-provider

[![CI](https://github.com/l0w3l/opencode-cliproxyapi-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/l0w3l/opencode-cliproxyapi-provider/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/opencode-cliproxyapi-provider.svg)](https://www.npmjs.com/package/opencode-cliproxyapi-provider)
[![Downloads](https://img.shields.io/npm/dm/opencode-cliproxyapi-provider.svg)](https://www.npmjs.com/package/opencode-cliproxyapi-provider)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[English](README.md) | **Русский**

Плагин для OpenCode V2, подключающий [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) как провайдера с динамической загрузкой моделей из `/v1/models`.

## Требования

- OpenCode V2 (проверено на `2.6.6`)
- Запущенный сервер CLIProxyAPI

## Установка

```bash
opencode plugin add opencode-cliproxyapi-provider@latest
```

Затем выполните `/connect` в TUI или Desktop (или `opencode auth login`), выберите **CLIProxyAPI**, укажите адрес сервера (по умолчанию подставлен локальный `http://localhost:8317/v1`) и вставьте API-ключ. Модели появятся в `/models`.

Чтобы задать адрес сервера или ключ через конфиг, отредактируйте `~/.config/opencode/opencode.jsonc`:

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

Также поддерживаются переменные окружения `CLIPROXY_BASE_URL` и `CLIPROXY_API_KEY`. Если фоновый сервис OpenCode уже запущен, после их изменения выполните `opencode service restart`.

Существующие настройки `providers.cliproxyapi` (`settings.baseURL`, `settings.apiKey`) подхватываются автоматически. Если URL не задан через опции плагина, `CLIPROXY_BASE_URL` или `providers.cliproxyapi.settings.baseURL`, `/connect` запросит адрес сервера и сохранит его в подключении. Настроенный URL имеет приоритет над адресом из подключения, а поле URL в `/connect` скрывается. Статический список `providers.cliproxyapi.models` перекрывает обнаруженные модели — оставляйте в нём только нужные переопределения.

## Опции

| Опция | По умолчанию | Описание |
| --- | --- | --- |
| `baseURL` | `http://localhost:8317/v1` | Адрес CLIProxyAPI с `/v1` или без. Скрывает запрос URL в `/connect`. |
| `apiKey` | — | API-ключ CLIProxyAPI. |
| `providerID` | `cliproxyapi` | ID провайдера в `providerID/modelID`. |
| `providerName` | `CLIProxyAPI` | Отображаемое имя в `/models` и `/connect`. |
| `protocol` | `chat` | Базовый протокол: `chat` (`/v1/chat/completions`) или `responses` (`/v1/responses`). |
| `anthropicRouting` | `true` | Anthropic-модели отправлять через `/v1/messages`. |
| `modelMetadataURL` | выключено | Необязательный URL `api.json` models.dev для дополнительных метаданных. |
| `modelCost` | `false` | Прокидывать цены моделей из models.dev, чтобы OpenCode считал стоимость токенов. |
| `codexCatalog` | `true` | Использовать Codex-каталог CLIProxyAPI для лимитов и reasoning-уровней. |
| `codexClientVersion` | `0.171.0` | `client_version` для Codex-каталога; `false` отключает его. |
| `discoveryTimeoutMs` | `10000` | Таймаут запросов обнаружения. |
| `refreshIntervalMs` | `300000` | Интервал обновления списка моделей (5 минут). |
| `retryIntervalMs` | `30000` | Интервал повторной попытки после ошибки. |

Переопределения моделей можно задать в `providers.cliproxyapi.models`:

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

## Метаданные моделей

Обнаруженные модели дополняются отображаемыми именами, лимитами контекста/ответа, input-модальностями, reasoning-уровнями и вариантом reasoning по умолчанию из Codex-каталога CLIProxyAPI (`/v1/models?client_version=...`). Статус модели берётся из встроенного каталога models.dev или `modelMetadataURL`; цены прокидываются только при `modelCost: true`. При наличии приоритета из CLIProxyAPI модели упорядочиваются по нему.

Расширенные поля `/v1/models` также поддерживаются, если их отдаёт форк или response-интерцептор: `display_name`, `family`, `type`, `context_length`/`max_context_length`, `max_completion_tokens`/`max_tokens`, `input_modalities`/`supportedInputModalities`, `supported_reasoning_levels`/`thinking`, `default_reasoning_level`, `multi_agent_reasoning_effort`, `reasoning`, `tool_call`, `temperature`, `created`/`created_at` и `priority`.

## Инструменты

- `cliproxyapi_refresh` — обновить список моделей из CLIProxyAPI.
- `cliproxyapi_status` — показать статус провайдера и последнюю ошибку обнаружения.

## Если что-то не работает

- **Нет моделей:** проверьте, что CLIProxyAPI отвечает на `/v1/models`, и проверьте URL/ключ через `opencode models`.
- **HTTP 401/403:** проверьте ключ в `/connect` или `CLIPROXY_API_KEY`.
- **Плагин не загрузился:** убедитесь, что запись находится в `plugins` (не `plugin`) и используется OpenCode V2.

## Лицензия

MIT.
