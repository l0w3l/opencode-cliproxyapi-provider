import { Rpc } from "@opencode/plugin/rpc";
const loadInput = {
    type: "object",
    properties: {
        refresh: { type: "boolean" },
        background: { type: "boolean" },
    },
    additionalProperties: false,
};
const textOutput = {
    type: "object",
    properties: {
        text: { type: "string" },
    },
    required: ["text"],
    additionalProperties: false,
};
const metricOutput = {
    type: "object",
    properties: {
        key: { type: "string" },
        label: { type: "string" },
        value: { type: "number" },
        unit: { type: "string" },
        format: { type: "string" },
        currency: { type: "string" },
    },
    required: ["key", "label", "value"],
    additionalProperties: false,
};
const sidebarWindowOutput = {
    type: "object",
    properties: {
        label: { type: "string" },
        remainingFraction: { type: "number" },
        resetAt: { type: "number" },
    },
    required: ["label", "remainingFraction"],
    additionalProperties: false,
};
const sidebarOutput = {
    type: "object",
    properties: {
        fetchedAt: { type: "number" },
        pools: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    provider: { type: "string" },
                    active: { type: "number" },
                    total: { type: "number" },
                    stateDetails: { type: "string" },
                    windows: {
                        type: "array",
                        items: sidebarWindowOutput,
                    },
                    summary: {
                        type: "array",
                        items: metricOutput,
                    },
                },
                required: ["provider", "active", "total", "windows", "summary"],
                additionalProperties: false,
            },
        },
        error: { type: "string" },
    },
    required: ["fetchedAt", "pools"],
    additionalProperties: false,
};
export const CLIProxyApiRpc = Rpc.define({
    id: "cliproxyapi-provider",
    methods: {
        limits: {
            input: loadInput,
            output: {
                type: "object",
                properties: {
                    text: { type: "string" },
                    sidebar: sidebarOutput,
                },
                required: ["text", "sidebar"],
                additionalProperties: false,
            },
        },
        accounts: {
            input: loadInput,
            output: textOutput,
        },
    },
    events: {},
});
//# sourceMappingURL=rpc.js.map