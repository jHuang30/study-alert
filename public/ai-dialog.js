const defaults = {
  openai: { url: "", model: "gpt-5.4-mini" },
  compatible: { url: "", model: "" },
  ollama: { url: "http://host.docker.internal:11434", model: "" },
};

export function setupAIDialog({ onChange }) {
  const $ = (selector) => document.querySelector(selector);
  const dialog = $("#ai-dialog");
  let current = null;
  let busy = false;

  function message(text, failed = false) {
    $("#ai-message").textContent = text;
    $("#ai-message").hidden = !text;
    $("#ai-message").className = failed ? "error" : "";
  }

  function showFields() {
    const provider = $("#ai-provider").value;
    $("#ai-url-field").hidden = provider === "openai";
    $("#ai-url").required = provider !== "openai";
    $("#ai-url").placeholder = provider === "ollama" ? "http://host.docker.internal:11434" : "https://your-provider.example/v1";
    $("#ai-key").placeholder = current?.hasKey && current.provider === provider ? "Saved. Leave blank to keep it." :
      provider === "ollama" ? "Not needed for Ollama" : "Paste your API key";
  }

  function show(settings) {
    current = settings;
    const provider = settings.provider ?? "openai";
    $("#ai-provider").value = provider;
    $("#ai-url").value = provider === "openai" ? "" : settings.baseUrl || defaults[provider].url;
    $("#ai-model").value = settings.model || defaults[provider].model;
    $("#ai-current").textContent = settings.source === "none" ? "No AI is connected yet." :
      `Connected: ${settings.model}${settings.source === "server" ? " (from server environment settings)" : ""}`;
    $("#ai-pin-label").textContent = settings.pinSet ? "Parent PIN" : "Create a parent PIN (6+ characters; keep it from your children)";
    $("#ai-remove").hidden = settings.source !== "website";
    showFields();
  }

  async function request(path, data) {
    const response = await fetch(path, data ? {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal: AbortSignal.timeout(270000),
    } : { signal: AbortSignal.timeout(10000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The request failed.");
    return result;
  }

  const values = () => ({
    provider: $("#ai-provider").value, baseUrl: $("#ai-url").value, model: $("#ai-model").value,
    apiKey: $("#ai-key").value, pin: $("#ai-pin").value,
  });

  async function act(progress, action) {
    if (busy) return;
    busy = true;
    for (const id of ["#ai-test", "#ai-remove", ".ai-save"]) $(id).disabled = true;
    message(progress);
    try { await action(); }
    catch (error) { message(error instanceof TypeError || error.name === "TimeoutError" ? "Could not reach the reading server." : error.message, true); }
    finally {
      busy = false;
      for (const id of ["#ai-test", "#ai-remove", ".ai-save"]) $(id).disabled = false;
    }
  }

  function clearSecrets() {
    $("#ai-key").value = "";
    $("#ai-pin").value = "";
  }

  $("#ai-provider").addEventListener("change", () => {
    const provider = $("#ai-provider").value;
    const same = current?.provider === provider;
    $("#ai-url").value = provider === "openai" ? "" : same ? current.baseUrl : defaults[provider].url;
    $("#ai-model").value = same ? current.model : defaults[provider].model;
    $("#ai-key").value = "";
    message("");
    showFields();
  });
  $("#ai-form").addEventListener("submit", (event) => {
    event.preventDefault();
    act("Saving…", async () => {
      show(await request("/api/ai-settings", values()));
      clearSecrets();
      message("Saved. Use Test connection (enter your PIN again) to check it.");
      onChange();
    });
  });
  $("#ai-test").addEventListener("click", () => {
    if (!$("#ai-form").reportValidity()) return;
    act("Testing… a local model may take a few minutes.", async () => {
      await request("/api/ai-settings/test", values());
      message("The connection works. Press Save to keep these settings.");
    });
  });
  $("#ai-remove").addEventListener("click", () => {
    act("Disconnecting…", async () => {
      show(await request("/api/ai-settings/remove", { pin: $("#ai-pin").value }));
      clearSecrets();
      message("Disconnected. The saved key was deleted from the server.");
      onChange();
    });
  });
  $("#ai-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", clearSecrets);

  return {
    open() {
      message("");
      clearSecrets();
      dialog.showModal();
      act("Loading…", async () => { show(await request("/api/ai-settings")); message(""); });
    },
  };
}
