import { Plugin } from "@opencode/plugin/tui";
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { renderManagementSidebarLines, } from "./management.js";
import { CLIProxyApiRpc } from "./rpc.js";
const SIDEBAR_TICK_MS = 30_000;
const CLIENT_CACHE_TTL_MS = 30_000;
const ACTIVITY_REFRESH_DEBOUNCE_MS = 2_000;
const RESET_REFRESH_DELAY_MS = 5_000;
const RETRY_DELAY_MS = 5_000;
let cached;
let inflight;
const listeners = new Set();
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function payloadOf(result) {
    if (!isRecord(result))
        return undefined;
    return isRecord(result.output) ? result.output : result;
}
function resultText(result) {
    const payload = payloadOf(result);
    if (payload && typeof payload.text === "string")
        return payload.text;
    return typeof result === "string" ? result : String(result);
}
function normalizeSidebarWindow(raw) {
    if (!isRecord(raw) ||
        typeof raw.label !== "string" ||
        typeof raw.remainingFraction !== "number") {
        return undefined;
    }
    return {
        label: raw.label,
        remainingFraction: raw.remainingFraction,
        ...(typeof raw.resetAt === "number" ? { resetAt: raw.resetAt } : {}),
    };
}
function normalizeSidebarSummary(value) {
    if (!Array.isArray(value))
        return [];
    const summary = [];
    for (const rawMetric of value) {
        if (!isRecord(rawMetric) ||
            typeof rawMetric.key !== "string" ||
            typeof rawMetric.label !== "string" ||
            typeof rawMetric.value !== "number") {
            continue;
        }
        summary.push({
            key: rawMetric.key,
            label: rawMetric.label,
            value: rawMetric.value,
            ...(typeof rawMetric.unit === "string" ? { unit: rawMetric.unit } : {}),
            ...(typeof rawMetric.format === "string" ? { format: rawMetric.format } : {}),
            ...(typeof rawMetric.currency === "string" ? { currency: rawMetric.currency } : {}),
        });
    }
    return summary;
}
function normalizeSidebarData(value) {
    if (!isRecord(value) || !Array.isArray(value.pools))
        return undefined;
    const pools = [];
    for (const rawPool of value.pools) {
        if (!isRecord(rawPool) || typeof rawPool.provider !== "string")
            continue;
        const active = typeof rawPool.active === "number" ? rawPool.active : 0;
        const total = typeof rawPool.total === "number" ? rawPool.total : active;
        const windows = Array.isArray(rawPool.windows)
            ? rawPool.windows.flatMap((window) => {
                const parsed = normalizeSidebarWindow(window);
                return parsed ? [parsed] : [];
            })
            : [];
        pools.push({
            provider: rawPool.provider,
            active,
            total,
            ...(typeof rawPool.stateDetails === "string" ? { stateDetails: rawPool.stateDetails } : {}),
            windows,
            summary: normalizeSidebarSummary(rawPool.summary),
        });
    }
    return {
        fetchedAt: typeof value.fetchedAt === "number" ? value.fetchedAt : 0,
        pools,
        ...(typeof value.error === "string" ? { error: value.error } : {}),
    };
}
function normalizeLimits(result) {
    const payload = payloadOf(result);
    const sidebar = payload && isRecord(payload.sidebar)
        ? normalizeSidebarData(payload.sidebar)
        : undefined;
    return {
        text: resultText(result),
        ...(sidebar ? { sidebar } : {}),
    };
}
function modeInput(mode) {
    if (mode === "force")
        return { refresh: true };
    if (mode === "background")
        return { background: true };
    return {};
}
function publish(result) {
    cached = { at: Date.now(), result };
    for (const listener of listeners)
        listener(result);
}
async function loadLimits(request, mode) {
    if (mode === "auto" &&
        cached &&
        !cached.result.sidebar?.error &&
        Date.now() - cached.at < CLIENT_CACHE_TTL_MS) {
        return cached.result;
    }
    if (inflight)
        return inflight;
    const promise = Promise.resolve()
        .then(request)
        .then((raw) => {
        const result = normalizeLimits(raw);
        const sidebar = result.sidebar;
        const failed = Boolean(sidebar?.error) && (sidebar?.pools.length ?? 0) === 0;
        if (!failed || !cached)
            publish(result);
        return result;
    });
    inflight = promise;
    try {
        return await promise;
    }
    finally {
        if (inflight === promise)
            inflight = undefined;
    }
}
function lineColor(theme, tone) {
    switch (tone) {
        case "warning":
            return theme.text.feedback.warning.base;
        case "error":
            return theme.text.feedback.error.base;
        case "base":
            return theme.text.base;
        default:
            return theme.text.muted;
    }
}
function SidebarLimits(props) {
    const theme = props.context.theme;
    const [sidebar, setSidebar] = createSignal(cached?.result.sidebar);
    const [now, setNow] = createSignal(Date.now());
    let disposed = false;
    let retry;
    let resetTimer;
    let lastResetRefresh;
    const apply = (result) => {
        if (disposed)
            return;
        setSidebar(result.sidebar);
        setNow(Date.now());
    };
    const listener = (result) => apply(result);
    listeners.add(listener);
    const refresh = async (mode) => {
        try {
            await props.request(mode);
        }
        catch {
            if (disposed)
                return;
            if (!sidebar()) {
                setSidebar({ fetchedAt: 0, pools: [], error: "Limits unavailable" });
            }
            if (retry)
                clearTimeout(retry);
            retry = setTimeout(() => {
                retry = undefined;
                void refresh("background");
            }, RETRY_DELAY_MS);
        }
    };
    const lines = createMemo(() => {
        const current = sidebar();
        if (!current)
            return [];
        if (current.pools.length === 0) {
            return current.error ? [{ text: current.error, tone: "error" }] : [];
        }
        return renderManagementSidebarLines(current, { now: now() });
    });
    createEffect(() => {
        const current = sidebar();
        const currentNow = now();
        if (resetTimer) {
            clearTimeout(resetTimer);
            resetTimer = undefined;
        }
        if (!current || current.pools.length === 0)
            return;
        const resets = current.pools
            .flatMap((pool) => pool.windows)
            .map((window) => window.resetAt)
            .filter((resetAt) => resetAt !== undefined);
        if (resets.length === 0)
            return;
        const due = resets.filter((resetAt) => resetAt <= currentNow);
        if (due.length > 0) {
            const latest = Math.max(...due);
            if (latest !== lastResetRefresh) {
                lastResetRefresh = latest;
                void refresh("force");
            }
            return;
        }
        const next = Math.min(...resets);
        const delay = Math.max(1_000, Math.min(next - currentNow + RESET_REFRESH_DELAY_MS, 2_147_000_000));
        resetTimer = setTimeout(() => {
            resetTimer = undefined;
            void refresh("force");
        }, delay);
    });
    void refresh("auto");
    const ticker = setInterval(() => setNow(Date.now()), SIDEBAR_TICK_MS);
    onCleanup(() => {
        disposed = true;
        clearInterval(ticker);
        if (retry)
            clearTimeout(retry);
        if (resetTimer)
            clearTimeout(resetTimer);
        listeners.delete(listener);
    });
    return (<Show when={lines().length > 0}>
      <box>
        <text fg={theme.text.base}>
          <b>Limits</b>
        </text>
        <For each={lines()}>
          {(line) => <text fg={lineColor(theme, line.tone)}>{line.text}</text>}
        </For>
      </box>
    </Show>);
}
export default Plugin.define({
    id: "cliproxyapi-provider.tui",
    setup(context) {
        const rpc = context.client.rpc(CLIProxyApiRpc);
        const getLimits = (mode = "auto") => loadLimits(() => rpc.limits(modeInput(mode)), mode);
        const getAccounts = async () => resultText(await rpc.accounts({ refresh: true }));
        context.ui.slot({
            append: "sidebar.content",
            render: () => <SidebarLimits context={context} request={getLimits}/>,
        });
        let activityTimer;
        const onActivity = () => {
            if (activityTimer)
                clearTimeout(activityTimer);
            activityTimer = setTimeout(() => {
                activityTimer = undefined;
                void getLimits("background").catch(() => { });
            }, ACTIVITY_REFRESH_DEBOUNCE_MS);
        };
        const offSucceeded = context.data.on("session.execution.succeeded", onActivity);
        const offFailed = context.data.on("session.execution.failed", onActivity);
        const offInterrupted = context.data.on("session.execution.interrupted", onActivity);
        context.keymap.layer(() => ({
            mode: "global",
            priority: 10,
            commands: [
                {
                    id: "cliproxyapi.limits",
                    title: "CLIProxyAPI limits",
                    description: "Show CLIProxyAPI pool quota limits",
                    group: "CLIProxyAPI",
                    palette: true,
                    slash: {
                        name: "cliproxyapi-limits",
                        aliases: ["cpa-limits"],
                    },
                    run: async () => {
                        try {
                            const result = await getLimits("force");
                            await context.ui.dialog.alert({
                                title: "CLIProxyAPI limits",
                                message: result.text,
                            });
                        }
                        catch (error) {
                            context.ui.toast.show({
                                title: "CLIProxyAPI limits",
                                message: error instanceof Error ? error.message : String(error),
                                variant: "error",
                            });
                        }
                    },
                },
                {
                    id: "cliproxyapi.accounts",
                    title: "CLIProxyAPI accounts",
                    description: "Show CLIProxyAPI account health and per-account quotas",
                    group: "CLIProxyAPI",
                    palette: true,
                    slash: {
                        name: "cliproxyapi-accounts",
                        aliases: ["cpa-accounts"],
                    },
                    run: async () => {
                        try {
                            const text = await getAccounts();
                            await context.ui.dialog.alert({
                                title: "CLIProxyAPI accounts",
                                message: text,
                            });
                            void getLimits("background").catch(() => { });
                        }
                        catch (error) {
                            context.ui.toast.show({
                                title: "CLIProxyAPI accounts",
                                message: error instanceof Error ? error.message : String(error),
                                variant: "error",
                            });
                        }
                    },
                },
            ],
        }));
        return () => {
            if (activityTimer)
                clearTimeout(activityTimer);
            offSucceeded();
            offFailed();
            offInterrupted();
        };
    },
});
//# sourceMappingURL=tui-plugin.jsx.map