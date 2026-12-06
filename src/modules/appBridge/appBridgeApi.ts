import { sqliteClient } from "../../storage";

export interface AppBridgeConfig {
  appName: string;
  endpoint: string;
  token?: string;
  enabled: boolean;
}

export interface AppBridgeResponse<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

const SETTING_KEY = "external_app_bridge_config";

export const DEFAULT_APP_BRIDGE_CONFIG: AppBridgeConfig = {
  appName: "External App",
  endpoint: "http://127.0.0.1:4545",
  enabled: false,
};

export const appBridgeApi = {
  async getConfig(): Promise<AppBridgeConfig> {
    try {
      const saved = await sqliteClient.getSetting(SETTING_KEY);
      if (saved && typeof saved === "object") {
        return { ...DEFAULT_APP_BRIDGE_CONFIG, ...(saved as Partial<AppBridgeConfig>) };
      }
    } catch {
      // ignore if storage not ready
    }
    return { ...DEFAULT_APP_BRIDGE_CONFIG };
  },

  async saveConfig(config: AppBridgeConfig): Promise<void> {
    await sqliteClient.setSetting(SETTING_KEY, config);
  },

  async ping(config?: AppBridgeConfig): Promise<AppBridgeResponse<{ status: string }>> {
    const cfg = config ?? (await this.getConfig());
    if (!cfg.enabled) return { ok: false, status: 0, error: "Bridge disabled" };
    return this.request<{ status: string }>(cfg, "/health", "GET");
  },

  async sendEvent(event: string, payload: unknown): Promise<AppBridgeResponse> {
    const cfg = await this.getConfig();
    if (!cfg.enabled) return { ok: false, status: 0, error: "Bridge disabled" };
    return this.request(cfg, "/events", "POST", { event, payload, timestamp: Date.now() });
  },

  async requestAction<T = unknown>(action: string, params: Record<string, unknown> = {}): Promise<AppBridgeResponse<T>> {
    const cfg = await this.getConfig();
    if (!cfg.enabled) return { ok: false, status: 0, error: "Bridge disabled" };
    return this.request<T>(cfg, "/actions", "POST", { action, params });
  },

  async request<T = unknown>(
    cfg: AppBridgeConfig,
    path: string,
    method: "GET" | "POST",
    body?: unknown,
  ): Promise<AppBridgeResponse<T>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (cfg.token) headers["Authorization"] = `Bearer ${cfg.token}`;
      const base = cfg.endpoint.replace(/\/+$/u, "");
      const res = await fetch(`${base}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => undefined)) as T | undefined;
      return { ok: res.ok, status: res.status, data, error: res.ok ? undefined : `HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
    } finally {
      clearTimeout(timer);
    }
  },
};
