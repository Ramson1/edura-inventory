// electron/main.js — EDURA Inventory desktop shell.
const { app, BrowserWindow, ipcMain, Menu, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const db = require("./db");

let win = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: "EDURA Inventory",
    icon: path.join(__dirname, "..", "renderer", "logo.png"),
    backgroundColor: "#012465",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once("ready-to-show", () => win.show());
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, "..", "index.html"));
}

app.whenReady().then(() => {
  db.open(process.env.INVENTORY_USER_DATA || app.getPath("userData"));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

ipcMain.handle("inventory:getState", () => db.getState());
ipcMain.handle("inventory:login", async (_event, payload) => {
  try { return { ok: true, ...(await db.login(payload)) }; }
  catch (error) { return { ok: false, error: error.message, status: error.status || 0 }; }
});
ipcMain.handle("inventory:logout", () => db.logout());
ipcMain.handle("inventory:saveSettings", (_event, payload) => {
  try { return { ok: true, settings: db.saveSettings(payload) }; }
  catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle("inventory:saveItem", (_event, payload) => {
  try { return { ok: true, item: db.saveItem(payload) }; }
  catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle("inventory:applyMovement", (_event, payload) => {
  try { return { ok: true, ...db.applyMovement(payload) }; }
  catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle("inventory:sync", async () => {
  try { return { ok: true, ...(await db.sync()) }; }
  catch (error) { return { ok: false, error: error.message || String(error) }; }
});
ipcMain.handle("inventory:online", async () => ({ online: await db.checkOnline() }));

function csvCell(value) {
  const text = String(value == null ? "" : value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function exportHtml(title, subtitle, columns, rows) {
  const head = columns.map((column) => `<th>${escHtml(column)}</th>`).join("");
  const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${escHtml(cell)}</td>`).join("")}</tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; }
    body { font-family: "Segoe UI", Arial, sans-serif; color: #17233b; padding: 24px; }
    h1 { margin: 0 0 4px; color: #012465; font-size: 22px; }
    p { margin: 0 0 18px; color: #64748b; font-size: 11px; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
    th { background: #012465; color: #fff; text-align: left; padding: 7px 8px; font-size: 8px; text-transform: uppercase; letter-spacing: .04em; }
    td { padding: 6px 8px; border-bottom: 1px solid #e1e8f2; vertical-align: top; }
    tr:nth-child(even) td { background: #f6f9fd; }
    @page { size: A4 landscape; margin: 12mm; }
  </style></head><body><h1>${escHtml(title)}</h1><p>${escHtml(subtitle)}</p><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`;
}

function escHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

ipcMain.handle("inventory:export", async (_event, payload) => {
  const format = payload?.format === "pdf" ? "pdf" : "csv";
  const title = String(payload?.title || "Inventory export");
  const subtitle = String(payload?.subtitle || "");
  const columns = Array.isArray(payload?.columns) ? payload.columns : [];
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const safeName = String(payload?.filename || title).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "inventory-export";
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: `Export ${format.toUpperCase()}`,
    defaultPath: `${safeName}.${format}`,
    filters: format === "pdf" ? [{ name: "PDF", extensions: ["pdf"] }] : [{ name: "CSV", extensions: ["csv"] }],
  });
  if (canceled || !filePath) return { ok: true, saved: false };
  try {
    if (format === "csv") {
      const csv = [columns.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))].join("\r\n");
      fs.writeFileSync(filePath, `\ufeff${csv}`, "utf8");
    } else {
      const pdfWin = new BrowserWindow({
        show: false,
        webPreferences: { sandbox: true },
      });
      let tempDir = "";
      try {
        tempDir = fs.mkdtempSync(path.join(app.getPath("temp"), "edura-inventory-export-"));
        const htmlPath = path.join(tempDir, "export.html");
        fs.writeFileSync(htmlPath, exportHtml(title, subtitle, columns, rows), "utf8");
        await pdfWin.loadFile(htmlPath);
        const pdf = await pdfWin.webContents.printToPDF({ printBackground: true, landscape: true, pageSize: "A4" });
        fs.writeFileSync(filePath, pdf);
      } finally {
        try { pdfWin.destroy(); } catch { /* window may already be closed */ }
        if (tempDir) {
          try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* temp cleanup is best effort */ }
        }
      }
    }
    return { ok: true, saved: true, filePath };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
});
