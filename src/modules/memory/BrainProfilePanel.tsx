import { useEffect, useState } from "react";
import { memoryApi } from "../../memory/memoryApi";
import { sqliteClient } from "../../storage";

export interface KnowledgeDomain {
  id: string;
  name: string;
  active: boolean;
  files: Array<{ name: string; kind: "doc" | "image" | "video"; summary: string }>;
}

export interface BrainProfile {
  userFacts: string;
  persona: string;
  fixedRules: string;
  domains: KnowledgeDomain[];
}

export const DEFAULT_BRAIN_PROFILE: BrainProfile = {
  userFacts: "",
  persona: "Professionale, chiaro, amichevole e diretto.",
  fixedRules: "Rispondi sempre in italiano.",
  domains: [],
};

const SETTING_KEY = "kiri_brain_profile";

export async function loadBrainProfile(): Promise<BrainProfile> {
  try {
    const saved = await sqliteClient.getSetting(SETTING_KEY);
    if (saved && typeof saved === "object") {
      return { ...DEFAULT_BRAIN_PROFILE, ...(saved as Partial<BrainProfile>) };
    }
  } catch {
    // ignore if storage not ready
  }
  return { ...DEFAULT_BRAIN_PROFILE };
}

export async function saveBrainProfile(profile: BrainProfile): Promise<void> {
  await sqliteClient.setSetting(SETTING_KEY, profile);
}

export function BrainProfilePanel({ onClose }: { onClose: () => void }) {
  const [profile, setProfile] = useState<BrainProfile>(DEFAULT_BRAIN_PROFILE);
  const [newDomain, setNewDomain] = useState("");
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    void loadBrainProfile().then(setProfile);
  }, []);

  const update = (next: BrainProfile) => {
    setProfile(next);
    void saveBrainProfile(next);
  };

  const addDomain = () => {
    const name = newDomain.trim();
    if (!name) return;
    const domain: KnowledgeDomain = {
      id: `dom-${Date.now()}`,
      name,
      active: true,
      files: [],
    };
    setNewDomain("");
    update({ ...profile, domains: [...profile.domains, domain] });
  };

  const toggleDomain = (id: string) => {
    update({
      ...profile,
      domains: profile.domains.map((d) => (d.id === id ? { ...d, active: !d.active } : d)),
    });
  };

  const removeDomain = (id: string) => {
    update({
      ...profile,
      domains: profile.domains.filter((d) => d.id !== id),
    });
  };

  const handleFileUpload = async (domainId: string, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const domain = profile.domains.find((d) => d.id === domainId);
    if (!domain) return;
    const added: KnowledgeDomain["files"] = [];
    for (const file of Array.from(fileList)) {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const kind: "doc" | "image" | "video" =
        ["png", "jpg", "jpeg", "webp", "gif"].includes(ext)
          ? "image"
          : ["mp4", "mov", "mkv", "avi", "webm"].includes(ext)
            ? "video"
            : "doc";
      let summary = "";
      if (kind === "doc") {
        const text = await file.text().catch(() => "");
        summary = text.slice(0, 4000);
        if (summary.trim()) {
          await memoryApi.save({
            scope: "long_term",
            title: `[${domain.name}] ${file.name}`,
            content: summary,
          }).catch(() => {});
        }
      } else {
        summary = `${kind.toUpperCase()}: ${file.name} (${Math.round(file.size / 1024)} KB)`;
        await memoryApi.save({
          scope: "long_term",
          title: `[${domain.name}] ${file.name}`,
          content: summary,
        }).catch(() => {});
      }
      added.push({ name: file.name, kind, summary: summary.slice(0, 140) });
    }
    update({
      ...profile,
      domains: profile.domains.map((d) =>
        d.id === domainId ? { ...d, files: [...d.files, ...added] } : d,
      ),
    });
    setStatus(`Caricati ${added.length} file in "${domain.name}"`);
  };

  return (
    <div className="module-modal-backdrop" role="dialog" aria-label="Cervello e Domini Esperto">
      <div className="module-modal" style={{ maxWidth: "760px", width: "92vw", maxHeight: "86vh", overflowY: "auto" }}>
        <div className="module-modal-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <strong>🧠 Cervello, Identità & Domini Esperto</strong>
          <button type="button" onClick={onClose} aria-label="Chiudi">×</button>
        </div>

        <div style={{ display: "grid", gap: "14px" }}>
          <section>
            <label style={{ display: "block", fontWeight: 600, marginBottom: "4px" }}>
              👤 Informazioni su di te (sempre in memoria)
            </label>
            <textarea
              rows={3}
              style={{ width: "100%" }}
              placeholder="Es: Mi chiamo Francesco, sono nato il..., lavoro su Godot e TypeScript..."
              value={profile.userFacts}
              onChange={(e) => update({ ...profile, userFacts: e.target.value })}
            />
          </section>

          <section>
            <label style={{ display: "block", fontWeight: 600, marginBottom: "4px" }}>
              🎭 Carattere e Identità di Kiri
            </label>
            <textarea
              rows={2}
              style={{ width: "100%" }}
              placeholder="Es: Esperto tecnico diretto, amichevole, spiega passo passo..."
              value={profile.persona}
              onChange={(e) => update({ ...profile, persona: e.target.value })}
            />
          </section>

          <section>
            <label style={{ display: "block", fontWeight: 600, marginBottom: "4px" }}>
              📌 Regole Fisse
            </label>
            <textarea
              rows={2}
              style={{ width: "100%" }}
              placeholder="Es: Rispondi sempre in italiano. Non inventare file o risultati..."
              value={profile.fixedRules}
              onChange={(e) => update({ ...profile, fixedRules: e.target.value })}
            />
          </section>

          <section>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
              <strong>📚 Domini Esperto (spunta per isolare le conoscenze)</strong>
            </div>
            <div style={{ display: "flex", gap: "8px", marginBottom: "10px" }}>
              <input
                type="text"
                style={{ flex: 1 }}
                placeholder="Nuovo dominio (es. Godot 4, Legale, Elettronica...)"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") addDomain(); }}
              />
              <button type="button" className="top-button" onClick={addDomain}>+ Crea Dominio</button>
            </div>
            {status ? <small style={{ display: "block", marginBottom: "8px", opacity: 0.85 }}>{status}</small> : null}
            {profile.domains.length === 0 ? (
              <small className="muted">Nessun dominio creato. Crea una sezione e carica documenti, foto o video.</small>
            ) : (
              <div style={{ display: "grid", gap: "8px" }}>
                {profile.domains.map((dom) => (
                  <div key={dom.id} style={{ border: "1px solid rgba(56, 189, 248, 0.22)", borderRadius: "8px", padding: "10px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", justifyContent: "space-between" }}>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 600, cursor: "pointer" }}>
                        <input type="checkbox" checked={dom.active} onChange={() => toggleDomain(dom.id)} />
                        <span>{dom.name}</span>
                        <small style={{ opacity: 0.7 }}>({dom.files.length} file)</small>
                      </label>
                      <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                        <label className="top-button" style={{ cursor: "pointer" }}>
                          + File / Foto / Video
                          <input
                            type="file"
                            multiple
                            style={{ display: "none" }}
                            onChange={(e) => void handleFileUpload(dom.id, e.target.files)}
                          />
                        </label>
                        <button type="button" onClick={() => removeDomain(dom.id)} title="Elimina dominio">🗑</button>
                      </div>
                    </div>
                    {dom.files.length > 0 ? (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" }}>
                        {dom.files.map((f, idx) => (
                          <small key={`${f.name}-${idx}`} style={{ padding: "2px 6px", borderRadius: "4px", background: "rgba(56,189,248,0.12)" }}>
                            {f.kind === "image" ? "🖼" : f.kind === "video" ? "🎬" : "📄"} {f.name}
                          </small>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
