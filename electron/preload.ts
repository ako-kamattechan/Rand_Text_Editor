import { contextBridge, ipcRenderer } from "electron";
import type { SavePayload } from "../src/types/global";

contextBridge.exposeInMainWorld("dailyLockApi", {
  getAppState: () => ipcRenderer.invoke("app:get-state"),
  listDocuments: () => ipcRenderer.invoke("docs:list"),
  getDocument: (id: string) => ipcRenderer.invoke("docs:get", id),
  getFirstDocument: () => ipcRenderer.invoke("docs:first"),
  createDocument: (title: string) => ipcRenderer.invoke("docs:create", title),
  stageDocument: (payload: SavePayload) => ipcRenderer.invoke("docs:stage", payload),
  saveDocument: (payload: SavePayload) => ipcRenderer.invoke("docs:save", payload),
  searchDocument: (docId: string, query: string) => ipcRenderer.invoke("docs:search", docId, query),
  getSession: () => ipcRenderer.invoke("session:get"),
  setSession: (session: { docId: string | null; cursorOffset: number }) =>
    ipcRenderer.invoke("session:set", session),
  exportDocument: (docId: string) => ipcRenderer.invoke("docs:export", docId),
  flushNow: (payload: {
    docId: string;
    title: string;
    bodyText: string;
    bodyTreeCacheJson: string;
    cursorOffset: number;
  }) => {
    void ipcRenderer.invoke("docs:save", {
      id: payload.docId,
      title: payload.title,
      bodyText: payload.bodyText,
      bodyTreeCacheJson: payload.bodyTreeCacheJson
    });
    void ipcRenderer.invoke("session:set", {
      docId: payload.docId,
      cursorOffset: payload.cursorOffset
    });
    return true;
  },
  onDayRollover: (listener: () => void) => {
    const wrapped = () => listener();
    ipcRenderer.on("app:day-rolled", wrapped);
    return () => ipcRenderer.removeListener("app:day-rolled", wrapped);
  },
  onCommandPalette: (listener: () => void) => {
    const wrapped = () => listener();
    ipcRenderer.on("ui:command-palette", wrapped);
    return () => ipcRenderer.removeListener("ui:command-palette", wrapped);
  }
});
