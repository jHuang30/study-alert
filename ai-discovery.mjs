import { SettingsError } from "./ai-settings.mjs";

export const openCodeBase = "https://opencode.ai/inference/openai/v1";
const openCodeModels = "https://opencode.ai/inference/v1/models";

// Only these fixed addresses are probed: the usual places for AI running on the server's own computer.
export const localCandidates = [
  { name: "Ollama", provider: "ollama", baseUrl: "http://host.docker.internal:11434" },
  { name: "Ollama", provider: "ollama", baseUrl: "http://127.0.0.1:11434" },
  { name: "LM Studio", provider: "compatible", baseUrl: "http://host.docker.internal:1234/v1" },
  { name: "LM Studio", provider: "compatible", baseUrl: "http://127.0.0.1:1234/v1" },
];

const notForQuizzes = /embed|whisper|tts|dall-e|image|audio|moderation|realtime|transcribe|decision/i;

export async function listModels({ provider, baseUrl, apiKey }, { fetchImpl = fetch, timeout = 15000 } = {}) {
  const openCode = baseUrl === openCodeBase;
  const url = provider === "ollama" ? `${baseUrl}/api/tags` : openCode ? openCodeModels : `${baseUrl}/models`;
  let response;
  try {
    response = await fetchImpl(url, {
      redirect: "error", signal: AbortSignal.timeout(timeout),
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    });
  } catch { throw new SettingsError(502, "Could not connect. Check that the address is right and the AI service is running."); }
  if (response.status === 401 || response.status === 403) throw new SettingsError(502, "The service rejected this API key. Copy the key again and check your account.");
  if (!response.ok) throw new SettingsError(502, `The service could not list its models (HTTP ${response.status}). You can still type the model name.`);
  let body;
  try { body = await response.json(); } catch { throw new SettingsError(502, "That address did not answer like an AI service."); }
  let items = provider === "ollama" ? body?.models : body?.data;
  if (!Array.isArray(items)) throw new SettingsError(502, "That address did not answer like an AI service.");
  // OpenCode's free models only work inside the OpenCode app, so they are not offered here.
  if (openCode) items = items.filter((item) => !/-free$|^big-pickle$/.test(item?.id ?? "") && (!item?.api || item.api["chat-completions"]));
  const names = items.map((item) => String((provider === "ollama" ? item?.name : item?.id) ?? "").replace(/^models\//, ""))
    .filter((name) => name && name.length <= 200 && !notForQuizzes.test(name));
  return [...new Set(names)].sort().slice(0, 500);
}

export async function detectLocal(options = {}) {
  const results = await Promise.all(localCandidates.map(async (candidate) => {
    try { return { ...candidate, models: await listModels({ ...candidate, apiKey: "" }, { timeout: 3000, ...options }) }; }
    catch { return null; }
  }));
  // The same program may answer on both addresses; keep the first.
  return results.filter((item, index) => item && results.findIndex((other) => other?.name === item.name) === index);
}
