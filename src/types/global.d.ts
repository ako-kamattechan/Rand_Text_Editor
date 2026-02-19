import type { AppState, DocumentRecord, DocumentSummary, SessionState } from "../core/types";

export interface SavePayload {
  id: string;
  title: string;
  bodyText: string;
  bodyTreeCacheJson: string;
}

export interface DailyLockApi {
  getAppState(): Promise<AppState>;
  listDocuments(): Promise<DocumentSummary[]>;
  getDocument(id: string): Promise<DocumentRecord | null>;
  getFirstDocument(): Promise<DocumentRecord | null>;
  createDocument(title: string): Promise<DocumentRecord>;
  stageDocument(payload: SavePayload): Promise<DocumentRecord>;
  saveDocument(payload: SavePayload): Promise<DocumentRecord>;
  searchDocument(docId: string, query: string): Promise<number>;
  getSession(): Promise<SessionState>;
  setSession(session: SessionState): Promise<void>;
  exportDocument(docId: string): Promise<{ ok: boolean; path?: string }>;
  flushNow(payload: { docId: string; title: string; bodyText: string; bodyTreeCacheJson: string; cursorOffset: number }): boolean;
  onDayRollover(listener: () => void): () => void;
  onCommandPalette(listener: () => void): () => void;
}

declare global {
  interface Window {
    dailyLockApi: DailyLockApi;
  }
}

export {};
