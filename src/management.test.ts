import { describe, expect, test } from "vitest"
import {
  deriveManagementBaseURL,
  fetchManagementSnapshot,
  formatManagementDetails,
  formatManagementError,
  formatManagementOverview,
  formatManagementSidebarLines,
  formatManagementSnapshot,
  managementSnapshotHasDueReset,
  ManagementRequestError,
  maskEmail,
} from "./management.js"

type MockCall = {
  readonly url: string
  readonly method: string
  readonly authorization: string | null
  readonly contentType: string | null
  readonly body?: string
}

function mockFetcher(
  handler: (call: MockCall) => Response | Promise<Response>,
): { fetcher: typeof fetch; calls: MockCall[] } {
  const calls: MockCall[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    const headers = new Headers(init?.headers)
    const call: MockCall = {
      url,
      method: init?.method ?? "GET",
      authorization: headers.get("authorization"),
      contentType: headers.get("content-type"),
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
    }
    calls.push(call)
    return await handler(call)
  }
  return { fetcher, calls }
}

const NOW = Date.parse("2026-12-25T00:00:00Z")
const hours = (count: number) => NOW + count * 60 * 60 * 1000
const days = (count: number) => hours(count * 24)

describe("deriveManagementBaseURL", () => {
  test.each([
    ["http://localhost:8317/v1", undefined, "http://localhost:8317"],
    ["http://localhost:8317/v1", "http://proxy.test:9000/v8/management/", "http://proxy.test:9000"],
    ["https://example.com/proxy/v1", undefined, "https://example.com/proxy"],
    ["https://example.com/proxy/v0/management", undefined, "https://example.com/proxy"],
  ])("%s (%s) becomes %s", (baseURL, override, expected) => {
    expect(deriveManagementBaseURL(baseURL, override)).toBe(expected)
  })

  test("rejects invalid URLs", () => {
    expect(() => deriveManagementBaseURL("file:///tmp/proxy")).toThrow("must use http or https")
    expect(() => deriveManagementBaseURL("not a url")).toThrow("Invalid CLIProxyAPI management URL")
  })
})

describe("fetchManagementSnapshot", () => {
  test("reads v8 credentials and plugin quotas and aggregates pools", async () => {
    const { fetcher, calls } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          observed_at: "2026-12-25T00:00:00Z",
          files: [
            {
              auth_index: "a1",
              provider: "codex",
              label: "Alice",
              email: "alice@example.com",
              status: "active",
              supports_quota: true,
              quota_plugin_id: "codex-quota",
              rate_limit_tier: "plus",
            },
            {
              auth_index: "a2",
              provider: "codex",
              email: "bob@example.com",
              status: "active",
              supports_quota: true,
              quota_plugin_id: "codex-quota",
            },
            {
              auth_index: "a3",
              provider: "codex",
              email: "carol@example.com",
              status: "error",
              status_message: "unauthorized (refresh token invalid)",
              requires_sign_in: true,
              supports_quota: true,
              quota_plugin_id: "codex-quota",
            },
          ],
        })
      }
      if (call.url.includes("/v8/management/plugins/codex-quota/quota")) {
        if (call.url.includes("auth_index=a1")) {
          return Response.json({
            subscription: { plan: "Plus", tierName: "GPT Plus" },
            groups: [
              {
                displayName: "Codex",
                buckets: [
                  { window: "5h", remainingFraction: 0.5, resetTime: new Date(hours(3)).toISOString() },
                  { window: "weekly", remainingFraction: 1, resetTime: new Date(days(5)).toISOString() },
                ],
              },
            ],
          })
        }
        if (call.url.includes("auth_index=a2")) {
          return Response.json({
            subscription: { plan: "Plus" },
            groups: [
              {
                displayName: "Codex",
                buckets: [
                  { window: "5h", remainingFraction: 1, resetTime: new Date(hours(1)).toISOString() },
                  { window: "weekly", remainingFraction: 0.8, resetTime: new Date(days(4)).toISOString() },
                ],
              },
            ],
          })
        }
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317/v1",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })

    expect(snapshot.apiVersion).toBe("v8")
    expect(snapshot.managementBaseURL).toBe("http://cliproxy.test:8317")
    expect(snapshot.observedAt).toBe(NOW)
    expect(snapshot.accounts.map((account) => account.state)).toEqual(["ok", "ok", "needs_auth"])
    expect(snapshot.accounts[0]).toMatchObject({
      id: "a1",
      name: "Alice",
      provider: "codex",
      plan: "Plus",
      email: "al***@example.com",
      windows: [
        { group: "Codex", window: "5h", label: "Codex · 5h", remainingFraction: 0.5, resetAt: hours(3) },
        { group: "Codex", window: "weekly", label: "Codex · weekly", remainingFraction: 1, resetAt: days(5) },
      ],
      quotaAvailable: true,
    })
    expect(snapshot.accounts[1]?.name).toBe("bo***@example.com")
    expect(snapshot.accounts[2]).toMatchObject({
      name: "ca***@example.com",
      state: "needs_auth",
      requiresSignIn: true,
      quotaAvailable: false,
    })

    expect(snapshot.pools).toEqual([
      {
        provider: "codex",
        total: 3,
        active: 2,
        states: { ok: 2, needs_auth: 1 },
        windows: [
          {
            group: "Codex",
            window: "5h",
            label: "Codex · 5h",
            remainingFraction: 0.75,
            accounts: 2,
            resetAt: hours(3),
            fullResetAt: hours(3),
          },
          {
            group: "Codex",
            window: "weekly",
            label: "Codex · weekly",
            remainingFraction: 0.9,
            accounts: 2,
            resetAt: days(4),
            fullResetAt: days(4),
          },
        ],
        summary: [],
      },
    ])

    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "GET /v8/management/credentials",
      "GET /v8/management/plugins/codex-quota/quota",
      "GET /v8/management/plugins/codex-quota/quota",
    ])
    expect(calls.every((call) => call.authorization === "Bearer mgmt-secret")).toBe(true)

    const overview = formatManagementOverview(snapshot, { now: NOW })
    expect(overview).toBe(
      [
        "Accounts: 3 total, 2 active (1 needs sign in)",
        "",
        "Codex · 2/3 active (1 needs sign in)",
        "  5h      75% left · resets in 3h (2 accounts)",
        "  weekly  90% left · resets in 4d (2 accounts)",
      ].join("\n"),
    )

    const details = formatManagementDetails(snapshot, { now: NOW })
    expect(details).toContain("Codex #1 · Alice\n  Codex · Plus · active")
    expect(details).toContain("Codex #2 · bo***@example.com\n  Codex · Plus · active")
    expect(details).toContain(
      "Codex #3 · ca***@example.com\n  Codex · needs sign in\n  unauthorized (refresh token invalid)",
    )
    expect(details).toContain("5h      50% left · resets in 3h")
    expect(details).toContain("weekly  100% left · resets in 5d")

    const output = formatManagementSnapshot(snapshot, { now: NOW })
    expect(output).toContain("Pool limits")
    expect(output).toContain("Accounts\nCodex #1 · Alice\n  Codex · Plus · active")
    expect(output).toContain("5h      75% left · resets in 3h (2 accounts)")

    expect(formatManagementSidebarLines(snapshot, { now: NOW })).toEqual([
      { text: "Codex · 2/3 active (1 needs sign in)", tone: "warning" },
      { text: "Codex · 5h: 75% left · 3h", tone: "muted" },
      { text: "Codex · weekly: 90% left · 4d", tone: "muted" },
    ])
    expect(formatManagementSidebarLines(snapshot, { now: days(10) })).toEqual([
      { text: "Codex · 2/3 active (1 needs sign in)", tone: "warning" },
      { text: "Codex · 5h: 75% left · resetting now", tone: "muted" },
      { text: "Codex · weekly: 90% left · resetting now", tone: "muted" },
    ])
    expect(managementSnapshotHasDueReset(snapshot, NOW)).toBe(false)
    expect(managementSnapshotHasDueReset(snapshot, days(10))).toBe(true)
  })

  test("shows plugin summary metrics for accounts without quota windows", async () => {
    const { fetcher } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          files: [
            {
              auth_index: "qwen-1",
              provider: "qwen",
              label: "Qwen Token Plan (user@example.com)",
              status: "active",
              supports_quota: true,
              quota_plugin_id: "qwencloud-apikey",
            },
          ],
        })
      }
      if (call.url.includes("/v8/management/plugins/qwencloud-apikey/quota")) {
        return Response.json({
          subscription: { plan: "Token Plan (Personal)" },
          summary: [
            { key: "tracked_requests", label: "Tracked requests", value: 1024 },
            { key: "tracked_tokens", label: "Tracked tokens", value: 365029594 },
          ],
        })
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })

    const overview = formatManagementOverview(snapshot, { now: NOW })
    expect(overview).toContain("Qwen · 1/1 active")
    expect(overview).toContain("Tracked requests: 1,024")
    expect(overview).toContain("Tracked tokens: 365,029,594")
    expect(overview).not.toContain("quota unavailable")

    expect(formatManagementSidebarLines(snapshot, { now: NOW })).toEqual([
      { text: "Qwen: tracked tokens 365M", tone: "muted" },
    ])

    const details = formatManagementDetails(snapshot, { now: NOW })
    expect(details).toContain("Qwen #1 · Qwen Token Plan (us***@example.com)")
    expect(details).toContain("Qwen · Token Plan (Personal) · active")
    expect(details).toContain("Tracked tokens: 365,029,594")
  })

  test("falls back to v0 auth files and quota fetch", async () => {
    const { fetcher, calls } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({ error: "not found" }, { status: 404 })
      }
      if (call.url.endsWith("/v0/management/auth-files")) {
        return Response.json({
          files: [
            {
              auth_index: "auth-1",
              provider: "claude",
              email: "user@example.com",
              status: "active",
              supports_quota: true,
              rate_limit_tier: "pro",
            },
            {
              auth_index: "auth-2",
              provider: "claude",
              status: "error",
              status_message: "quota exceeded (429)",
              unavailable: true,
              supports_quota: true,
            },
            {
              auth_index: "auth-3",
              provider: "claude",
              status: "disabled",
              disabled: true,
              supports_quota: true,
            },
            {
              auth_index: "auth-4",
              provider: "claude",
              status: "error",
              unavailable: true,
              next_retry_after: new Date(hours(1)).toISOString(),
            },
          ],
        })
      }
      if (call.url.endsWith("/v0/management/quota/fetch") && call.method === "POST") {
        const body = JSON.parse(call.body ?? "{}") as { auth_index?: string }
        if (body.auth_index === "auth-1") {
          return Response.json({
            subscription: { plan: "Pro", tier_name: "Pro Tier" },
            summary: [{ key: "credits", label: "Credits", value: 12.5, unit: "USD" }],
            groups: [
              {
                display_name: "Claude",
                buckets: [
                  {
                    window: "5h",
                    remaining_fraction: 0.8,
                    reset_time: new Date(hours(2)).toISOString(),
                    description: "80% remaining",
                  },
                ],
              },
            ],
            server_time_offset_ms: 42,
          })
        }
        return Response.json({ error: "quota fetch failed" }, { status: 500 })
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })

    expect(snapshot.apiVersion).toBe("v0")
    expect(snapshot.accounts.map((account) => account.state)).toEqual([
      "ok",
      "limited",
      "disabled",
      "cooldown",
    ])
    expect(snapshot.accounts[0]).toMatchObject({
      name: "us***@example.com",
      plan: "Pro",
      windows: [
        {
          group: "Claude",
          window: "5h",
          label: "Claude · 5h",
          remainingFraction: 0.8,
          resetAt: hours(2),
          description: "80% remaining",
        },
      ],
      summary: [{ key: "credits", label: "Credits", value: 12.5, unit: "USD" }],
      quotaAvailable: true,
    })
    expect(snapshot.accounts[1]).toMatchObject({
      state: "limited",
      unavailable: true,
      quotaError: "CLIProxyAPI management request failed with HTTP 500: {\"error\":\"quota fetch failed\"}",
    })
    expect(snapshot.accounts[2]).toMatchObject({ state: "disabled" })
    expect(snapshot.accounts[3]).toMatchObject({ state: "cooldown", nextRetryAt: hours(1) })

    expect(snapshot.pools[0]).toMatchObject({
      provider: "claude",
      total: 4,
      active: 1,
      states: { ok: 1, limited: 1, disabled: 1, cooldown: 1 },
      windows: [
        {
          label: "Claude · 5h",
          remainingFraction: 0.8,
          accounts: 1,
          resetAt: hours(2),
        },
      ],
    })

    const quotaCalls = calls.filter((call) => call.url.endsWith("/v0/management/quota/fetch"))
    expect(quotaCalls.map((call) => JSON.parse(call.body ?? "{}"))).toEqual([
      { auth_index: "auth-1", provider: "claude" },
      { auth_index: "auth-2", provider: "claude" },
    ])
    expect(quotaCalls.every((call) => call.contentType === "application/json")).toBe(true)

    const output = formatManagementSnapshot(snapshot, { now: NOW })
    expect(output).toContain("5h  80% left · resets in 2h")
    expect(output).toContain("quota unavailable: CLIProxyAPI management request failed with HTTP 500")
    expect(output).toContain("  Credits: 12.5 USD")
    expect(output).toContain("cooldown · retry in 1h")
  })

  test("fetches Codex quota through management api-call when no quota provider exists", async () => {
    const { fetcher, calls } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          files: [
            {
              auth_index: "codex-1",
              provider: "codex",
              email: "user@example.com",
              status: "active",
              id_token: {
                chatgpt_account_id: "acct-1",
                plan_type: "plus",
              },
            },
          ],
        })
      }
      if (call.url.endsWith("/v8/management/requests/api-call") && call.method === "POST") {
        const body = JSON.parse(call.body ?? "{}") as {
          auth_index?: string
          method?: string
          url?: string
          header?: Record<string, string>
        }
        expect(body).toMatchObject({
          auth_index: "codex-1",
          method: "GET",
          url: "https://chatgpt.com/backend-api/wham/usage",
        })
        expect(body.header?.Authorization).toBe("Bearer $TOKEN$")
        expect(body.header?.["Chatgpt-Account-Id"]).toBe("acct-1")
        return Response.json({
          status_code: 200,
          body: JSON.stringify({
            plan_type: "plus",
            rate_limit: {
              allowed: true,
              limit_reached: false,
              primary_window: {
                used_percent: 50,
                limit_window_seconds: 18000,
                reset_after_seconds: 10800,
              },
              secondary_window: {
                used_percent: 20,
                limit_window_seconds: 604800,
                reset_at: Math.floor(hours(24 * 3) / 1000),
              },
            },
            credits: { balance: "150.5", unlimited: false },
          }),
        })
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })

    expect(snapshot.accounts).toHaveLength(1)
    expect(snapshot.accounts[0]).toMatchObject({
      name: "us***@example.com",
      provider: "codex",
      plan: "Plus",
      state: "ok",
      windows: [
        {
          group: "Codex",
          window: "5h",
          label: "Codex · 5h",
          remainingFraction: 0.5,
          resetAt: hours(3),
        },
        {
          group: "Codex",
          window: "weekly",
          label: "Codex · weekly",
          remainingFraction: 0.8,
          resetAt: days(3),
        },
      ],
      summary: [{ key: "credits", label: "Credits", value: 150.5 }],
      quotaAvailable: true,
    })
    expect(snapshot.pools[0]).toMatchObject({
      provider: "codex",
      total: 1,
      active: 1,
      windows: [
        { window: "5h", remainingFraction: 0.5, accounts: 1, resetAt: hours(3) },
        { window: "weekly", remainingFraction: 0.8, accounts: 1, resetAt: days(3) },
      ],
    })

    const output = formatManagementSnapshot(snapshot, { now: NOW })
    expect(output).toContain("5h      50% left · resets in 3h")
    expect(output).toContain("weekly  80% left · resets in 3d")
    expect(output).toContain("  Credits: 150.5")
  })

  test("uses passive Codex response-header observations without calling api-call", async () => {
    const { fetcher, calls } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          files: [
            {
              auth_index: "codex-1",
              provider: "codex",
              email: "user@example.com",
              status: "error",
              unavailable: true,
              status_message:
                '{"error":{"type":"usage_limit_reached","message":"The usage limit has been reached"}}',
              quota: {
                observed_at: new Date(NOW).toISOString(),
                signals: {
                  "X-Codex-Plan-Type": "plus",
                  "X-Codex-Credits-Has-Credits": "False",
                  "X-Codex-Credits-Balance": "0",
                  "X-Codex-Primary-Used-Percent": "60",
                  "X-Codex-Primary-Window-Minutes": "300",
                  "X-Codex-Primary-Reset-At": String(Math.floor(hours(3) / 1000)),
                  "X-Codex-Secondary-Used-Percent": "100",
                  "X-Codex-Secondary-Window-Minutes": "10080",
                  "X-Codex-Secondary-Reset-At": String(Math.floor(days(2) / 1000)),
                },
              },
            },
          ],
        })
      }
      return Response.json({ error: `unexpected request: ${call.url}` }, { status: 500 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })

    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      "GET /v8/management/credentials",
    ])
    expect(snapshot.accounts[0]).toMatchObject({
      name: "us***@example.com",
      plan: "Plus",
      state: "limited",
      quotaAvailable: true,
      quotaObservedAt: NOW,
      windows: [
        {
          group: "Codex",
          window: "5h",
          label: "Codex · 5h",
          remainingFraction: 0.4,
          resetAt: hours(3),
        },
        {
          group: "Codex",
          window: "weekly",
          label: "Codex · weekly",
          remainingFraction: 0,
          resetAt: days(2),
        },
      ],
      summary: [],
    })
    expect(snapshot.accounts[0]?.quotaError).toBeUndefined()
  })

  test("projects passive Codex windows past their reset time to full", async () => {
    const { fetcher } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          files: [
            {
              auth_index: "codex-1",
              provider: "codex",
              status: "active",
              quota: {
                observed_at: new Date(NOW - 60 * 60 * 1000).toISOString(),
                signals: {
                  "X-Codex-Primary-Used-Percent": "80",
                  "X-Codex-Primary-Window-Minutes": "300",
                  "X-Codex-Primary-Reset-At": String(Math.floor((NOW - 60_000) / 1000)),
                  "X-Codex-Secondary-Used-Percent": "30",
                  "X-Codex-Secondary-Window-Minutes": "10080",
                  "X-Codex-Secondary-Reset-At": String(Math.floor(days(1) / 1000)),
                },
              },
            },
          ],
        })
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })

    expect(snapshot.accounts[0]?.windows).toEqual([
      { group: "Codex", window: "5h", label: "Codex · 5h", remainingFraction: 1 },
      {
        group: "Codex",
        window: "weekly",
        label: "Codex · weekly",
        remainingFraction: 0.7,
        resetAt: days(1),
      },
    ])
  })

  test("keeps individual Codex window percentages when limit_reached is set", async () => {
    const { fetcher } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          files: [
            {
              auth_index: "codex-1",
              provider: "codex",
              status: "active",
              id_token: { chatgpt_account_id: "acct-1", plan_type: "plus" },
            },
          ],
        })
      }
      if (call.url.endsWith("/v8/management/requests/api-call")) {
        return Response.json({
          status_code: 200,
          body: JSON.stringify({
            plan_type: "plus",
            rate_limit: {
              allowed: false,
              limit_reached: true,
              primary_window: {
                used_percent: 60,
                limit_window_seconds: 18000,
                reset_at: Math.floor(hours(3) / 1000),
              },
              secondary_window: {
                used_percent: 100,
                limit_window_seconds: 604800,
                reset_at: Math.floor(days(2) / 1000),
              },
            },
            credits: { has_credits: false, unlimited: false, balance: "0" },
          }),
        })
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })

    expect(snapshot.accounts[0]).toMatchObject({
      state: "limited",
      windows: [
        { window: "5h", remainingFraction: 0.4, resetAt: hours(3) },
        { window: "weekly", remainingFraction: 0, resetAt: days(2) },
      ],
      summary: [],
    })
  })

  test("reports Codex api-call failures as quota errors", async () => {
    const { fetcher } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          files: [
            {
              auth_index: "codex-1",
              provider: "codex",
              status: "active",
              id_token: { chatgpt_account_id: "acct-1", plan_type: "plus" },
            },
          ],
        })
      }
      if (call.url.endsWith("/v8/management/requests/api-call")) {
        return Response.json({
          status_code: 401,
          body: JSON.stringify({ error: { message: "token expired" } }),
        })
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })

    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })
    expect(snapshot.accounts[0]).toMatchObject({
      plan: "Plus",
      state: "ok",
      quotaAvailable: false,
      quotaError: "Codex usage request failed with HTTP 401: token expired",
    })
  })

  test("reports disabled management API and authentication errors", async () => {
    const disabled = mockFetcher(() => Response.json({ error: "not found" }, { status: 404 }))
    const disabledError = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "secret",
      timeoutMs: 1_000,
      fetcher: disabled.fetcher,
    }).catch((cause) => cause)
    expect(disabledError).toBeInstanceOf(ManagementRequestError)
    expect(disabledError).toMatchObject({ status: 404 })
    expect(disabledError.message).toContain("management.secret-key")

    const unauthorized = mockFetcher(() => Response.json({ error: "invalid key" }, { status: 401 }))
    const authError = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "wrong",
      timeoutMs: 1_000,
      fetcher: unauthorized.fetcher,
    }).catch((cause) => cause)
    expect(authError).toBeInstanceOf(ManagementRequestError)
    expect(authError).toMatchObject({ status: 401 })
    expect(formatManagementError(authError)).toContain("authentication failed")
  })
})

describe("maskEmail", () => {
  test("masks the local part and keeps the domain", () => {
    expect(maskEmail("alice@example.com")).toBe("al***@example.com")
    expect(maskEmail("bulavs*******@gmail.com")).toBe("bu***@gmail.com")
    expect(maskEmail("ab")).toBe("***")
  })

  test("masks emails embedded in account labels", async () => {
    const { fetcher } = mockFetcher((call) => {
      if (call.url.endsWith("/v8/management/credentials")) {
        return Response.json({
          files: [
            {
              auth_index: "qwen-1",
              provider: "qwen",
              label: "Qwen Token Plan (bulavs*******@gmail.com)",
              status: "active",
            },
          ],
        })
      }
      return Response.json({ error: "not found" }, { status: 404 })
    })
    const snapshot = await fetchManagementSnapshot({
      managementBaseURL: "http://cliproxy.test:8317",
      apiKey: "mgmt-secret",
      timeoutMs: 1_000,
      fetcher,
      now: () => NOW,
    })
    expect(snapshot.accounts[0]?.name).toBe("Qwen Token Plan (bu***@gmail.com)")
  })
})
