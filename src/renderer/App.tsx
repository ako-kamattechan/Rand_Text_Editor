import { useEffect, useMemo, useRef, useState } from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import type { AppState, DocumentSummary, TreeNode } from "../core/types";
import { AutosaveScheduler } from "../shared/autosaveScheduler";
import { parseTree, serializeTree } from "../shared/treeParser";

type Mode = "text" | "graph";

type Command = {
  id: string;
  label: string;
  run: () => void;
};

function lineToOffset(text: string, lineIndex: number): number {
  if (lineIndex <= 0) {
    return 0;
  }

  const lines = text.split(/\r?\n/);
  let offset = 0;
  for (let i = 0; i < Math.min(lineIndex, lines.length); i += 1) {
    offset += (lines[i]?.length ?? 0) + 1;
  }
  return offset;
}

function clampCursor(text: string, cursor: number): number {
  return Math.max(0, Math.min(cursor, text.length));
}

function projectionFromTree(
  text: string,
  nodes: TreeNode[],
  inverted: boolean,
  selectedNodeId: string | null
): string {
  const lines = text.split(/\r?\n/);

  if (!inverted) {
    const branchLines: string[] = [];
    const walk = (input: TreeNode[], depth: number): void => {
      for (const node of input) {
        branchLines.push(`${"  ".repeat(depth)}> ${node.title}`);
        walk(node.children, depth + 1);
      }
    };
    walk(nodes, 0);

    if (!selectedNodeId) {
      return branchLines.join("\n");
    }

    const selected = (() => {
      const stack = [...nodes];
      while (stack.length > 0) {
        const next = stack.shift();
        if (!next) {
          continue;
        }
        if (next.id === selectedNodeId) {
          return next;
        }
        stack.unshift(...next.children);
      }
      return null;
    })();

    if (!selected) {
      return branchLines.join("\n");
    }

    const bucketLines: string[] = [];
    for (const span of selected.bucket) {
      for (let i = span.lineStart; i <= span.lineEnd; i += 1) {
        bucketLines.push(lines[i] ?? "");
      }
    }

    return [...branchLines, "", "# Selected Bucket", ...bucketLines].join("\n");
  }

  const bucketPrimary: string[] = [];
  const appendBuckets = (input: TreeNode[]): void => {
    for (const node of input) {
      bucketPrimary.push(`[${node.title}]`);
      for (const span of node.bucket) {
        for (let i = span.lineStart; i <= span.lineEnd; i += 1) {
          bucketPrimary.push(lines[i] ?? "");
        }
      }
      appendBuckets(node.children);
    }
  };
  appendBuckets(nodes);

  return bucketPrimary.join("\n");
}

function TreeSection(props: {
  nodes: TreeNode[];
  expanded: Set<string>;
  onToggle: (id: string, lineStart: number) => void;
  selectedId: string | null;
}): JSX.Element {
  const { nodes, expanded, onToggle, selectedId } = props;

  return (
    <ul className="tree-list">
      {nodes.map((node) => {
        const isOpen = expanded.has(node.id);
        return (
          <li key={node.id}>
            <button
              type="button"
              className={`tree-node ${selectedId === node.id ? "selected" : ""}`}
              onClick={() => onToggle(node.id, node.lineStart)}
            >
              <span className="caret">{isOpen ? "-" : "+"}</span>
              {node.title}
            </button>
            {isOpen ? (
              <>
                {node.bucket.length > 0 ? (
                  <div className="bucket-preview">bucket: {node.bucket.length} span(s)</div>
                ) : null}
                {node.children.length > 0 ? (
                  <TreeSection
                    nodes={node.children}
                    expanded={expanded}
                    onToggle={onToggle}
                    selectedId={selectedId}
                  />
                ) : null}
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function App(): JSX.Element {
  const [appState, setAppState] = useState<AppState | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [currentDocId, setCurrentDocId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState("Untitled");
  const [docBody, setDocBody] = useState("");
  const [mode, setMode] = useState<Mode>("graph");
  const [showTree, setShowTree] = useState(true);
  const [zWrap, setZWrap] = useState(false);
  const [invertedProjection, setInvertedProjection] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHitCount, setSearchHitCount] = useState(0);
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [cursorOffset, setCursorOffset] = useState(0);

  const editorRef = useRef<ReactCodeMirrorRef | null>(null);
  const schedulerRef = useRef<AutosaveScheduler | null>(null);
  const saveDraftRef = useRef({
    id: "",
    title: "",
    bodyText: "",
    bodyTreeCacheJson: serializeTree(""),
    cursorOffset: 0
  });

  const tree = useMemo(() => parseTree(docBody), [docBody]);

  const projectionText = useMemo(
    () => projectionFromTree(docBody, tree.nodes, invertedProjection, selectedNodeId),
    [docBody, tree.nodes, invertedProjection, selectedNodeId]
  );

  const refreshDocuments = async (): Promise<void> => {
    const listed = await window.dailyLockApi.listDocuments();
    setDocuments(listed);
  };

  const loadDocument = async (docId: string, restoreCursor?: number): Promise<void> => {
    const doc = await window.dailyLockApi.getDocument(docId);
    if (!doc) {
      return;
    }

    setCurrentDocId(doc.id);
    setDocTitle(doc.title);
    setDocBody(doc.bodyText);
    setExpandedNodes(new Set());
    setSelectedNodeId(null);

    const targetOffset = clampCursor(doc.bodyText, restoreCursor ?? 0);
    setCursorOffset(targetOffset);

    queueMicrotask(() => {
      const view = editorRef.current?.view;
      if (!view) {
        return;
      }
      view.dispatch({ selection: { anchor: targetOffset } });
      view.focus();
    });

    await window.dailyLockApi.setSession({ docId: doc.id, cursorOffset: targetOffset });
  };

  const createDocument = async (): Promise<void> => {
    const created = await window.dailyLockApi.createDocument("Untitled");
    await refreshDocuments();
    await loadDocument(created.id, 0);
  };

  useEffect(() => {
    const init = async (): Promise<void> => {
      const state = await window.dailyLockApi.getAppState();
      setAppState(state);
      await refreshDocuments();
      const session = await window.dailyLockApi.getSession();

      if (session.docId) {
        const existing = await window.dailyLockApi.getDocument(session.docId);
        if (existing) {
          await loadDocument(existing.id, session.cursorOffset);
          return;
        }
      }

      const first = await window.dailyLockApi.getFirstDocument();
      if (first) {
        await loadDocument(first.id, 0);
        return;
      }

      await createDocument();
    };

    void init();

    const disposeRollover = window.dailyLockApi.onDayRollover(() => {
      alert("Day changed. Restart required to continue.");
    });
    const disposePaletteShortcut = window.dailyLockApi.onCommandPalette(() => {
      setPaletteOpen(true);
    });

    return () => {
      disposeRollover();
      disposePaletteShortcut();
    };
  }, []);

  useEffect(() => {
    schedulerRef.current?.dispose();
    schedulerRef.current = new AutosaveScheduler({
      debounceMs: 450,
      maxMs: 2000,
      flush: async () => {
        const draft = saveDraftRef.current;
        if (!draft.id) {
          return;
        }

        await window.dailyLockApi.saveDocument({
          id: draft.id,
          title: draft.title,
          bodyText: draft.bodyText,
          bodyTreeCacheJson: draft.bodyTreeCacheJson
        });

        await window.dailyLockApi.setSession({
          docId: draft.id,
          cursorOffset: draft.cursorOffset
        });

        await refreshDocuments();
      }
    });

    return () => {
      void schedulerRef.current?.flushNow();
      schedulerRef.current?.dispose();
      schedulerRef.current = null;
    };
  }, [currentDocId]);

  useEffect(() => {
    if (!currentDocId) {
      return;
    }

    const treeJson = JSON.stringify(tree);
    saveDraftRef.current = {
      id: currentDocId,
      title: docTitle,
      bodyText: docBody,
      bodyTreeCacheJson: treeJson,
      cursorOffset
    };

    void window.dailyLockApi.stageDocument({
      id: currentDocId,
      title: docTitle,
      bodyText: docBody,
      bodyTreeCacheJson: treeJson
    });
  }, [currentDocId, docTitle, docBody, tree, cursorOffset]);

  useEffect(() => {
    const handler = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
      if (event.key === "Escape") {
        setPaletteOpen(false);
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    if (!currentDocId || !searchQuery.trim()) {
      setSearchHitCount(0);
      return;
    }

    const run = async (): Promise<void> => {
      const count = await window.dailyLockApi.searchDocument(currentDocId, searchQuery);
      setSearchHitCount(count);
    };
    void run();
  }, [currentDocId, searchQuery, docBody]);

  const onEditorChange = (value: string): void => {
    setDocBody(value);
    schedulerRef.current?.markDirty();
  };

  const flushNow = async (): Promise<void> => {
    await schedulerRef.current?.flushNow();
  };

  const onTreeToggle = (nodeId: string, lineStart: number): void => {
    setSelectedNodeId(nodeId);
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });

    const view = editorRef.current?.view;
    if (!view) {
      return;
    }

    const offset = lineToOffset(docBody, lineStart);
    view.dispatch({ selection: { anchor: offset } });
    view.focus();
  };

  const exportCurrent = async (): Promise<void> => {
    if (!currentDocId) {
      return;
    }

    const confirmed = confirm(
      "Export writes plaintext outside encryption. Continue?"
    );
    if (!confirmed) {
      return;
    }

    await flushNow();
    await window.dailyLockApi.exportDocument(currentDocId);
  };

  const commands: Command[] = useMemo(() => {
    const base: Command[] = [
      {
        id: "new-doc",
        label: "Create document",
        run: () => {
          void createDocument();
          setPaletteOpen(false);
        }
      },
      {
        id: "toggle-mode",
        label: `Toggle mode (${mode === "graph" ? "Text" : "Graph"})`,
        run: () => {
          setMode((prev) => (prev === "graph" ? "text" : "graph"));
          setPaletteOpen(false);
        }
      },
      {
        id: "toggle-tree",
        label: `${showTree ? "Hide" : "Show"} tree panel`,
        run: () => {
          setShowTree((prev) => !prev);
          setPaletteOpen(false);
        }
      },
      {
        id: "toggle-zwrap",
        label: `${zWrap ? "Disable" : "Enable"} Z-Wrap`,
        run: () => {
          setZWrap((prev) => !prev);
          setPaletteOpen(false);
        }
      },
      {
        id: "toggle-invert",
        label: `${invertedProjection ? "Disable" : "Enable"} inversion`,
        run: () => {
          setInvertedProjection((prev) => !prev);
          setPaletteOpen(false);
        }
      }
    ];

    const openers = documents.map((doc) => ({
      id: `open-${doc.id}`,
      label: `Open: ${doc.title}`,
      run: () => {
        void loadDocument(doc.id, 0);
        setPaletteOpen(false);
      }
    }));

    return [...base, ...openers];
  }, [documents, mode, showTree, zWrap, invertedProjection]);

  const filteredCommands = commands.filter((command) =>
    command.label.toLowerCase().includes(paletteQuery.toLowerCase())
  );

  if (!appState) {
    return <main className="shell loading">Loading...</main>;
  }

  return (
    <main className="shell">
      <header className="topbar">
        <div className="daily-banner">
          Today&apos;s lock: <strong>{appState.activeProfile.toUpperCase()}</strong> | {appState.lockedMessage}
        </div>
        <div className="controls">
          <button type="button" onClick={() => setMode((prev) => (prev === "graph" ? "text" : "graph"))}>
            Mode: {mode}
          </button>
          <button type="button" onClick={() => setShowTree((prev) => !prev)}>
            {showTree ? "Hide Tree" : "Show Tree"}
          </button>
          <button type="button" onClick={() => setZWrap((prev) => !prev)}>
            Z-Wrap: {zWrap ? "On" : "Off"}
          </button>
          <button type="button" onClick={() => setInvertedProjection((prev) => !prev)}>
            Invert: {invertedProjection ? "On" : "Off"}
          </button>
          <button type="button" onClick={() => void exportCurrent()}>
            Export
          </button>
        </div>
      </header>

      <section className="workspace">
        <aside className="doc-list">
          <button type="button" className="new-doc" onClick={() => void createDocument()}>
            + New Doc
          </button>
          {documents.map((doc) => (
            <button
              key={doc.id}
              type="button"
              className={`doc-item ${doc.id === currentDocId ? "active" : ""}`}
              onClick={() => void loadDocument(doc.id, 0)}
            >
              <span>{doc.title}</span>
              <small>{new Date(doc.updatedAt).toLocaleTimeString()}</small>
            </button>
          ))}
        </aside>

        <section className={`editor-zone ${zWrap ? "zwrap" : ""}`}>
          <div className="editor-top">
            <input
              value={docTitle}
              onChange={(event) => {
                setDocTitle(event.target.value);
                schedulerRef.current?.markDirty();
              }}
              onBlur={() => {
                void flushNow();
              }}
            />
            <div className="search-box">
              <input
                value={searchQuery}
                placeholder="Search in current doc"
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              <span>{searchHitCount} hits</span>
            </div>
          </div>

          <div className="editor-stack">
            <div className="editor-pane">
              <CodeMirror
                ref={editorRef}
                value={docBody}
                height="100%"
                extensions={[markdown()]}
                onChange={onEditorChange}
                onBlur={() => {
                  void flushNow();
                }}
                onUpdate={(update) => {
                  if (!update.selectionSet) {
                    return;
                  }
                  const nextCursor = update.state.selection.main.head;
                  setCursorOffset(nextCursor);
                  saveDraftRef.current.cursorOffset = nextCursor;
                }}
              />
            </div>
            {zWrap ? (
              <div className="editor-pane projection">
                <CodeMirror
                  value={projectionText}
                  height="100%"
                  extensions={[markdown(), EditorView.editable.of(false)]}
                  readOnly
                />
              </div>
            ) : null}
          </div>
        </section>

        {mode === "graph" && showTree ? (
          <aside className="tree-panel">
            <h3>Tree View</h3>
            <TreeSection
              nodes={tree.nodes}
              expanded={expandedNodes}
              onToggle={onTreeToggle}
              selectedId={selectedNodeId}
            />
            {tree.misc.length > 0 ? (
              <div className="misc-info">misc spans: {tree.misc.length}</div>
            ) : null}
          </aside>
        ) : null}
      </section>

      {paletteOpen ? (
        <div className="palette-overlay" role="dialog" aria-label="Command Palette">
          <div className="palette">
            <input
              autoFocus
              value={paletteQuery}
              onChange={(event) => setPaletteQuery(event.target.value)}
              placeholder="Type a command"
            />
            <div className="palette-list">
              {filteredCommands.map((command) => (
                <button key={command.id} type="button" onClick={command.run}>
                  {command.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
