// Parents pick what they have; the address and connection type are filled in for them.
export const services = [
  { id: "local", label: "AI running on our home computer (Ollama or LM Studio, no key)", provider: "ollama", url: "", key: false,
    help: "Start Ollama or LM Studio (with its local server on) on the computer that runs this website, then press Find. For another computer, choose the last option." },
  { id: "opencode", label: "OpenCode Zen (pay as you go)", provider: "compatible", url: "https://opencode.ai/inference/openai/v1", key: true, link: "https://opencode.ai/console",
    help: "Sign in, add billing credits and copy your API key. Free models only work inside the OpenCode app. An OpenCode Go subscription is meant for coding tools, so do not use it here." },
  { id: "openai", label: "OpenAI", provider: "openai", url: "", key: true, link: "https://platform.openai.com/api-keys",
    help: "Create an API key. API use is usually billed separately from a ChatGPT subscription." },
  { id: "gemini", label: "Google Gemini", provider: "compatible", url: "https://generativelanguage.googleapis.com/v1beta/openai", key: true, link: "https://aistudio.google.com/apikey",
    help: "Create a key in Google AI Studio. Check its price, limits and data rules." },
  { id: "deepseek", label: "DeepSeek", provider: "compatible", url: "https://api.deepseek.com", key: true, link: "https://platform.deepseek.com/api_keys",
    help: "Create a key. Check its price and data rules." },
  { id: "openrouter", label: "OpenRouter", provider: "compatible", url: "https://openrouter.ai/api/v1", key: true, link: "https://openrouter.ai/keys",
    help: "One key for many models. Check the price of the model you choose." },
  { id: "other", label: "Something else (I have an API address)", provider: "compatible", url: "", key: true,
    help: "Enter the OpenAI-compatible address from your provider, often ending in /v1. Leave the key empty if it does not need one." },
];

export function serviceFor({ provider, baseUrl }) {
  if (!provider) return "local";
  if (provider === "openai") return "openai";
  if (provider === "ollama" || /^http:\/\/(host\.docker\.internal|127\.0\.0\.1|localhost):1234\/v1$/.test(baseUrl ?? "")) return "local";
  return services.find((item) => item.url && item.url === baseUrl)?.id ?? "other";
}

export function setupAIDialog({ onChange }) {
  const $ = (selector) => document.querySelector(selector);
  const dialog = $("#ai-dialog");
  let current = null;
  let busy = false;
  // The connection type and address that "local" resolved to.
  let local = { provider: "ollama", url: "" };

  const chosen = () => services.find((item) => item.id === $("#ai-service").value);

  function message(text, failed = false) {
    $("#ai-message").textContent = text;
    $("#ai-message").hidden = !text;
    $("#ai-message").className = failed ? "error" : "";
  }

  function showModels(models) {
    const list = $("#ai-model-list");
    list.replaceChildren(new Option("Choose a model…", ""), ...models.map((name) => new Option(name, name)));
    list.value = models.includes($("#ai-model").value) ? $("#ai-model").value : "";
    $("#ai-model-list-field").hidden = !models.length;
  }

  function selectService(id) {
    const service = services.find((item) => item.id === id);
    const saved = current?.provider && serviceFor(current) === id;
    $("#ai-service").value = id;
    $("#ai-help-text").textContent = service.help;
    $("#ai-help-link").hidden = !service.link;
    if (service.link) $("#ai-help-link").href = service.link;
    local = { provider: saved && id === "local" ? current.provider : "ollama", url: saved && id === "local" ? current.baseUrl : "" };
    $("#ai-url-field").hidden = id !== "other";
    $("#ai-url").required = id === "other";
    $("#ai-url").value = id === "other" && saved ? current.baseUrl : service.url;
    $("#ai-key-field").hidden = !service.key;
    $("#ai-key").value = "";
    $("#ai-key").placeholder = saved && current.hasKey ? "Saved. Leave blank to keep it." : "Paste your API key";
    $("#ai-model").value = saved ? current.model : "";
    $("#ai-find").textContent = id === "local" ? "Find local AI" : "Show available models";
    showModels([]);
    message("");
  }

  function show(settings) {
    current = settings;
    $("#ai-current").textContent = settings.source === "none" || !settings.provider ? "No AI is connected yet." :
      `Connected: ${settings.model}${settings.source === "server" ? " (from server environment settings)" : ""}`;
    $("#ai-pin-label").textContent = settings.pinSet ? "Parent PIN" : "Create a parent PIN (6+ characters; keep it from your children)";
    $("#ai-remove").hidden = settings.source !== "website";
    selectService(serviceFor(settings));
  }

  async function request(path, data) {
    const response = await fetch(path, data ? {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal: AbortSignal.timeout(270000),
    } : { signal: AbortSignal.timeout(10000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The request failed.");
    return result;
  }

  function values() {
    const service = chosen();
    const isLocal = service.id === "local";
    return {
      provider: isLocal ? local.provider : service.provider,
      baseUrl: isLocal ? local.url : $("#ai-url").value,
      model: $("#ai-model").value, apiKey: service.key ? $("#ai-key").value : "", pin: $("#ai-pin").value,
    };
  }

  async function act(progress, action) {
    if (busy) return;
    busy = true;
    const controls = ["#ai-find", "#ai-remove", ".ai-save", "#ai-service"];
    for (const id of controls) $(id).disabled = true;
    message(progress);
    try { await action(); }
    catch (error) { message(error instanceof TypeError || error.name === "TimeoutError" ? "Could not reach the reading server." : error.message, true); }
    finally {
      busy = false;
      for (const id of controls) $(id).disabled = false;
    }
  }

  function clearSecrets() {
    $("#ai-key").value = "";
    $("#ai-pin").value = "";
  }

  async function findLocal() {
    const { found } = await request("/api/ai-settings/detect", { pin: $("#ai-pin").value });
    const ready = found.find((item) => item.models.length);
    if (!ready) {
      throw new Error(found.length ? `${found[0].name} is running but has no model yet. Download a model first.` :
        "No local AI was found. Start Ollama or LM Studio's local server on the website's computer and try again.");
    }
    local = { provider: ready.provider, url: ready.baseUrl };
    $("#ai-model").value = ready.models.length === 1 ? ready.models[0] : "";
    showModels(ready.models);
    message(`Found ${ready.name}. Choose a model, then press Test and save.`);
  }

  async function findModels() {
    const { models } = await request("/api/ai-settings/models", values());
    if (!models.length) throw new Error("No models were listed. You can type the model name instead.");
    showModels(models);
    message("Choose a model, then press Test and save.");
  }

  $("#ai-service").replaceChildren(...services.map((item) => new Option(item.label, item.id)));
  $("#ai-service").addEventListener("change", () => selectService($("#ai-service").value));
  $("#ai-model-list").addEventListener("change", () => { $("#ai-model").value = $("#ai-model-list").value; });
  $("#ai-find").addEventListener("click", () => {
    if (!$("#ai-pin").reportValidity()) return;
    act("Looking… this takes a few seconds.", chosen().id === "local" ? findLocal : findModels);
  });
  // Settings are saved only after the connection has been shown to work.
  $("#ai-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (chosen().id === "local" && !local.url) { message("Press Find local AI first.", true); return; }
    act("Testing the connection… a local model may take a few minutes.", async () => {
      const data = values();
      await request("/api/ai-settings/test", data);
      show(await request("/api/ai-settings", data));
      clearSecrets();
      message("It works! The settings are saved.");
      onChange();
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
      act("Loading…", async () => { show(await request("/api/ai-settings")); });
    },
  };
}
