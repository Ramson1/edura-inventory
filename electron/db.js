// electron/db.js — durable local inventory store.
//
// Every stock action is written here first (SQLite WAL + synchronous=FULL) and
// only later replayed to Supabase. The online schema is intentionally mirrored
// so a machine that has never seen the internet can still be provisioned from
// a synced laptop and later upload its full audit trail.

const path = require("path");
const fs = require("fs");
const { randomUUID, randomBytes, scryptSync, timingSafeEqual } = require("crypto");
const { DatabaseSync } = require("node:sqlite");
const cfg = require("./config");

let db = null;
let dbPath = "";
let activeUser = null;

function open(userDataDir) {
  fs.mkdirSync(userDataDir, { recursive: true });
  dbPath = path.join(userDataDir, "inventory.db");
  db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = FULL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sku TEXT,
      category TEXT NOT NULL DEFAULT 'General',
      unit TEXT NOT NULL DEFAULT 'pcs',
      quantity INTEGER NOT NULL DEFAULT 0,
      reorder_level INTEGER NOT NULL DEFAULT 5,
      unit_price REAL NOT NULL DEFAULT 0,
      payment_title TEXT,
      description TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at TEXT,
      session TEXT,
      term TEXT,
      synced INTEGER NOT NULL DEFAULT 1,
      remote_exists INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS items_name_idx ON items(lower(name));
    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY,
      payment_id TEXT,
      item_id TEXT NOT NULL,
      student_id TEXT,
      student_name TEXT NOT NULL DEFAULT 'Unknown student',
      class TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      amount_paid REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'paid',
      issued_by TEXT,
      issued_at TEXT,
      source TEXT NOT NULL DEFAULT 'payment',
      session TEXT,
      term TEXT,
      created_at TEXT,
      updated_at TEXT,
      synced INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS purchases_status_idx ON purchases(status, created_at DESC);
    CREATE TABLE IF NOT EXISTS movements (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL,
      type TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      student_id TEXT,
      student_name TEXT,
      class TEXT,
      purchase_id TEXT,
      staff_email TEXT NOT NULL DEFAULT '',
      staff_name TEXT NOT NULL DEFAULT '',
      note TEXT,
      session TEXT,
      term TEXT,
      created_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS movements_created_idx ON movements(created_at DESC);
    CREATE INDEX IF NOT EXISTS movements_item_idx ON movements(item_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  `);

  // Existing installs predate session/term columns; CREATE TABLE IF NOT EXISTS
  // does not add them, so migrate those databases in place.
  const ensureColumn = (table, column, definition) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((entry) => entry.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  ensureColumn("items", "session", "TEXT");
  ensureColumn("items", "term", "TEXT");
  ensureColumn("purchases", "session", "TEXT");
  ensureColumn("purchases", "term", "TEXT");
  ensureColumn("movements", "session", "TEXT");
  ensureColumn("movements", "term", "TEXT");

  if (!getMeta("device_id")) setMeta("device_id", randomUUID());
}

/* ---------------- local helpers ---------------- */
function getMeta(key) {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return row ? row.value : null;
}
function setMeta(key, value) {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
  return true;
}
function getSettings() {
  return {
    session: getMeta("inventory_session") || "",
    term: getMeta("inventory_term") || "",
  };
}
function saveSettings({ session, term }) {
  const next = {
    session: String(session || "").trim(),
    term: String(term || "").trim(),
  };
  if (!next.session || !next.term) throw new Error("Enter both the session and term.");
  setMeta("inventory_session", next.session);
  setMeta("inventory_term", next.term);
  return next;
}
function operator() {
  return activeUser
    ? { name: activeUser.name || "", email: activeUser.email || "" }
    : { name: "", email: "" };
}

function hashPassword(password, salt) {
  return scryptSync(String(password), Buffer.from(String(salt), "hex"), 64).toString("hex");
}

function cachedProfile() {
  return {
    profile: {
      name: getMeta("auth_name") || "",
      email: getMeta("auth_email") || "",
      role: getMeta("auth_role") || "",
      designation: getMeta("auth_designation") || "",
      staffId: getMeta("auth_staff_id") || "",
    },
    salt: getMeta("auth_password_salt") || "",
    hash: getMeta("auth_password_hash") || "",
  };
}

function safeHashEqual(left, right) {
  const a = Buffer.from(String(left || ""), "hex");
  const b = Buffer.from(String(right || ""), "hex");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

async function tryGet(pathname) {
  try {
    return await api(pathname);
  } catch (error) {
    if (error.status === 404) return [];
    throw error;
  }
}

async function resolveInventoryRole(user) {
  const email = String(user?.email || user?.user_metadata?.email || "").trim().toLowerCase();
  if (!email) throw new Error("The signed-in account has no email address.");

  const [adminRows, devRows, staffRows] = await Promise.all([
    tryGet("/rest/v1/edura_userauth?select=email"),
    tryGet("/rest/v1/edura_devauth?select=email"),
    tryGet(`/rest/v1/edura_staff?select=id,name,email,designation,status,auth_user_id&or=(auth_user_id.eq.${encodeURIComponent(user.id)},email.eq.${encodeURIComponent(email)})`),
  ]);

  const adminEmails = (adminRows || []).map((row) => String(row.email || "").toLowerCase());
  const devEmails = (devRows || []).map((row) => String(row.email || "").toLowerCase());
  const builtInDevs = ["onyevid@gmail.com"];
  const isDevUser = builtInDevs.includes(email) || devEmails.includes(email);
  const isAdminUser = adminEmails.includes(email);
  const staff = (staffRows || []).find((row) =>
    String(row.auth_user_id || "") === String(user.id || "") ||
    String(row.email || "").toLowerCase() === email
  );
  const designation = String(staff?.designation || "").trim();
  const status = String(staff?.status || "").trim();
  const isStoreKeeper = !!staff &&
    /store\s*keeper/i.test(designation) &&
    (status === "" || /^active$/i.test(status) || status === "1");

  const role = isDevUser ? "developer" : isAdminUser ? "administrator" : isStoreKeeper ? "storekeeper" : "";
  if (!role) {
    const error = new Error("Only administrators, developers and staff with the Store Keeper designation can use the inventory app.");
    error.status = 403;
    throw error;
  }

  return {
    id: user.id,
    name: staff?.name || user.user_metadata?.full_name || email,
    email,
    role,
    designation: designation || (role === "storekeeper" ? "Store Keeper" : role),
    staffId: staff?.id || "",
  };
}

async function login({ email, password }) {
  const mail = String(email || "").trim().toLowerCase();
  const pass = String(password || "");
  if (!mail || !pass) throw new Error("Enter your email and password.");

  try {
    const session = await api("/auth/v1/token?grant_type=password", {
      method: "POST",
      body: JSON.stringify({ email: mail, password: pass }),
    });
    const profile = await resolveInventoryRole(session?.user || { email: mail });
    const salt = randomBytes(16).toString("hex");
    const hash = hashPassword(pass, salt);
    setMeta("auth_name", profile.name);
    setMeta("auth_email", profile.email);
    setMeta("auth_role", profile.role);
    setMeta("auth_designation", profile.designation);
    setMeta("auth_staff_id", profile.staffId || "");
    setMeta("auth_password_salt", salt);
    setMeta("auth_password_hash", hash);
    setMeta("auth_cached_at", new Date().toISOString());
    setMeta("auth_last_login_at", new Date().toISOString());
    activeUser = profile;
    return { ok: true, user: profile, offline: false, cachedEmail: mail };
  } catch (error) {
    // A 4xx means the server answered: bad password, revoked role, or a denied
    // account. Only network/5xx failures fall back to the encrypted local
    // password proof saved after a previous successful online sign-in.
    if (error.status && error.status < 500) throw error;

    const cached = cachedProfile();
    if (!cached.profile.email || !cached.hash || !cached.salt) {
      throw new Error("You are offline and this machine has no saved inventory login. Connect to the internet once to sign in.");
    }
    if (cached.profile.email !== mail) {
      throw new Error("This machine has no saved offline login for that email. Sign in online once with this account.");
    }
    if (!safeHashEqual(hashPassword(pass, cached.salt), cached.hash)) {
      throw new Error("Incorrect password for the saved offline account.");
    }
    activeUser = cached.profile;
    setMeta("auth_last_login_at", new Date().toISOString());
    return { ok: true, user: cached.profile, offline: true, cachedEmail: mail };
  }
}

function logout() {
  activeUser = null;
  return { ok: true };
}

function listItems() {
  return db.prepare("SELECT * FROM items ORDER BY name").all();
}
function listPurchases() {
  return db.prepare("SELECT * FROM purchases ORDER BY created_at DESC LIMIT 600").all();
}
function listMovements() {
  return db.prepare("SELECT * FROM movements ORDER BY created_at DESC LIMIT 400").all();
}
function getState() {
  return {
    items: listItems(),
    purchases: listPurchases(),
    movements: listMovements(),
    user: activeUser,
    cachedEmail: getMeta("auth_email") || "",
    hasOfflineAccess: !!(getMeta("auth_password_hash") && getMeta("auth_password_salt")),
    settings: getSettings(),
    operator: operator(),
    lastSync: getMeta("last_sync_at"),
    deviceId: getMeta("device_id"),
  };
}

function saveItem(input) {
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Item name is required.");
  const settings = getSettings();
  if (!settings.session || !settings.term) {
    throw new Error("Set the session and term in Settings before adding or editing items.");
  }
  const now = new Date().toISOString();
  const fields = {
    name,
    sku: input.sku || "",
    category: input.category || "General",
    unit: input.unit || "pcs",
    reorder_level: Math.max(0, Number(input.reorder_level) || 0),
    unit_price: Math.max(0, Number(input.unit_price) || 0),
    payment_title: input.payment_title || name,
    description: input.description || "",
    session: settings.session,
    term: settings.term,
    active: input.active === false ? 0 : 1,
    updated_by: input.updated_by || operator().email,
    updated_at: now,
  };
  let id = input.id || null;
  if (id) {
    db.prepare(`UPDATE items SET name=?, sku=?, category=?, unit=?, reorder_level=?, unit_price=?, payment_title=?, description=?, session=?, term=?, active=?, updated_by=?, updated_at=?, synced=0 WHERE id=?`)
      .run(fields.name, fields.sku, fields.category, fields.unit, fields.reorder_level, fields.unit_price, fields.payment_title, fields.description, fields.session, fields.term, fields.active, fields.updated_by, fields.updated_at, id);
  } else {
    id = randomUUID();
    db.prepare(`INSERT INTO items (id, name, sku, category, unit, quantity, reorder_level, unit_price, payment_title, description, session, term, active, updated_by, updated_at, synced, remote_exists)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`)
      .run(id, fields.name, fields.sku, fields.category, fields.unit, fields.reorder_level, fields.unit_price, fields.payment_title, fields.description, fields.session, fields.term, fields.active, fields.updated_by, fields.updated_at);
  }
  return db.prepare("SELECT * FROM items WHERE id = ?").get(id);
}

function applyMovement(input) {
  const staff = operator();
  if (!staff.email) throw new Error("Sign in with your staff account before changing stock.");
  const settings = getSettings();
  if (!settings.session || !settings.term) {
    throw new Error("Set the session and term in Settings before changing stock.");
  }
  const type = String(input.type || "");
  if (!["restock", "issue", "return", "adjustment"].includes(type)) throw new Error("Unknown movement type.");
  const item = db.prepare("SELECT * FROM items WHERE id = ?").get(input.itemId);
  if (!item) throw new Error("Item not found.");
  const quantity = Math.max(1, Number(input.quantity) || 0);
  if (type === "issue" && Number(item.quantity) < quantity) {
    throw new Error(`Only ${item.quantity} ${item.unit} of ${item.name} available. Restock first.`);
  }
  const now = new Date().toISOString();
  const id = input.id || randomUUID();
  const delta = type === "issue" ? -quantity : quantity;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`INSERT INTO movements (id, item_id, item_name, type, quantity, unit_cost, student_id, student_name, class, purchase_id, staff_email, staff_name, note, session, term, created_at, synced)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`)
      .run(id, item.id, item.name, type, quantity, Number(input.unitCost) || 0,
        input.studentId || null, input.studentName || null, input.className || null,
        input.purchaseId || null, staff.email, staff.name, input.note || "",
        settings.session, settings.term, now);
    db.prepare("UPDATE items SET quantity = quantity + ?, session = ?, term = ?, updated_at = ?, updated_by = ? WHERE id = ?")
      .run(delta, settings.session, settings.term, now, staff.email, item.id);
    if (input.purchaseId && type === "issue") {
      db.prepare("UPDATE purchases SET status = 'issued', quantity = ?, issued_by = ?, issued_at = ?, session = ?, term = ?, updated_at = ?, synced = 0 WHERE id = ?")
        .run(quantity, staff.email, now, settings.session, settings.term, now, input.purchaseId);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return {
    movement: db.prepare("SELECT * FROM movements WHERE id = ?").get(id),
    item: db.prepare("SELECT * FROM items WHERE id = ?").get(item.id),
  };
}

/* ---------------- online sync ---------------- */
const base = cfg.SUPABASE_URL.replace(/\/$/, "");
const headers = {
  apikey: cfg.SUPABASE_ANON_KEY,
  Authorization: `Bearer ${cfg.SUPABASE_ANON_KEY}`,
  "Content-Type": "application/json",
};

async function api(pathname, options = {}) {
  const response = await fetch(`${base}${pathname}`, {
    ...options,
    headers: { ...headers, ...(options.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const text = await response.text();
    let message = text;
    try {
      const parsed = JSON.parse(text);
      message = parsed.message || parsed.error_description || parsed.error || text;
    } catch { /* keep text */ }
    const error = new Error(`${response.status} ${message}`);
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

function upsertLocalItem(remote) {
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO items (id, name, sku, category, unit, quantity, reorder_level, unit_price, payment_title, description, session, term, active, updated_by, updated_at, synced, remote_exists)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, sku=excluded.sku, category=excluded.category, unit=excluded.unit,
      quantity=excluded.quantity, reorder_level=excluded.reorder_level, unit_price=excluded.unit_price,
      payment_title=excluded.payment_title, description=excluded.description,
      session=excluded.session, term=excluded.term, active=excluded.active,
      updated_by=excluded.updated_by, updated_at=excluded.updated_at, synced=1, remote_exists=1`)
    .run(remote.id, remote.name, remote.sku || "", remote.category || "General", remote.unit || "pcs",
      Number(remote.quantity) || 0, Number(remote.reorder_level) || 0, Number(remote.unit_price) || 0,
      remote.payment_title || "", remote.description || "", remote.session || "", remote.term || "",
      remote.active === false ? 0 : 1, remote.updated_by || "", remote.updated_at || now);
}

function upsertLocalPurchase(remote) {
  db.prepare(`INSERT INTO purchases (id, payment_id, item_id, student_id, student_name, class, quantity, amount_paid, status, issued_by, issued_at, source, session, term, created_at, updated_at, synced)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET item_id=excluded.item_id, student_id=excluded.student_id, student_name=excluded.student_name,
      class=excluded.class, quantity=excluded.quantity, amount_paid=excluded.amount_paid, status=excluded.status,
      issued_by=excluded.issued_by, issued_at=excluded.issued_at, source=excluded.source,
      session=excluded.session, term=excluded.term,
      created_at=excluded.created_at, updated_at=excluded.updated_at, synced=1`)
    .run(remote.id, remote.payment_id != null ? String(remote.payment_id) : null, remote.item_id,
      remote.student_id || null, remote.student_name || "Unknown student", remote.class || null,
      Number(remote.quantity) || 1, Number(remote.amount_paid) || 0, remote.status || "paid",
      remote.issued_by || null, remote.issued_at || null, remote.source || "payment",
      remote.session || "", remote.term || "",
      remote.created_at || new Date().toISOString(), remote.updated_at || new Date().toISOString());
}

async function sync() {
  if (!db) throw new Error("Inventory store is not open.");
  if (!activeUser) throw new Error("Sign in with your staff account before syncing.");
  const summary = { pushedItems: 0, pushedMovements: 0, pulledItems: 0, pulledPurchases: 0, paymentsSynced: 0 };

  // 1. Push new catalogue entries first, because movements refer to items.
  //    New items are inserted at quantity 0; stock is only ever moved by the
  //    audited movement function below. Existing item edits are PATCHed without
  //    quantity so an unsynced restock cannot be double-counted.
  const newItems = db.prepare("SELECT * FROM items WHERE synced = 0 AND remote_exists = 0").all();
  if (newItems.length) {
    const payload = newItems.map((item) => ({
      id: item.id,
      name: item.name,
      sku: item.sku || "",
      category: item.category || "General",
      unit: item.unit || "pcs",
      quantity: 0,
      reorder_level: Number(item.reorder_level) || 0,
      unit_price: Number(item.unit_price) || 0,
      payment_title: item.payment_title || item.name,
      description: item.description || "",
      session: item.session || "",
      term: item.term || "",
      active: item.active !== 0,
      created_by: item.updated_by || operator().email,
      updated_by: item.updated_by || operator().email,
      updated_at: item.updated_at || new Date().toISOString(),
    }));
    await api(`/rest/v1/${cfg.ITEMS_TABLE}?on_conflict=id`, {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify(payload),
    });
    for (const item of newItems) {
      db.prepare("UPDATE items SET synced = 1, remote_exists = 1 WHERE id = ?").run(item.id);
    }
  }

  const editedItems = db.prepare("SELECT * FROM items WHERE synced = 0 AND remote_exists = 1").all();
  for (const item of editedItems) {
    await api(`/rest/v1/${cfg.ITEMS_TABLE}?id=eq.${encodeURIComponent(item.id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        name: item.name,
        sku: item.sku || "",
        category: item.category || "General",
        unit: item.unit || "pcs",
        reorder_level: Number(item.reorder_level) || 0,
        unit_price: Number(item.unit_price) || 0,
        payment_title: item.payment_title || item.name,
        description: item.description || "",
        session: item.session || "",
        term: item.term || "",
        active: item.active !== 0,
        updated_by: item.updated_by || operator().email,
        updated_at: item.updated_at || new Date().toISOString(),
      }),
    });
    db.prepare("UPDATE items SET synced = 1 WHERE id = ?").run(item.id);
  }
  summary.pushedItems = newItems.length + editedItems.length;

  // 2. Push the audited movements. The database function updates stock and, when
  // linked, marks the resource purchase as issued — atomically on the server.
  const localMovements = db.prepare("SELECT * FROM movements WHERE synced = 0 ORDER BY created_at ASC").all();
  for (const movement of localMovements) {
    await api("/rest/v1/rpc/edura_inventory_apply_movement", {
      method: "POST",
      body: JSON.stringify({
        p_id: movement.id,
        p_item_id: movement.item_id,
        p_type: movement.type,
        p_quantity: Number(movement.quantity),
        p_student_id: movement.student_id || null,
        p_student_name: movement.student_name || null,
        p_class: movement.class || null,
        p_staff_email: movement.staff_email || operator().email,
        p_staff_name: movement.staff_name || operator().name,
        p_note: movement.note || "",
        p_unit_cost: Number(movement.unit_cost) || 0,
        p_session: movement.session || "",
        p_term: movement.term || "",
        p_purchase_id: movement.purchase_id || null,
        p_created_at: movement.created_at,
      }),
    });
    db.prepare("UPDATE movements SET synced = 1 WHERE id = ?").run(movement.id);
    summary.pushedMovements++;
  }

  // 3. Turn online resource payments into collection rows before pulling.
  try {
    const synced = await api("/rest/v1/rpc/edura_inventory_sync_payments", { method: "POST", body: "{}" });
    summary.paymentsSynced = Number(synced) || 0;
  } catch { /* migration may not be applied; pull still works */ }

  // 4. Pull the authoritative catalogue.
  const remoteItems = await api(`/rest/v1/${cfg.ITEMS_TABLE}?select=*&order=name.asc`);
  (remoteItems || []).forEach(upsertLocalItem);
  summary.pulledItems = (remoteItems || []).length;

  // 5. Pull purchases (including paid-but-not-collected rows created online).
  const remotePurchases = await api(`/rest/v1/${cfg.PURCHASES_TABLE}?select=*&order=created_at.desc&limit=600`);
  (remotePurchases || []).forEach(upsertLocalPurchase);
  summary.pulledPurchases = (remotePurchases || []).length;

  // 6. Pull recent remote movements so the local audit trail includes other
  // machines as soon as this device comes online.
  const remoteMovements = await api(`/rest/v1/${cfg.MOVEMENTS_TABLE}?select=*&order=created_at.desc&limit=400`);
  for (const movement of remoteMovements || []) {
    db.prepare(`INSERT OR IGNORE INTO movements (id, item_id, item_name, type, quantity, unit_cost, student_id, student_name, class, purchase_id, staff_email, staff_name, note, session, term, created_at, synced)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(movement.id, movement.item_id, movement.item_name, movement.type, movement.quantity,
        Number(movement.unit_cost) || 0, movement.student_id || null, movement.student_name || null,
        movement.class || null, movement.purchase_id || null, movement.staff_email || "",
        movement.staff_name || "", movement.note || "", movement.session || "", movement.term || "",
        movement.created_at);
  }

  const now = new Date().toISOString();
  setMeta("last_sync_at", now);
  return { ok: true, at: now, ...summary };
}

function checkOnline() {
  return fetch(`${base}/rest/v1/edura_settings?select=id&limit=1`, { headers, signal: AbortSignal.timeout(8000) })
    .then((res) => res.ok)
    .catch(() => false);
}

module.exports = {
  open,
  getState,
  login,
  logout,
  saveSettings,
  saveItem,
  applyMovement,
  sync,
  checkOnline,
  getMeta,
};
