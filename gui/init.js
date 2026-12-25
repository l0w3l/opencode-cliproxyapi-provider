const plugin = require("@opencode/plugin")

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Dialog = ctx.GetService("Dialog")
  const Toast = ctx.GetService("Toast")

  async function showReport(method, title) {
    const result = await Server.RpcAsync("cliproxyapi-provider", method, { refresh: true })
    if (!result.ok) {
      Toast.Error(
        title,
        result.error || `Request failed (HTTP ${result.status})`,
      )
      return
    }
    const payload = result.json
    const text =
      payload && typeof payload.text === "string"
        ? payload.text
        : payload && payload.output && typeof payload.output.text === "string"
          ? payload.output.text
          : result.text
    await Dialog.AlertAsync({
      title,
      body: text || "No CLIProxyAPI limit data available.",
    })
  }

  ctx.AddCommand({
    id: "limits",
    title: "CLIProxyAPI limits",
    description: "Show CLIProxyAPI pool quota limits",
    group: "CLIProxyAPI",
    slash: { name: "cliproxyapi-limits" },
    run: () => showReport("limits", "CLIProxyAPI limits"),
  })

  ctx.AddCommand({
    id: "accounts",
    title: "CLIProxyAPI accounts",
    description: "Show CLIProxyAPI account health and per-account quotas",
    group: "CLIProxyAPI",
    slash: { name: "cliproxyapi-accounts" },
    run: () => showReport("accounts", "CLIProxyAPI accounts"),
  })
})
