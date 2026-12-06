import { useEffect, useRef, useState } from "react";
import { sqliteClient } from "../storage";
import type { SessionRecord } from "../storage/types";
import { useModelStore } from "../models/modelStore";
import { useUiStore } from "../ui/state/uiStore";
import { formatSelectionContext } from "../editor/editorStore";
import { useAgentStore } from "./agentStore";
import { ComputerControl } from "../computer/ComputerControl";
import { VoicePanel } from "../voice/VoicePanel";
import { SubagentsPanel } from "../modules/subagents/SubagentsPanel";
import { LaunchButton } from "../ui/components/LaunchButton";
import { MarkdownView } from "./MarkdownView";
import { useEditorStore } from "../editor/editorStore";
import { useWorkspaceStore } from "../project/workspaceStore";
import { workspaceApi } from "../project/workspaceApi";
import { isDesktopRuntime } from "../platform/runtime";

const displayContent = (content: ReturnType<typeof useModelStore.getState>["messages"][number]["content"]): string =>
  typeof content === "string" ? content : content?.filter((part) => part.type === "text").map((part) => part.text).join("\n") ?? "";

function useMentionSuggestions(draft: string) {
  const workspace = useWorkspaceStore((state) => state.workspace);
  const [matches, setMatches] = useState<string[]>([]);
  const mentionMatch = draft.match(/(?:^|\s)@([^\s]*)$/);
  const query = mentionMatch ? mentionMatch[1] : null;

  useEffect(() => {
    if (query === null || !workspace) {
      setMatches([]);
      return;
    }
    const fallbackPool = [
      ...(workspace.projectMap?.entryPoints ?? []),
      ...(workspace.projectMap?.configFiles ?? []),
    ];
    if (!isDesktopRuntime()) {
      const q = query.toLowerCase();
      setMatches(fallbackPool.filter((p) => p.toLowerCase().includes(q)).slice(0, 6));
      return;
    }
    let cancelled = false;
    void workspaceApi
      .search(query || ".")
      .then((results) => {
        if (!cancelled) setMatches((Array.isArray(results) ? results : fallbackPool).slice(0, 6));
      })
      .catch(() => {
        if (!cancelled) setMatches(fallbackPool.slice(0, 6));
      });
    return () => { cancelled = true; };
  }, [query, workspace]);

  return { matches, activeQuery: query };
}

function insertMention(draft: string, path: string): string {
  return draft.replace(/(^|\s)@[^\s]*$/, `$1@${path} `);
}

export function AgentPanel() {
  const agent = useAgentStore();
  const {
    messages, settings, connection, generating, usage, error,
    send, cancel, openSettings, clearError,
  } = useModelStore();
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [chatProjects, setChatProjects] = useState<string[]>([]);
  const [sessionProjectMap, setSessionProjectMap] = useState<Record<string, string>>({});
  const savedMsgIds = useRef<Set<string>>(new Set());

  const currentWorkspaceRoot = useWorkspaceStore((s) => s.workspace?.root ?? null);
  const [historyFilter, setHistoryFilter] = useState<"all" | "project">("project");
  const loadSessions = async () => {
    try {
      const list = await sqliteClient.listSessions({ limit: 50 });
      setSessions(
        historyFilter === "project" && currentWorkspaceRoot
          ? list.filter((s) => s.workspaceRoot === currentWorkspaceRoot)
          : list,
      );
    } catch {
      // ignore if db not ready
    }
  };

  const selectSession = async (id: string) => {
    try {
      const detail = await sqliteClient.getSession(id);
      setSessionId(id);
      savedMsgIds.current = new Set(detail.messages.map((m) => m.id));
      useModelStore.setState({
        messages: detail.messages.map((m) => ({
          id: m.id,
          role: m.role as "user" | "assistant" | "system",
          content: m.content,
          toolCalls: [],
        })),
      });
    } catch {
      // ignore
    }
  };

  const newSession = async () => {
    setSessionId(null);
    savedMsgIds.current.clear();
    useModelStore.setState({ messages: [] });
  };

  useEffect(() => {
    void loadSessions();
  }, [historyFilter, currentWorkspaceRoot]);

  useEffect(() => {
    void sqliteClient.getSetting("chat_projects_state").then((val) => {
      if (val && typeof val === "object") {
        const data = val as { projects?: string[]; assignments?: Record<string, string> };
        if (Array.isArray(data.projects)) setChatProjects(data.projects);
        if (data.assignments && typeof data.assignments === "object") setSessionProjectMap(data.assignments);
      }
    }).catch(() => {});
  }, []);

  const saveProjectState = (projects: string[], assignments: Record<string, string>) => {
    setChatProjects(projects);
    setSessionProjectMap(assignments);
    void sqliteClient.setSetting("chat_projects_state", { projects, assignments }).catch(() => {});
  };

  const createChatProject = () => {
    const name = window.prompt("Nome del nuovo progetto chat:");
    const clean = name?.trim();
    if (!clean || chatProjects.includes(clean)) return;
    saveProjectState([...chatProjects, clean], sessionProjectMap);
  };

  const moveSessionToProject = (sid: string, project: string) => {
    const next = { ...sessionProjectMap };
    if (!project) delete next[sid];
    else next[sid] = project;
    saveProjectState(chatProjects, next);
  };

  useEffect(() => {
    if (generating || messages.length === 0) return;
    const persist = async () => {
      let activeId = sessionId;
      if (!activeId) {
        const firstUser = messages.find((m) => m.role === "user");
        const title = typeof firstUser?.content === "string" ? firstUser.content.slice(0, 60) : "Chat session";
        const created = await sqliteClient.createSession({ title, workspaceRoot: currentWorkspaceRoot });
        activeId = created.id;
        setSessionId(activeId);
        void loadSessions();
      }
      for (const m of messages) {
        if (savedMsgIds.current.has(m.id)) continue;
        const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
        if (!text.trim()) continue;
        await sqliteClient.saveMessage(activeId, {
          role: m.role === "tool" ? "assistant" : m.role,
          content: text,
        });
        savedMsgIds.current.add(m.id);
      }
    };
    void persist();
  }, [generating, messages, sessionId]);
  const [draft, setDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const { matches } = useMentionSuggestions(draft);
  const layoutMode = useUiStore((state) => state.layoutMode);
  const toggleLayoutMode = useUiStore((state) => state.toggleLayoutMode);
  const selection = useEditorStore((state) => state.selection);
  const setSelection = useEditorStore((state) => state.setSelection);

  if (agent.mode !== "ASK") return <AgentTaskPanel />;
  const submit = () => {
    const value = draft.trim();
    if (!value) return;
    setDraft("");
    void send(`${value}${formatSelectionContext(selection)}`);
  };

  return (
    <aside className="side-panel agent-panel">
      <div className="panel-heading">
        <span>CHAT</span>
        <div className="chat-header-actions">
          <button type="button" onClick={() => newSession()} title="New chat">+ New</button>
          <button
            type="button"
            onClick={() => {
              if (!historyOpen) void loadSessions();
              setHistoryOpen((v) => !v);
            }}
            title="Session history"
          >
            History
          </button>
          <button
            type="button"
            disabled={messages.length === 0}
            title="Esporta chat in Markdown"
            onClick={() => {
              const md = messages.map((m) => `### ${m.role.toUpperCase()}\n\n${displayContent(m.content)}`).join("\n\n---\n\n");
              const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `kiri-chat-${Date.now()}.md`;
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            ⤓ .md
          </button>
          <button
            type="button"
            onClick={toggleLayoutMode}
            aria-label={layoutMode === "chat" ? "Exit fullscreen chat" : "Fullscreen chatbot"}
            title={layoutMode === "chat" ? "Torna a vista IDE (Ctrl+Shift+L)" : "Chatbot Full Screen (Ctrl+Shift+L)"}
          >
            {layoutMode === "chat" ? "⤡" : "⤢"}
          </button>
          <button type="button" onClick={openSettings} title="Model settings">•••</button>
        </div>
      </div>
      {historyOpen ? (
        <div className="session-history" role="region" aria-label="Chat history">
          <div style={{ display: "flex", gap: "6px", marginBottom: "6px", flexWrap: "wrap" }}>
            <button type="button" className={historyFilter === "project" ? "active" : undefined} onClick={() => setHistoryFilter("project")}>
              Progetto
            </button>
            <button type="button" className={historyFilter === "all" ? "active" : undefined} onClick={() => setHistoryFilter("all")}>
              Tutte
            </button>
            <button type="button" onClick={createChatProject} title="Crea cartella progetto per le chat">
              + Nuovo Progetto
            </button>
          </div>
          {sessions.length === 0 ? (
            <small className="muted">No saved sessions yet.</small>
          ) : (
            [...chatProjects, ""].map((projName) => {
              const group = sessions.filter((s) => (sessionProjectMap[s.id] ?? "") === projName);
              if (group.length === 0 && projName === "") return null;
              return (
                <div key={projName || "__unassigned"} style={{ marginBottom: "8px" }}>
                  {chatProjects.length > 0 ? (
                    <small style={{ display: "block", opacity: 0.75, marginBottom: "4px" }}>
                      {projName ? `📁 ${projName} (${group.length})` : `💬 Senza progetto (${group.length})`}
                    </small>
                  ) : null}
                  {group.map((s) => (
                    <div key={s.id} style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                      <button
                        type="button"
                        style={{ flex: 1 }}
                        className={s.id === sessionId ? "active" : undefined}
                        onClick={() => {
                          void selectSession(s.id);
                          setHistoryOpen(false);
                        }}
                      >
                        <span>{s.title || "Untitled session"}</span>
                        <small>{new Date(s.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
                      </button>
                      {chatProjects.length > 0 ? (
                        <select
                          aria-label="Sposta in progetto"
                          value={sessionProjectMap[s.id] ?? ""}
                          onChange={(e) => moveSessionToProject(s.id, e.target.value)}
                          style={{ maxWidth: "84px", fontSize: "10px" }}
                        >
                          <option value="">Nessuno</option>
                          {chatProjects.map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      ) : null}
                    </div>
                  ))}
                </div>
              );
            })
          )}
        </div>
      ) : null}
      <VoicePanel />
      {messages.length === 0 ? (
        <div className="agent-empty">
          <div className="pulse-orb" />
          <h2>{settings.model ? settings.model : "Kiri Chat"}</h2>
          <p>{settings.model ? <>Chat diretta con il modello. Usa <code>@file</code> per citare file del progetto.</> : "Configura un modello locale (.gguf) o una API esterna per iniziare."}</p>
          {!settings.model ? (
            <button type="button" className="top-button" style={{ marginTop: "8px" }} onClick={openSettings}>
              ⚙ Configura Modello
            </button>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", justifyContent: "center", marginTop: "10px" }}>
            {[
              "Spiega l'architettura del progetto",
              "Analizza questo file e trova possibili bug",
              "Scrivi i test unitari per il modulo corrente",
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                className="top-button"
                onClick={() => setDraft(prompt)}
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="chat-messages">
          {messages.map((message) => (
            <article key={message.id} className={`chat-message ${message.role}`}>
              <strong>{message.role}</strong>
              <MarkdownView text={displayContent(message.content) || (generating && message.role === "assistant" ? "…" : "")} />
              {message.toolCalls.map((call) => (
                <details key={call.id} className="tool-call">
                  <summary>Tool call: {call.function.name}</summary>
                  <pre>{JSON.stringify(call.function.arguments, null, 2)}</pre>
                  <small>Not executed</small>
                </details>
              ))}
            </article>
          ))}
        </div>
      )}
      {usage ? <div className="token-usage">Input {usage.prompt_tokens} · Output {usage.completion_tokens} · Total {usage.total_tokens}</div> : null}
      {error ? <div className="model-error" role="alert">{error}<button onClick={clearError}>×</button></div> : null}
      <div className="composer-wrap">
        {matches.length > 0 ? (
          <div className="mention-popup" role="listbox" aria-label="File mentions">
            {matches.map((path) => (
              <button key={path} type="button" onClick={() => setDraft((cur) => insertMention(cur, path))}>
                @{path}
              </button>
            ))}
          </div>
        ) : null}
        {selection ? (
          <div className="selection-context-chip" title="Kiri vede il codice evidenziato nell'editor">
            <span>📌 {selection.path.split("/").at(-1)}:{selection.startLine === selection.endLine ? `L${selection.startLine}` : `L${selection.startLine}-${selection.endLine}`}</span>
            <button type="button" onClick={() => setSelection(null)} aria-label="Clear selection context">×</button>
          </div>
        ) : null}
        <div className="composer">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            disabled={!settings.model || generating}
            placeholder={settings.model ? "Message model… (type @ to attach file)" : "Configure and select a model…"}
            aria-label="Model prompt"
          />
          {generating ? (
            <button onClick={() => void cancel()}>Cancel</button>
          ) : (
            <LaunchButton label="Send" className="gf-launch-compact" onClick={submit} disabled={!draft.trim() || connection === "connecting"} />
          )}
        </div>
      </div>
    </aside>
  );
}

function AgentTaskPanel() {
  const { mode, task, events, approval, error, start, submitUserInput, resolveApproval, pause, resume, stop, clear } = useAgentStore();
  const [goal, setGoal] = useState("");
  const { matches } = useMentionSuggestions(goal);
  const selection = useEditorStore((state) => state.selection);
  const setSelection = useEditorStore((state) => state.setSelection);
  const active = !!task && !["COMPLETED", "FAILED", "CANCELLED"].includes(task.status);
  const submit = () => {
    const value = goal.trim(); if (!value) return; setGoal("");
    const enriched = `${value}${formatSelectionContext(selection)}`;
    if (task?.status === "WAITING_USER") submitUserInput(enriched); else void start(enriched);
  };
  return (
    <aside className="side-panel agent-panel">
      <div className="panel-heading"><span>{mode} ENGINE</span>{task && !active ? <button onClick={clear}>New</button> : null}</div>
      <SubagentsPanel />
      <ComputerControl />
      <VoicePanel />
      {!task ? (
        <div className="agent-empty">
          <div className="pulse-orb" />
          <h2>Controlled autonomous loop</h2>
          <p>Set a goal. Kiri will inspect, act, observe, and verify through the registered tools.</p>
        </div>
      ) : (
        <>
          <section className="agent-task-summary">
            <small>GOAL</small>
            <strong>{task.goal}</strong>
            <span className={`agent-status ${task.status.toLowerCase()}`}>{task.status.replaceAll("_", " ")}</span>
          </section>
          <section className="agent-plan">
            <small>PLAN</small>
            {task.steps.map((step) => (
              <div key={step.id} className={step.status.toLowerCase()}>
                <span>{step.status === "DONE" ? "✓" : step.status === "RUNNING" ? "●" : "○"}</span>
                {step.title}
              </div>
            ))}
          </section>
          <section className="agent-events">
            <small>ACTIONS</small>
            {events.map((event, index) => (
              <div key={`${event.at}-${index}`}>
                <time>{new Date(event.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
                <span>{event.summary}</span>
              </div>
            ))}
          </section>
          {task.modifiedFiles.length ? (
            <section className="agent-files">
              <small>FILES CHANGED</small>
              {task.modifiedFiles.map((file) => (
                <button
                  key={file}
                  type="button"
                  className="md-file-chip"
                  onClick={() => void useEditorStore.getState().open(file)}
                  title={`Open ${file}`}
                >
                  {file}
                </button>
              ))}
            </section>
          ) : null}
          {task.finalResult ? (
            <article className="agent-result">
              <MarkdownView text={task.finalResult} />
            </article>
          ) : null}
          <div className="agent-controls">
            {task.status === "PAUSED" ? <button onClick={() => resume()}>Resume</button> : active ? <button onClick={() => pause()}>Pause</button> : null}
            {active ? <button className="danger-button" onClick={() => void stop()}>Stop</button> : null}
          </div>
        </>
      )}
      {approval ? (
        <section className="approval-card" role="alertdialog" aria-label="Agent approval">
          <strong>{approval.risk}: {approval.tool}</strong>
          <p>{approval.reason}</p>
          <pre>{JSON.stringify(approval.arguments, null, 2)}</pre>
          <div>
            <button onClick={() => resolveApproval("REJECT")}>Reject</button>
            <button className="primary-button" onClick={() => resolveApproval("APPROVE_ONCE")}>Approve once</button>
          </div>
        </section>
      ) : null}
      {error ? <div className="model-error">{error}</div> : null}
      <div className="composer-wrap">
        {matches.length > 0 ? (
          <div className="mention-popup" role="listbox" aria-label="File mentions">
            {matches.map((path) => (
              <button key={path} type="button" onClick={() => setGoal((cur) => insertMention(cur, path))}>
                @{path}
              </button>
            ))}
          </div>
        ) : null}
        {selection ? (
          <div className="selection-context-chip" title="Kiri vede il codice evidenziato nell'editor">
            <span>📌 {selection.path.split("/").at(-1)}:{selection.startLine === selection.endLine ? `L${selection.startLine}` : `L${selection.startLine}-${selection.endLine}`}</span>
            <button type="button" onClick={() => setSelection(null)} aria-label="Clear selection context">×</button>
          </div>
        ) : null}
        <div className="composer">
          <textarea
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            disabled={active && task?.status !== "WAITING_USER"}
            placeholder={task?.status === "WAITING_USER" ? "Provide the requested information…" : active ? "Agent is working…" : "Describe a goal… (type @ for files)"}
          />
          <LaunchButton
            label={task?.status === "WAITING_USER" ? "Reply" : "Start"}
            icon={task?.status === "WAITING_USER" ? "reply" : "rocket"}
            onClick={submit}
            disabled={!goal.trim() || (active && task?.status !== "WAITING_USER")}
          />
        </div>
      </div>
    </aside>
  );
}
