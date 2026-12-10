/* EDURA Inventory desktop renderer — offline-first inventory console. */
(() => {
  "use strict";

  const api = window.inventory;
  const $ = (selector) => document.querySelector(selector);

  const iconSvg = (paths, size = 22) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

  const ICONS = {
    overview: iconSvg('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
    stock: iconSvg('<path d="M21 8 12 3 3 8v8l9 5 9-5Z"/><path d="m3 8 9 5 9-5M12 13v8"/>'),
    units: iconSvg('<path d="M4 7h16v13H4z"/><path d="M7 3h10v4H7zM8 12h8M8 16h5"/>'),
    restock: iconSvg('<path d="M12 19V5M7 10l5-5 5 5"/><path d="M5 19h14"/>'),
    issue: iconSvg('<path d="M5 12h14M13 6l6 6-6 6"/><path d="M5 6v12"/>'),
    pending: iconSvg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    history: iconSvg('<path d="M3 6h18M3 12h18M3 18h12"/><path d="M18 15l3 3-3 3"/>'),
    sync: iconSvg('<path d="M20 11a8 8 0 0 0-14-4L4 9"/><path d="M4 4v5h5"/><path d="M4 13a8 8 0 0 0 14 4l2-2"/><path d="M20 20v-5h-5"/>'),
    alert: iconSvg('<path d="M10.3 3.9 2.5 17a2 2 0 0 0 1.7 3h15.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>'),
    check: iconSvg('<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>'),
    settings: iconSvg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2 3-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-4v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1-2-3 .1-.1A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.5-1H3v-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 2-3 .1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 2 3-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.1v4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'),
  };

  const TABS = [
    ["overview", "Overview", ICONS.overview, "Inventory overview"],
    ["stock", "Stock Items", ICONS.stock, "Stock catalogue"],
    ["restock", "Restock", ICONS.restock, "Record incoming stock"],
    ["issue", "Give Out", ICONS.issue, "Issue resources to students"],
    ["pending", "Awaiting Collection", ICONS.pending, "Paid but not collected"],
    ["history", "Audit History", ICONS.history, "Staff stock audit"],
    ["settings", "Settings", ICONS.settings, "Session and term"],
    ["sync", "Sync", ICONS.sync, "Online sync"],
  ];

  const state = {
    items: [],
    purchases: [],
    movements: [],
    user: null,
    cachedEmail: "",
    hasOfflineAccess: false,
    settings: { session: "", term: "" },
    filters: { session: "", term: "", staff: "all" },
    filtersInitialized: false,
    lastSync: null,
    deviceId: "",
    tab: "overview",
    showItemForm: false,
    editId: null,
    restockId: "",
    issueId: "",
    manualItemId: "",
    online: false,
    syncing: false,
    syncResult: null,
  };

  const esc = (value) =>
    String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const money = (value) => {
    const number = Number(value || 0);
    return `₦${number.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  };
  const when = (value) => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? "—"
      : date.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  };
  const initials = (name = "") =>
    String(name)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() || "")
      .join("") || "?";

  const itemMap = () => new Map(state.items.map((item) => [item.id, item]));

  const filterIsAll = () => !state.filters.session && !state.filters.term && state.filters.staff === "all";
  function recordMatchesFilters(row) {
    const sessionOk = !state.filters.session || !row.session || row.session === state.filters.session;
    const termOk = !state.filters.term || !row.term || row.term === state.filters.term;
    const staffOk = state.filters.staff === "all" ||
      String(row.staff_email || "") === state.filters.staff ||
      String(row.staff_name || "") === state.filters.staff ||
      String(row.issued_by || "") === state.filters.staff;
    return sessionOk && termOk && staffOk;
  }
  const visibleMovements = () => state.movements.filter(recordMatchesFilters);
  const visiblePurchases = () => state.purchases.filter(recordMatchesFilters);
  const visibleItems = () => {
    const movements = visibleMovements();
    return state.items.filter((item) => {
      const sessionOk = !state.filters.session || !item.session || item.session === state.filters.session ||
        movements.some((movement) => movement.item_id === item.id);
      const termOk = !state.filters.term || !item.term || item.term === state.filters.term ||
        movements.some((movement) => movement.item_id === item.id);
      const staffOk = state.filters.staff === "all" ||
        movements.some((movement) => movement.item_id === item.id);
      return sessionOk && termOk && staffOk;
    });
  };
  const paidPurchases = () => visiblePurchases().filter((purchase) => purchase.status === "paid");
  const lowStock = () => visibleItems().filter((item) => Number(item.quantity) <= Number(item.reorder_level));
  const totalUnits = () => visibleItems().reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  function uniqueValues(values) {
    return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))].sort();
  }

  function sessionChoices() {
    const year = new Date().getFullYear();
    return uniqueValues([
      state.settings.session,
      ...state.items.map((item) => item.session),
      ...state.movements.map((movement) => movement.session),
      ...state.purchases.map((purchase) => purchase.session),
      `${year - 1}/${year}`,
      `${year}/${year + 1}`,
      `${year + 1}/${year + 2}`,
    ]);
  }

  function termChoices() {
    return uniqueValues([
      state.settings.term,
      ...state.items.map((item) => item.term),
      ...state.movements.map((movement) => movement.term),
      ...state.purchases.map((purchase) => purchase.term),
      "First Term",
      "Second Term",
      "Third Term",
      "1st Term",
      "2nd Term",
      "3rd Term",
    ]);
  }

  function staffChoices() {
    const found = new Map();
    for (const movement of state.movements) {
      const email = String(movement.staff_email || "").trim();
      const name = String(movement.staff_name || "").trim();
      const value = email || name;
      if (value && !found.has(value)) found.set(value, name && email ? `${name} (${email})` : value);
    }
    for (const purchase of state.purchases) {
      const email = String(purchase.issued_by || "").trim();
      if (email && !found.has(email)) found.set(email, email);
    }
    return [...found.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  function filterSummary() {
    return [
      `Session: ${state.filters.session || "All"}`,
      `Term: ${state.filters.term || "All"}`,
      `Staff: ${state.filters.staff === "all" ? "All" : state.filters.staff}`,
    ].join(" · ");
  }

  function currentPeriodLabel() {
    const label = [state.settings.session, state.settings.term].filter(Boolean).join(" · ");
    return label || "Not set";
  }

  function renderFilterBar() {
    if (!state.user?.email || !["overview", "stock", "restock", "issue", "pending", "history"].includes(state.tab)) return "";
    const sessions = sessionChoices();
    if (state.filters.session && !sessions.includes(state.filters.session)) sessions.push(state.filters.session);
    const terms = termChoices();
    if (state.filters.term && !terms.includes(state.filters.term)) terms.push(state.filters.term);
    const staff = staffChoices();
    if (state.filters.staff !== "all" && !staff.some((entry) => entry.value === state.filters.staff)) {
      staff.push({ value: state.filters.staff, label: state.filters.staff });
    }
    return `<div class="filter-bar">
      <div class="filter-group"><span>Session</span><select id="filter-session" class="input">
        <option value="">All sessions</option>
        ${sessions.map((session) => `<option value="${esc(session)}" ${state.filters.session === session ? "selected" : ""}>${esc(session)}</option>`).join("")}
      </select></div>
      <div class="filter-group"><span>Term</span><select id="filter-term" class="input">
        <option value="">All terms</option>
        ${terms.map((term) => `<option value="${esc(term)}" ${state.filters.term === term ? "selected" : ""}>${esc(term)}</option>`).join("")}
      </select></div>
      <div class="filter-group"><span>Performed by</span><select id="filter-staff" class="input">
        <option value="all">All staff</option>
        ${staff.map((entry) => `<option value="${esc(entry.value)}" ${state.filters.staff === entry.value ? "selected" : ""}>${esc(entry.label)}</option>`).join("")}
      </select></div>
      <button class="btn btn-ghost btn-sm filter-reset" type="button" data-action="reset-filters">Reset</button>
      <div class="filter-period ${state.settings.session && state.settings.term ? "" : "missing"}">
        Settings period: <strong>${esc(currentPeriodLabel())}</strong>
      </div>
    </div>`;
  }

  function toast(message, type = "") {
    const region = $("#toast-region");
    const node = document.createElement("div");
    node.className = `toast ${type}`;
    node.textContent = message;
    region.appendChild(node);
    setTimeout(() => node.remove(), 3800);
  }

  function renderConnection() {
    const node = $("#connection");
    node.className = `connection ${state.online ? "online" : "offline"}`;
    node.innerHTML = `<span class="dot"></span> ${state.online ? "Online" : "Offline"}`;
  }

  function renderSidebar() {
    const nav = $("#nav");
    nav.innerHTML = TABS.map(([key, label, icon]) => `
      <button type="button" class="nav-button ${state.tab === key ? "active" : ""}" data-tab="${key}">
        <span class="nav-icon">${icon}</span>${label}
      </button>
    `).join("");

    const user = state.user || {};
    const roleLabel = user.role === "storekeeper" ? "Store Keeper" : user.role === "developer" ? "Developer" : "Administrator";
    $("#staff-avatar").textContent = user.name ? initials(user.name) : "?";
    $("#staff-name").textContent = user.name || "Not signed in";
    $("#staff-email").textContent = user.email ? `${roleLabel} · ${user.email}` : "Sign in with your staff account";
    $("#signout-button").style.display = user.email ? "inline-flex" : "none";
    $("#device-id").textContent = state.deviceId ? `Device ${String(state.deviceId).slice(0, 8)}` : "Local device";
    $("#last-sync").textContent = state.lastSync ? `Synced ${when(state.lastSync)}` : "Never synced";
    renderConnection();
  }

  function renderHeader() {
    const entry = TABS.find(([key]) => key === state.tab) || TABS[0];
    $("#page-kicker").textContent = state.user?.email
      ? `Inventory control · ${currentPeriodLabel()}`
      : "Inventory control";
    $("#page-title").textContent = state.user?.email ? entry[3] : "Staff sign in";
    $("#sync-top").disabled = state.syncing || !state.user?.email;
    $("#sync-top").textContent = state.syncing ? "Syncing…" : "Sync now";
    $("#export-csv").disabled = !state.user?.email;
    $("#export-pdf").disabled = !state.user?.email;
  }

  function statCard(label, value, sub, icon, tone = "") {
    return `<div class="stat">
      <span class="stat-icon ${tone}">${icon}</span>
      <div><span>${label}</span><strong>${esc(value)}</strong><small>${esc(sub)}</small></div>
    </div>`;
  }

  function empty(message, strong = "Nothing here") {
    return `<div class="empty"><strong>${esc(strong)}</strong><span>${esc(message)}</span></div>`;
  }

  function cardHead(icon, title, sub = "") {
    return `<div class="card-head"><span class="head-icon">${icon}</span>${esc(title)}${sub ? `<span class="card-sub">${esc(sub)}</span>` : ""}</div>`;
  }

  function renderLogin() {
    const offlineReady = !state.online && state.hasOfflineAccess;
    return `<div class="login-wrap">
      <div class="login-card">
        <div class="login-icon"><img src="renderer/logo.png" alt="EDURA logo" /></div>
        <span class="login-kicker">EDURA Inventory</span>
        <h2>Staff sign in</h2>
        <p>Administrators, developers and staff with the <strong>Store Keeper</strong> designation can access inventory.</p>

        ${!state.online ? `<div class="login-offline ${offlineReady ? "" : "danger"}">
          ${offlineReady
            ? "You are offline. Sign in with the password you used during your last online sign-in."
            : "No internet connection. A first-time sign-in requires the internet; after that, offline sign-in is available."}
        </div>` : ""}

        <form data-form="login">
          <div class="field">
            <label for="login-email">Email address</label>
            <input class="input" id="login-email" name="email" type="email" value="${esc(state.cachedEmail || "")}" placeholder="you@edura.online" autocomplete="username" required />
          </div>
          <div class="field">
            <label for="login-password">Password</label>
            <input class="input" id="login-password" name="password" type="password" placeholder="Your password" autocomplete="current-password" required />
          </div>
          <div class="form-actions">
            <button class="btn btn-primary btn-block" type="submit">Sign in to inventory</button>
          </div>
        </form>
        <p class="login-foot">The signed-in staff identity is stamped on every restock, issue and audit entry. ${state.online ? "Connected to EDURA online." : "Offline credentials are saved after a successful online sign-in."}</p>
      </div>
    </div>`;
  }

  function renderOverview() {
    const pending = paidPurchases();
    const low = lowStock();
    return `
      <div class="stats">
        ${statCard("Stock items", visibleItems().length, "active catalogue", ICONS.stock)}
        ${statCard("Units available", totalUnits(), "across all resources", ICONS.units, "gold")}
        ${statCard("Low stock", low.length, "at or below reorder level", ICONS.alert, low.length ? "gold" : "")}
        ${statCard("Awaiting collection", pending.length, "paid, not yet issued", ICONS.pending, "gold")}
      </div>
      <div class="two-col">
        <div class="card">
          ${cardHead(ICONS.alert, "Low stock & reorder list", `${low.length} item(s)`)}
          <div class="card-body">
            ${low.length === 0 ? empty("Every item is above its reorder level.", "Stock is healthy") : `<div class="list">
              ${low.slice(0, 9).map((item) => `<div class="list-row">
                <span class="list-icon">${esc(initials(item.name))}</span>
                <div class="list-copy"><strong>${esc(item.name)}</strong><small>${esc(item.category)} · ${item.quantity} ${esc(item.unit)} left · reorder at ${item.reorder_level}</small></div>
                <button class="btn btn-soft btn-sm" type="button" data-action="restock-item" data-id="${esc(item.id)}">Restock</button>
              </div>`).join("")}
            </div>`}
          </div>
        </div>
        <div class="card">
          ${cardHead(ICONS.history, "Recent stock activity", `last ${Math.min(visibleMovements().length, 9)}`)}
          <div class="card-body">
            ${visibleMovements().length === 0 ? empty("Restocks and issues will appear here.", "No stock activity yet") : `<div class="list">
              ${visibleMovements().slice(0, 9).map((movement) => `<div class="list-row">
                <span class="list-icon ${movement.type}">${movement.type === "restock" ? "↥" : movement.type === "issue" ? "→" : "≡"}</span>
                <div class="list-copy"><strong>${movement.type === "restock" ? "Restocked" : movement.type === "issue" ? "Given out" : esc(movement.type)} · ${esc(movement.item_name)}</strong><small>${movement.quantity} unit(s) · ${esc(movement.staff_name || movement.staff_email || "Unknown staff")} · ${when(movement.created_at)}</small></div>
              </div>`).join("")}
            </div>`}
          </div>
        </div>
      </div>`;
  }

  function renderItemForm() {
    const editing = state.items.find((item) => item.id === state.editId);
    return `<div class="card">
      ${cardHead(ICONS.stock, editing ? "Edit stock item" : "Add stock item", editing ? editing.name : "New catalogue entry")}
      <div class="card-body">
        <form data-form="item">
          <input type="hidden" name="id" value="${esc(editing?.id || "")}" />
          <div class="form-grid">
            <div class="field"><label>Item name</label><input class="input" name="name" value="${esc(editing?.name || "")}" placeholder="e.g. Primary Uniform" required /></div>
            <div class="field"><label>Category</label><input class="input" name="category" value="${esc(editing?.category || "General")}" placeholder="Uniforms / Textbooks" /></div>
            <div class="field"><label>Unit</label><input class="input" name="unit" value="${esc(editing?.unit || "pcs")}" /></div>
            <div class="field"><label>Unit price (₦)</label><input class="input" name="unit_price" type="number" min="0" value="${Number(editing?.unit_price) || 0}" /></div>
            <div class="field"><label>Reorder level</label><input class="input" name="reorder_level" type="number" min="0" value="${Number(editing?.reorder_level) || 5}" /></div>
            <div class="field"><label>Payment title match</label><input class="input" name="payment_title" value="${esc(editing?.payment_title || "")}" placeholder="Defaults to item name" /></div>
            ${editing ? "" : '<div class="field"><label>Opening stock</label><input class="input" name="opening_stock" type="number" min="0" value="0" /></div>'}
            <div class="field full"><label>Description</label><input class="input" name="description" value="${esc(editing?.description || "")}" placeholder="Optional staff note" /></div>
          </div>
          <div class="form-actions">
            <button class="btn btn-ghost" type="button" data-action="close-item">Cancel</button>
            <button class="btn btn-primary" type="submit">${editing ? "Save changes" : "Add item"}</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  function renderStock() {
    const categories = [...new Set(visibleItems().map((item) => item.category).filter(Boolean))].sort();
    return `
      <div class="toolbar">
        <input id="stock-search" class="input" placeholder="Search item, category or payment title…" />
        <select id="stock-category" class="input"><option value="">All categories</option>${categories.map((category) => `<option value="${esc(category)}">${esc(category)}</option>`).join("")}</select>
        <label class="check"><input type="checkbox" id="stock-low" /> Low stock only</label>
        <button class="btn btn-primary" type="button" data-action="new-item">+ Add item</button>
      </div>
      ${state.showItemForm ? renderItemForm() : ""}
      <div class="card">
        ${cardHead(ICONS.stock, "Stock catalogue", `${visibleItems().length} items`)}
        <div class="table-wrap">
          <table>
            <thead><tr><th>Item</th><th>Category</th><th>In stock</th><th>Reorder</th><th>Unit price</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${visibleItems().length === 0 ? `<tr><td colspan="7">${empty("Add your first uniform, textbook or exercise book.", "Catalogue is empty")}</td></tr>` : visibleItems().map((item) => {
                const low = Number(item.quantity) <= Number(item.reorder_level);
                return `<tr data-name="${esc(`${item.name} ${item.category} ${item.payment_title || ""}`.toLowerCase())}" data-category="${esc(item.category || "")}" data-low="${low ? "1" : "0"}">
                  <td><div class="item-cell"><span class="item-avatar">${esc(initials(item.name))}</span><div><strong>${esc(item.name)}</strong><small>${esc(item.payment_title || "No payment title")}</small></div></div></td>
                  <td>${esc(item.category || "—")}</td>
                  <td class="num">${item.quantity} <small>${esc(item.unit || "pcs")}</small></td>
                  <td class="num">${item.reorder_level}</td>
                  <td class="num">${money(item.unit_price)}</td>
                  <td><span class="pill ${low ? "warn" : "ok"}">${low ? "Low stock" : "In stock"}</span></td>
                  <td><div class="row-actions"><button class="btn btn-soft btn-sm" type="button" data-action="restock-item" data-id="${esc(item.id)}">Restock</button><button class="btn btn-ghost btn-sm" type="button" data-action="edit-item" data-id="${esc(item.id)}">Edit</button></div></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function itemOptions(selected = "") {
    return `<option value="" ${selected ? "" : "selected"} disabled>Choose an item</option>` +
      state.items.map((item) => `<option value="${esc(item.id)}" ${selected === item.id ? "selected" : ""}>${esc(item.name)} · ${item.quantity} ${esc(item.unit)} available</option>`).join("");
  }

  function renderRestock() {
    const selected = state.items.find((item) => item.id === state.restockId);
    return `<div class="two-col">
      <div class="card">
        ${cardHead(ICONS.restock, "Record a restock")}
        <div class="card-body">
          <form data-form="restock">
            <div class="form-grid">
              <div class="field full"><label>Item</label><select class="input" name="itemId" required>${itemOptions(state.restockId)}</select></div>
              <div class="field"><label>Quantity received</label><input class="input" name="quantity" type="number" min="1" value="1" required /></div>
              <div class="field"><label>Unit cost (₦)</label><input class="input" name="unitCost" type="number" min="0" value="${Number(selected?.unit_price) || 0}" /></div>
              <div class="field full"><label>Note / supplier</label><input class="input" name="note" placeholder="e.g. September uniform delivery" /></div>
            </div>
            ${selected ? `<div class="callout"><strong>${esc(selected.name)}</strong> currently has ${selected.quantity} ${esc(selected.unit)} in stock.</div>` : ""}
            <div class="form-actions"><button class="btn btn-primary" type="submit">Save restock</button></div>
          </form>
        </div>
      </div>
      <div class="card">
        ${cardHead(ICONS.history, "Recent restocks")}
        <div class="card-body">
          ${visibleMovements().filter((movement) => movement.type === "restock").length === 0 ? empty("Completed restocks appear here.", "No restocks yet") : `<div class="list">${visibleMovements().filter((movement) => movement.type === "restock").slice(0, 9).map((movement) => `<div class="list-row"><span class="list-icon restock">↥</span><div class="list-copy"><strong>${esc(movement.item_name)}</strong><small>+${movement.quantity} units · ${esc(movement.staff_name || movement.staff_email)} · ${when(movement.created_at)}</small></div></div>`).join("")}</div>`}
        </div>
      </div>
    </div>`;
  }

  function renderIssue() {
    const selected = paidPurchases().find((purchase) => purchase.id === state.issueId);
    const selectedItem = selected ? itemMap().get(selected.item_id) : null;
    return `<div class="two-col">
      <div class="card">
        ${cardHead(ICONS.issue, "Give out a paid resource")}
        <div class="card-body">
          ${paidPurchases().length === 0 ? empty("Resource payments will appear here after the next sync.", "Nothing awaiting collection") : `<form data-form="issue">
            <div class="field"><label>Paid resource</label><select class="input" name="purchaseId" id="issue-purchase" required><option value="" ${selected ? "" : "selected"} disabled>Choose a paid resource</option>${paidPurchases().map((purchase) => {
              const item = itemMap().get(purchase.item_id);
              return `<option value="${esc(purchase.id)}" ${selected?.id === purchase.id ? "selected" : ""}>${esc(purchase.student_name)} · ${esc(item?.name || "Item")} ×${purchase.quantity} · ${esc(purchase.class || "No class")}</option>`;
            }).join("")}</select></div>
            ${selected ? `<div class="callout ${selectedItem && Number(selectedItem.quantity) < Number(selected.quantity) ? "danger" : ""}"><strong>${esc(selected.student_name)}</strong> paid for ${selected.quantity} × ${esc(selectedItem?.name || "item")}. ${selectedItem ? `${selectedItem.quantity} ${esc(selectedItem.unit)} available.` : "Item is missing from the catalogue."}</div>` : ""}
            <div class="form-grid">
              <div class="field"><label>Quantity to give out</label><input class="input" name="quantity" type="number" min="1" value="${selected?.quantity || 1}" /></div>
              <div class="field"><label>Note</label><input class="input" name="note" placeholder="Optional collection note" /></div>
            </div>
            <div class="form-actions"><button class="btn btn-primary" type="submit" ${selected ? "" : "disabled"}>Confirm hand-over</button></div>
          </form>`}
        </div>
      </div>
      <div class="card">
        ${cardHead(ICONS.history, "Manual issue", "No linked payment")}
        <div class="card-body">
          <form data-form="manual">
            <div class="field"><label>Item</label><select class="input" name="itemId" required>${itemOptions(state.manualItemId)}</select></div>
            <div class="form-grid">
              <div class="field"><label>Student name</label><input class="input" name="studentName" placeholder="Student full name" required /></div>
              <div class="field"><label>Class</label><input class="input" name="className" placeholder="e.g. Year 5" /></div>
              <div class="field"><label>Quantity</label><input class="input" name="quantity" type="number" min="1" value="1" /></div>
            </div>
            <div class="field"><label>Reason / note</label><input class="input" name="note" placeholder="Why is this being given manually?" /></div>
            <div class="form-actions"><button class="btn btn-ghost" type="submit">Record manual issue</button></div>
          </form>
        </div>
      </div>
    </div>`;
  }

  function renderPending() {
    const pending = paidPurchases();
    return `<div class="card">
      ${cardHead(ICONS.pending, "Paid but not yet collected", `${pending.length} pending`)}
      <div class="table-wrap">
        <table>
          <thead><tr><th>Student</th><th>Class</th><th>Resource</th><th>Qty</th><th>Amount paid</th><th>Stock</th><th>Action</th></tr></thead>
          <tbody>
            ${pending.length === 0 ? `<tr><td colspan="7">${empty("No outstanding paid resources. Sync to import new payments.", "All collected")}</td></tr>` : pending.map((purchase) => {
              const item = itemMap().get(purchase.item_id);
              const ready = item && Number(item.quantity) >= Number(purchase.quantity);
              return `<tr><td><strong>${esc(purchase.student_name)}</strong></td><td>${esc(purchase.class || "—")}</td><td>${esc(item?.name || "Item removed")}</td><td class="num">${purchase.quantity}</td><td class="num">${money(purchase.amount_paid)}</td><td><span class="pill ${ready ? "ok" : "warn"}">${ready ? "Ready" : "Out of stock"}</span></td><td><button class="btn btn-soft btn-sm" type="button" data-action="issue-purchase" data-id="${esc(purchase.id)}">Give out</button></td></tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function renderHistory() {
    return `<div class="card">
      ${cardHead(ICONS.history, "Staff audit & stock history", `last ${visibleMovements().length}`)}
      <div class="table-wrap">
        <table>
          <thead><tr><th>When</th><th>Action</th><th>Item</th><th>Qty</th><th>Student</th><th>Staff</th><th>Note</th></tr></thead>
          <tbody>
            ${visibleMovements().length === 0 ? `<tr><td colspan="7">${empty("Restocks, issues and adjustments appear here with the staff member who made them.", "No audit history yet")}</td></tr>` : visibleMovements().map((movement) => `<tr><td class="nowrap">${when(movement.created_at)}</td><td><span class="pill ${movement.type === "issue" ? "warn" : "ok"}">${esc(movement.type)}</span></td><td>${esc(movement.item_name)}</td><td class="num">${movement.type === "issue" ? "−" : "+"}${movement.quantity}</td><td>${esc(movement.student_name || "—")}</td><td>${esc(movement.staff_name || movement.staff_email || "—")}</td><td class="muted">${esc(movement.note || "—")}</td></tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>`;
  }

  function renderSettings() {
    const sessions = sessionChoices();
    const terms = termChoices();
    return `<div class="settings-layout">
      <div class="card">
        ${cardHead(ICONS.settings, "Session and term", "Used for every stock entry")}
        <div class="card-body">
          <p class="muted">The session and term below are stamped on every item, restock, issue and audit entry recorded on this device. They also set the default filters on the stock screens. The admin dashboard keeps its own copy in the admin Settings page.</p>
          <form data-form="settings">
            <div class="form-grid">
              <div class="field">
                <label for="settings-session">Academic session</label>
                <input class="input" id="settings-session" name="session" list="session-options" value="${esc(state.settings.session)}" placeholder="e.g. 2025/2026" required />
                <datalist id="session-options">${sessions.map((session) => `<option value="${esc(session)}"></option>`).join("")}</datalist>
              </div>
              <div class="field">
                <label for="settings-term">Term</label>
                <input class="input" id="settings-term" name="term" list="term-options" value="${esc(state.settings.term)}" placeholder="e.g. First Term" required />
                <datalist id="term-options">${terms.map((term) => `<option value="${esc(term)}"></option>`).join("")}</datalist>
              </div>
            </div>
            <div class="callout">
              Current period: <strong>${esc(currentPeriodLabel())}</strong>. Changing it updates the default filters but does not rewrite records that were already saved.
            </div>
            <div class="form-actions"><button class="btn btn-primary" type="submit">Save session and term</button></div>
          </form>
        </div>
      </div>
      <div class="card">
        ${cardHead(ICONS.check, "What this controls")}
        <div class="card-body">
          <div class="settings-list">
            <div><strong>New items</strong><span>Saved with the current session and term.</span></div>
            <div><strong>Restocks and issues</strong><span>Audit entries carry the period and the signed-in staff member.</span></div>
            <div><strong>Default filters</strong><span>Overview, stock, restock, issue, pending and audit screens open on this period.</span></div>
            <div><strong>Exports</strong><span>CSV and PDF files include the period and active staff filter.</span></div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function movementRows(rows) {
    return rows.map((movement) => [
      when(movement.created_at),
      movement.type,
      movement.item_name,
      movement.type === "issue" ? -Number(movement.quantity || 0) : Number(movement.quantity || 0),
      movement.student_name || "",
      movement.class || "",
      movement.staff_name || movement.staff_email || "",
      movement.session || "",
      movement.term || "",
      movement.note || "",
    ]);
  }

  function purchaseRows(rows) {
    return rows.map((purchase) => [
      purchase.student_name || "",
      purchase.class || "",
      itemMap().get(purchase.item_id)?.name || "Item removed",
      Number(purchase.quantity || 0),
      Number(purchase.amount_paid || 0),
      purchase.status || "",
      purchase.issued_by || "",
      purchase.session || "",
      purchase.term || "",
      when(purchase.created_at),
    ]);
  }

  function exportPayload() {
    const period = `Settings period: ${currentPeriodLabel()} · ${filterSummary()}`;
    const items = visibleItems();
    const movements = visibleMovements();
    const purchases = visiblePurchases();
    if (state.tab === "stock") {
      return {
        title: "Stock catalogue",
        filename: "edura-stock-catalogue",
        subtitle: period,
        columns: ["Item", "Category", "Payment title", "In stock", "Unit", "Reorder level", "Unit price", "Status"],
        rows: items.map((item) => [
          item.name, item.category || "", item.payment_title || "", Number(item.quantity || 0), item.unit || "",
          Number(item.reorder_level || 0), Number(item.unit_price || 0),
          Number(item.quantity) <= Number(item.reorder_level) ? "Low stock" : "In stock",
        ]),
      };
    }
    if (state.tab === "restock") {
      const rows = movements.filter((movement) => movement.type === "restock");
      return {
        title: "Restock history",
        filename: "edura-restock-history",
        subtitle: period,
        columns: ["When", "Action", "Item", "Quantity", "Student", "Class", "Staff", "Session", "Term", "Note"],
        rows: movementRows(rows),
      };
    }
    if (state.tab === "issue") {
      return {
        title: "Resource distribution",
        filename: "edura-resource-distribution",
        subtitle: period,
        columns: ["Student", "Class", "Resource", "Quantity", "Amount paid", "Status", "Issued by", "Session", "Term", "Recorded"],
        rows: purchaseRows(purchases),
      };
    }
    if (state.tab === "pending") {
      const rows = paidPurchases();
      return {
        title: "Paid but not collected",
        filename: "edura-awaiting-collection",
        subtitle: period,
        columns: ["Student", "Class", "Resource", "Quantity", "Amount paid", "Status", "Issued by", "Session", "Term", "Recorded"],
        rows: purchaseRows(rows),
      };
    }
    if (state.tab === "history") {
      return {
        title: "Staff audit and stock history",
        filename: "edura-audit-history",
        subtitle: period,
        columns: ["When", "Action", "Item", "Quantity", "Student", "Class", "Staff", "Session", "Term", "Note"],
        rows: movementRows(movements),
      };
    }
    if (state.tab === "settings") {
      return {
        title: "Inventory settings",
        filename: "edura-inventory-settings",
        subtitle: `Generated ${when(new Date().toISOString())}`,
        columns: ["Setting", "Value"],
        rows: [
          ["Academic session", state.settings.session],
          ["Term", state.settings.term],
          ["Current period", currentPeriodLabel()],
          ["Active filter", filterSummary()],
          ["Device", state.deviceId || ""],
          ["Last sync", state.lastSync ? when(state.lastSync) : "Never"],
        ],
      };
    }
    if (state.tab === "sync") {
      return {
        title: "Inventory sync summary",
        filename: "edura-sync-summary",
        subtitle: `Generated ${when(new Date().toISOString())}`,
        columns: ["Metric", "Value"],
        rows: [
          ["Connection", state.online ? "Online" : "Offline"],
          ["Last sync", state.lastSync ? when(state.lastSync) : "Never"],
          ["Device", state.deviceId || ""],
          ["Settings period", currentPeriodLabel()],
          ["Items on device", state.items.length],
          ["Movements on device", state.movements.length],
          ["Purchases on device", state.purchases.length],
          ["Last result", state.syncResult ? `${state.syncResult.pushedMovements} movements pushed; ${state.syncResult.pulledItems} items pulled; ${state.syncResult.paymentsSynced} payments matched` : "No sync this session"],
        ],
      };
    }
    return {
      title: "Inventory overview",
      filename: "edura-inventory-overview",
      subtitle: period,
      columns: ["Item", "Category", "In stock", "Unit", "Reorder level", "Unit price", "Status"],
      rows: items.map((item) => [
        item.name, item.category || "", Number(item.quantity || 0), item.unit || "",
        Number(item.reorder_level || 0), Number(item.unit_price || 0),
        Number(item.quantity) <= Number(item.reorder_level) ? "Low stock" : "In stock",
      ]),
    };
  }

  async function exportScreen(format) {
    if (!state.user?.email) return;
    try {
      const payload = exportPayload();
      const result = await api.exportData({ ...payload, format });
      if (!result.ok) throw new Error(result.error || "Export failed.");
      if (result.saved) toast(`${format.toUpperCase()} exported to ${result.filePath}`, "success");
    } catch (error) {
      toast(error.message || "Could not export this screen.", "error");
    }
  }

  function renderSync() {
    const result = state.syncResult;
    return `<div class="card sync-card">
      ${cardHead(ICONS.sync, "Online sync", state.online ? "Connected" : "Offline mode")}
      <div class="card-body">
        <p class="muted">Stock changes are saved locally first. When this machine is online, sync pushes every staff audit movement to the EDURA database and pulls the latest catalogue and paid resource collections.</p>
        <div class="sync-summary">
          <span class="sync-chip">${state.online ? "Internet available" : "Working offline"}</span>
          <span class="sync-chip">Last sync: ${state.lastSync ? when(state.lastSync) : "never"}</span>
          <span class="sync-chip">Device: ${esc(String(state.deviceId || "").slice(0, 8))}</span>
        </div>
        ${result ? `<div class="callout">Last sync: ${result.pushedItems} item(s), ${result.pushedMovements} movement(s) pushed; ${result.pulledItems} item(s), ${result.pulledPurchases} collection(s) pulled; ${result.paymentsSynced} payment(s) matched.</div>` : ""}
        <div class="form-actions"><button class="btn btn-primary" type="button" data-action="sync" ${state.syncing ? "disabled" : ""}>${state.syncing ? "Syncing…" : "Sync now"}</button></div>
      </div>
    </div>`;
  }

  function renderContent() {
    if (!state.user?.email) {
      $("#content").innerHTML = renderLogin();
      return;
    }
    const renderers = {
      overview: renderOverview,
      stock: renderStock,
      restock: renderRestock,
      issue: renderIssue,
      pending: renderPending,
      history: renderHistory,
      settings: renderSettings,
      sync: renderSync,
    };
    $("#content").innerHTML = `${renderFilterBar()}${(renderers[state.tab] || renderOverview)()}`;
    bindStockFilters();
  }

  function render() {
    renderSidebar();
    renderHeader();
    renderContent();
  }

  function bindStockFilters() {
    const search = $("#stock-search");
    const category = $("#stock-category");
    const low = $("#stock-low");
    if (!search && !category && !low) return;
    const apply = () => {
      const query = (search?.value || "").trim().toLowerCase();
      const selectedCategory = category?.value || "";
      const lowOnly = !!low?.checked;
      document.querySelectorAll("tbody tr[data-name]").forEach((row) => {
        const haystack = row.dataset.name || "";
        const rowCategory = row.dataset.category || "";
        const rowLow = row.dataset.low === "1";
        const show = (!query || haystack.includes(query)) &&
          (!selectedCategory || rowCategory === selectedCategory) &&
          (!lowOnly || rowLow);
        row.style.display = show ? "" : "none";
      });
    };
    search?.addEventListener("input", apply);
    category?.addEventListener("change", apply);
    low?.addEventListener("change", apply);
  }

  async function reload() {
    try {
      const next = await api.getState();
      const previousSettings = state.settings || { session: "", term: "" };
      state.items = next.items || [];
      state.purchases = next.purchases || [];
      state.movements = next.movements || [];
      state.user = next.user || null;
      state.cachedEmail = next.cachedEmail || "";
      state.hasOfflineAccess = !!next.hasOfflineAccess;
      state.settings = next.settings || { session: "", term: "" };
      if (!state.filtersInitialized) {
        state.filters = { session: state.settings.session, term: state.settings.term, staff: "all" };
        state.filtersInitialized = true;
      } else {
        if (state.filters.session === previousSettings.session) state.filters.session = state.settings.session;
        if (state.filters.term === previousSettings.term) state.filters.term = state.settings.term;
      }
      if (state.filters.staff !== "all" && !staffChoices().some((entry) => entry.value === state.filters.staff)) {
        state.filters.staff = "all";
      }
      state.lastSync = next.lastSync || null;
      state.deviceId = next.deviceId || "";
      if (state.restockId && !state.items.some((item) => item.id === state.restockId)) state.restockId = "";
      if (state.issueId && !paidPurchases().some((purchase) => purchase.id === state.issueId)) state.issueId = "";
      render();
    } catch (error) {
      toast(error.message || "Could not read the local store.", "error");
    }
  }

  async function refreshOnline() {
    try {
      const result = await api.online();
      state.online = !!result.online;
    } catch {
      state.online = false;
    }
    renderConnection();
    if (!state.user?.email) renderContent();
  }

  async function doSync() {
    if (state.syncing) return;
    if (!state.user?.email) { toast("Sign in before syncing inventory.", "error"); return; }
    state.syncing = true;
    renderHeader();
    const button = $(".sync-card [data-action='sync']");
    if (button) { button.disabled = true; button.textContent = "Syncing…"; }
    try {
      const result = await api.sync();
      if (!result.ok) throw new Error(result.error || "Sync failed.");
      state.syncResult = result;
      state.online = true;
      toast(`Sync complete. ${result.pushedMovements} movement(s) uploaded.`, "success");
      await reload();
      if (state.tab === "sync") renderContent();
    } catch (error) {
      state.online = false;
      toast(error.message || "Could not sync. Work is safe on this machine.", "error");
    } finally {
      state.syncing = false;
      renderHeader();
      renderContent();
    }
  }

  async function runAction(work, successMessage) {
    try {
      const result = await work();
      if (result && result.ok === false) throw new Error(result.error || "Action failed.");
      if (successMessage) toast(successMessage, "success");
      await reload();
      return result;
    } catch (error) {
      toast(error.message || "Action failed.", "error");
      return null;
    }
  }

  /* ---------------- Event wiring ---------------- */
  $("#nav").addEventListener("click", (event) => {
    const button = event.target.closest("[data-tab]");
    if (!button) return;
    state.tab = button.dataset.tab;
    state.showItemForm = false;
    render();
  });

  $("#staff-button").addEventListener("click", () => {
    if (!state.user?.email) {
      state.tab = "overview";
      render();
      return;
    }
    toast(`${state.user.name} · ${state.user.designation || state.user.role}`, "");
  });

  $("#signout-button").addEventListener("click", async () => {
    await api.logout();
    state.user = null;
    state.tab = "overview";
    render();
    toast("Signed out. Your offline sign-in remains saved on this device.", "");
  });

  $("#sync-top").addEventListener("click", doSync);
  $("#export-csv").addEventListener("click", () => exportScreen("csv"));
  $("#export-pdf").addEventListener("click", () => exportScreen("pdf"));

  $("#content").addEventListener("change", (event) => {
    if (event.target.id === "filter-session") {
      state.filters.session = event.target.value;
      renderContent();
      return;
    }
    if (event.target.id === "filter-term") {
      state.filters.term = event.target.value;
      renderContent();
      return;
    }
    if (event.target.id === "filter-staff") {
      state.filters.staff = event.target.value;
      renderContent();
      return;
    }
    if (event.target.id === "issue-purchase") {
      state.issueId = event.target.value;
      renderContent();
    }
    if (event.target.name === "itemId" && event.target.closest("form")?.dataset.form === "restock") {
      state.restockId = event.target.value;
      renderContent();
    }
    if (event.target.name === "itemId" && event.target.closest("form")?.dataset.form === "manual") {
      state.manualItemId = event.target.value;
      renderContent();
    }
  });

  $("#content").addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "new-item") {
      state.editId = null;
      state.showItemForm = true;
      renderContent();
    } else if (action === "edit-item") {
      state.editId = button.dataset.id;
      state.showItemForm = true;
      renderContent();
    } else if (action === "close-item") {
      state.showItemForm = false;
      state.editId = null;
      renderContent();
    } else if (action === "restock-item") {
      state.restockId = button.dataset.id;
      state.tab = "restock";
      render();
    } else if (action === "issue-purchase") {
      state.issueId = button.dataset.id;
      state.tab = "issue";
      render();
    } else if (action === "sync") {
      doSync();
    } else if (action === "reset-filters") {
      state.filters = { session: state.settings.session, term: state.settings.term, staff: "all" };
      renderContent();
    }
  });

  $("#content").addEventListener("submit", async (event) => {
    const form = event.target.closest("form[data-form]");
    if (!form) return;
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const kind = form.dataset.form;

    if (kind === "login") {
      try {
        const result = await api.login({ email: data.email, password: data.password });
        if (!result.ok) throw new Error(result.error || "Sign-in failed.");
        toast(result.offline ? "Offline sign-in accepted." : `Signed in as ${result.user.name}.`, "success");
        state.tab = "overview";
        await reload();
        await refreshOnline();
      } catch (error) {
        toast(error.message || "Could not sign in.", "error");
      }
      return;
    }

    if (kind === "settings") {
      try {
        const result = await api.saveSettings({ session: data.session, term: data.term });
        if (!result.ok) throw new Error(result.error || "Could not save settings.");
        state.filters = {
          ...state.filters,
          session: result.settings.session,
          term: result.settings.term,
        };
        toast(`Session ${result.settings.session} · ${result.settings.term} saved.`, "success");
        await reload();
      } catch (error) {
        toast(error.message || "Could not save settings.", "error");
      }
      return;
    }

    if (kind === "item") {
      const payload = {
        id: data.id || undefined,
        name: data.name,
        category: data.category,
        unit: data.unit,
        unit_price: data.unit_price,
        reorder_level: data.reorder_level,
        payment_title: data.payment_title,
        description: data.description,
      };
      const result = await runAction(() => api.saveItem(payload), data.id ? "Item updated." : "Item added.");
      if (!result?.ok) return;
      const opening = Number(data.opening_stock) || 0;
      if (!data.id && opening > 0 && result.item?.id) {
        const movement = await runAction(() => api.applyMovement({
          type: "restock",
          itemId: result.item.id,
          quantity: opening,
          unitCost: data.unit_price,
          note: "Opening stock",
        }), "Opening stock recorded.");
        if (!movement?.ok) return;
      }
      state.showItemForm = false;
      state.editId = null;
      await reload();
      return;
    }

    if (kind === "restock") {
      if (!data.itemId) { toast("Choose an item to restock.", "error"); return; }
      const result = await runAction(() => api.applyMovement({
        type: "restock",
        itemId: data.itemId,
        quantity: data.quantity,
        unitCost: data.unitCost,
        note: data.note,
      }), "Stock recorded.");
      if (result?.ok) { state.restockId = data.itemId; renderContent(); }
      return;
    }

    if (kind === "issue") {
      const purchase = paidPurchases().find((row) => row.id === data.purchaseId);
      if (!purchase) { toast("Choose a paid resource.", "error"); return; }
      const result = await runAction(() => api.applyMovement({
        type: "issue",
        itemId: purchase.item_id,
        quantity: data.quantity,
        note: data.note,
        purchaseId: purchase.id,
      }), `Item issued to ${purchase.student_name}.`);
      if (result?.ok) { state.issueId = ""; renderContent(); }
      return;
    }

    if (kind === "manual") {
      if (!data.itemId) { toast("Choose an item.", "error"); return; }
      await runAction(() => api.applyMovement({
        type: "issue",
        itemId: data.itemId,
        studentName: data.studentName,
        className: data.className,
        quantity: data.quantity,
        note: data.note,
      }), "Manual issue recorded.");
      state.manualItemId = data.itemId;
      renderContent();
    }
  });

  // Initial boot.
  (async () => {
    await reload();
    await refreshOnline();
    setInterval(() => refreshOnline(), 30000);
  })();
})();
