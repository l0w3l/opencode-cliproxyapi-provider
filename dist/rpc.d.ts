export declare const CLIProxyApiRpc: {
    readonly id: "cliproxyapi-provider";
    readonly methods: {
        readonly limits: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly refresh: {
                        readonly type: "boolean";
                    };
                    readonly background: {
                        readonly type: "boolean";
                    };
                };
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly text: {
                        readonly type: "string";
                    };
                    readonly sidebar: {
                        readonly type: "object";
                        readonly properties: {
                            readonly fetchedAt: {
                                readonly type: "number";
                            };
                            readonly pools: {
                                readonly type: "array";
                                readonly items: {
                                    readonly type: "object";
                                    readonly properties: {
                                        readonly provider: {
                                            readonly type: "string";
                                        };
                                        readonly active: {
                                            readonly type: "number";
                                        };
                                        readonly total: {
                                            readonly type: "number";
                                        };
                                        readonly stateDetails: {
                                            readonly type: "string";
                                        };
                                        readonly windows: {
                                            readonly type: "array";
                                            readonly items: {
                                                readonly type: "object";
                                                readonly properties: {
                                                    readonly label: {
                                                        readonly type: "string";
                                                    };
                                                    readonly remainingFraction: {
                                                        readonly type: "number";
                                                    };
                                                    readonly resetAt: {
                                                        readonly type: "number";
                                                    };
                                                };
                                                readonly required: readonly ["label", "remainingFraction"];
                                                readonly additionalProperties: false;
                                            };
                                        };
                                        readonly summary: {
                                            readonly type: "array";
                                            readonly items: {
                                                readonly type: "object";
                                                readonly properties: {
                                                    readonly key: {
                                                        readonly type: "string";
                                                    };
                                                    readonly label: {
                                                        readonly type: "string";
                                                    };
                                                    readonly value: {
                                                        readonly type: "number";
                                                    };
                                                    readonly unit: {
                                                        readonly type: "string";
                                                    };
                                                    readonly format: {
                                                        readonly type: "string";
                                                    };
                                                    readonly currency: {
                                                        readonly type: "string";
                                                    };
                                                };
                                                readonly required: readonly ["key", "label", "value"];
                                                readonly additionalProperties: false;
                                            };
                                        };
                                    };
                                    readonly required: readonly ["provider", "active", "total", "windows", "summary"];
                                    readonly additionalProperties: false;
                                };
                            };
                            readonly error: {
                                readonly type: "string";
                            };
                        };
                        readonly required: readonly ["fetchedAt", "pools"];
                        readonly additionalProperties: false;
                    };
                };
                readonly required: readonly ["text", "sidebar"];
                readonly additionalProperties: false;
            };
        };
        readonly accounts: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly refresh: {
                        readonly type: "boolean";
                    };
                    readonly background: {
                        readonly type: "boolean";
                    };
                };
                readonly additionalProperties: false;
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly text: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["text"];
                readonly additionalProperties: false;
            };
        };
    };
    readonly events: {};
};
//# sourceMappingURL=rpc.d.ts.map