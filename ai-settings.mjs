import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const providers = ["openai", "compatible", "ollama"];
export const openAIBase = "https://api.openai.com/v1";

export class SettingsError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Plain http is only acceptable for a key when it stays on this computer or the home network.
function isLocalHost(host) {
  return host === "localhost" || host === "[::1]" || host === "host.docker.internal" || host.endsWith(".local") ||
    /^(127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(host);
}

export function normalizeConfig({ provider, baseUrl, model, apiKey }) {
  if (!providers.includes(provider)) throw new SettingsError(400, "Choose an AI provider.");
  const name = typeof model === "string" ? model.trim() : "";
  if (!name || name.length > 200) throw new SettingsError(400, "Enter the model name.");
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (key.length > 500 || /[^\x21-\x7e]/.test(key)) throw new SettingsError(400, "The API key contains characters that are not allowed.");
  let address = openAIBase;
  if (provider !== "openai") {
    let url;
    try { url = new URL(String(baseUrl ?? "").trim()); } catch { throw new SettingsError(400, "Enter a full API address, such as https://example.com/v1."); }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new SettingsError(400, "The API address must start with http:// or https:// and contain no password, ? or #.");
    }
    if (key && url.protocol === "http:" && !isLocalHost(url.hostname)) {
      throw new SettingsError(400, "Use https:// when sending an API key to a server outside your home network.");
    }
    address = url.href.replace(/\/+$/, "");
  }
  return { provider, baseUrl: address, model: name, apiKey: key };
}

export function createAISettings({ file, env = process.env, now = Date.now } = {}) {
  let failures = 0;
  let lockedUntil = 0;

  function load() {
    let text;
    try { text = readFileSync(file, "utf8"); }
    catch (error) {
      if (error.code === "ENOENT") return null;
      throw new SettingsError(500, "The saved AI settings could not be read.");
    }
    try { return JSON.parse(text); } catch { throw new SettingsError(500, "The saved AI settings are damaged."); }
  }

  function write(value) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
    chmodSync(`${file}.tmp`, 0o600);
    renameSync(`${file}.tmp`, file);
  }

  // Optional server environment variables still work until a parent saves settings in the website.
  function fromEnvironment() {
    if (env.OLLAMA_URL) return { provider: "ollama", baseUrl: env.OLLAMA_URL.replace(/\/+$/, ""), model: env.OLLAMA_MODEL || "", apiKey: "" };
    if (env.OPENAI_API_KEY?.trim()) return { provider: "openai", baseUrl: openAIBase, model: env.OPENAI_MODEL || "gpt-5.4-mini", apiKey: env.OPENAI_API_KEY.trim() };
    return null;
  }

  const hash = (pin, salt) => scryptSync(pin, salt, 32);

  // The first save creates the parent PIN. Every later change must supply it.
  function checkPin(saved, pin) {
    if (typeof pin !== "string" || pin.length < 6 || pin.length > 64) throw new SettingsError(400, "The parent PIN must be 6–64 characters.");
    if (!saved?.pinHash) return;
    if (now() < lockedUntil) throw new SettingsError(429, "Too many wrong PIN attempts. Wait 5 minutes and try again.");
    if (timingSafeEqual(hash(pin, saved.pinSalt), Buffer.from(saved.pinHash, "hex"))) { failures = 0; return; }
    if (++failures >= 5) { failures = 0; lockedUntil = now() + 300000; }
    throw new SettingsError(403, "Wrong parent PIN.");
  }

  // Checks the PIN and fills in the stored key only when it would go to the same address as before.
  function prepare(input) {
    const saved = load();
    checkPin(saved, input.pin);
    const config = normalizeConfig(input);
    const current = saved?.config;
    if (!config.apiKey && current && current.provider === config.provider && current.baseUrl === config.baseUrl) config.apiKey = current.apiKey;
    if (config.provider === "openai" && !config.apiKey) throw new SettingsError(400, "Enter your OpenAI API key.");
    return { saved, config };
  }

  return {
    config: () => load()?.config ?? (load() ? null : fromEnvironment()),
    describe() {
      const saved = load();
      const config = saved ? saved.config : fromEnvironment();
      return {
        pinSet: Boolean(saved?.pinHash), source: saved?.config ? "website" : config ? "server" : "none",
        provider: config?.provider ?? null, model: config?.model ?? "",
        baseUrl: config?.baseUrl ?? "", hasKey: Boolean(config?.apiKey),
      };
    },
    prepare: (input) => prepare(input).config,
    authorize: (pin) => checkPin(load(), pin),
    // Like prepare, for looking up models before one has been chosen.
    connection(input) {
      const saved = load();
      checkPin(saved, input.pin);
      const config = normalizeConfig({ ...input, model: "unselected" });
      const current = saved?.config;
      if (!config.apiKey && current && current.provider === config.provider && current.baseUrl === config.baseUrl) config.apiKey = current.apiKey;
      return config;
    },
    save(input) {
      const { saved, config } = prepare(input);
      const salt = saved?.pinSalt ?? randomBytes(16).toString("hex");
      write({ pinSalt: salt, pinHash: saved?.pinHash ?? hash(input.pin, salt).toString("hex"), config });
    },
    // Disconnect: forgets the key but keeps the PIN, so a child cannot connect something else.
    remove(pin) {
      const saved = load();
      if (!saved) throw new SettingsError(404, "No settings have been saved in the website.");
      checkPin(saved, pin);
      write({ pinSalt: saved.pinSalt, pinHash: saved.pinHash, config: null });
    },
  };
}
