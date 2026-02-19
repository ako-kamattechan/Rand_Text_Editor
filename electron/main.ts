import * as path from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu } from "electron";
import { AppController } from "../src/core/appController";
import type { DocumentRecord, SessionState } from "../src/core/types";

let mainWindow: BrowserWindow | null = null;
let controller: AppController | null = null;
let rolloverTimer: NodeJS.Timeout | null = null;
let isClosingWindow = false;

function getAppDataDir(): string {
  return path.join(app.getPath("appData"), "DailyLockNotepad");
}

async function createMainWindow(): Promise<void> {
  const preloadPath = path.join(__dirname, "preload.js");
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.on("close", async (event) => {
    if (isClosingWindow) {
      return;
    }

    event.preventDefault();
    isClosingWindow = true;
    try {
      await controller?.flush();
    } finally {
      mainWindow?.destroy();
    }
  });

  const appMenu = Menu.buildFromTemplate([
    {
      label: "File",
      submenu: [
        {
          label: "Command Palette",
          accelerator: "CmdOrCtrl+P",
          click: () => {
            mainWindow?.webContents.send("ui:command-palette");
          }
        },
        { type: "separator" },
        { role: "quit" }
      ]
    },
    {
      label: "View",
      submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { role: "togglefullscreen" }]
    }
  ]);
  Menu.setApplicationMenu(appMenu);

  const devServer = process.env.VITE_DEV_SERVER_URL;
  if (devServer) {
    await mainWindow.loadURL(devServer);
  } else {
    const indexPath = path.join(__dirname, "../../dist-renderer/index.html");
    await mainWindow.loadFile(indexPath);
  }
}

function assertController(): AppController {
  if (!controller) {
    throw new Error("Controller unavailable");
  }
  return controller;
}

function setupIpcHandlers(): void {
  ipcMain.handle("app:get-state", async () => assertController().getState());
  ipcMain.handle("docs:list", async () => assertController().listDocuments());
  ipcMain.handle("docs:get", async (_event, id: string) => assertController().getDocument(id));
  ipcMain.handle("docs:first", async () => assertController().getFirstDocument());
  ipcMain.handle("docs:create", async (_event, title: string) => {
    const doc = assertController().createDocument(title);
    await assertController().flush();
    return doc;
  });
  ipcMain.handle(
    "docs:stage",
    async (
      _event,
      payload: Pick<DocumentRecord, "id" | "title" | "bodyText" | "bodyTreeCacheJson">
    ) => assertController().stageDocument(payload)
  );
  ipcMain.handle(
    "docs:save",
    async (
      _event,
      payload: Pick<DocumentRecord, "id" | "title" | "bodyText" | "bodyTreeCacheJson">
    ) => assertController().saveDocument(payload)
  );
  ipcMain.handle("docs:search", async (_event, docId: string, query: string) =>
    assertController().searchWithinDocument(docId, query)
  );
  ipcMain.handle("session:get", async () => assertController().getSession());
  ipcMain.handle("session:set", async (_event, state: SessionState) =>
    assertController().setSession(state)
  );
  ipcMain.handle("docs:export", async (_event, docId: string) => {
    const targetWindow = mainWindow;
    if (!targetWindow) {
      return { ok: false };
    }

    const response = await dialog.showSaveDialog(targetWindow, {
      title: "Export plain text (unencrypted)",
      filters: [
        { name: "Text", extensions: ["txt", "md"] },
        { name: "All Files", extensions: ["*"] }
      ]
    });

    if (response.canceled || !response.filePath) {
      return { ok: false };
    }

    await assertController().exportDocument(docId, response.filePath);
    return { ok: true, path: response.filePath };
  });
  ipcMain.handle("app:flush", async () => {
    await assertController().flush();
  });
}

function setupRolloverWatcher(): void {
  rolloverTimer = setInterval(async () => {
    const runtime = controller;
    if (!runtime || !runtime.shouldRollover()) {
      return;
    }

    const targetWindow = mainWindow;
    if (targetWindow) {
      targetWindow.webContents.send("app:day-rolled");
      await dialog.showMessageBox(targetWindow, {
        type: "info",
        title: "Day changed",
        message:
          "The day boundary in America/Mexico_City has passed. The app will restart to enforce today’s lock.",
        buttons: ["Restart now"]
      });
    }

    await runtime.flush();
    if (rolloverTimer) {
      clearInterval(rolloverTimer);
      rolloverTimer = null;
    }
    app.relaunch();
    app.exit(0);
  }, 30_000);
}

async function bootstrap(): Promise<void> {
  controller = new AppController(getAppDataDir());
  await controller.initialize();
  setupIpcHandlers();
  await createMainWindow();
  setupRolloverWatcher();
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", async () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    await createMainWindow();
  }
});

app.whenReady().then(() => {
  void bootstrap();
});
