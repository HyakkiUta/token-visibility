/**
 * Kaa'sma — Token Visibility · Token HUD palette (GM only).
 * A button next to Foundry's own visibility toggle opens a palette:
 *   Token visibility: [Normal | Restricted]  + the players who may see the token.
 * Changes apply at once, to every selected token (like Foundry's own HUD buttons).
 */

import { PALETTE, flagsOf, isOwner, isRestricted, setVisibility } from "./core.mjs";

/** Token id whose palette should stay open across HUD re-renders. */
let openFor = null;

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "style") Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

/** The tokens a change applies to: the HUD's token and every other selected token of that scene. */
function targetsOf(hud) {
  const doc = hud.document;
  const docs = new Set(canvas.tokens.controlled.map((tk) => tk.document));
  docs.add(doc);
  return [...docs].filter((d) => d.parent === doc.parent);
}

const paletteOf = (hud) => hud.element?.querySelector(`.palette[data-palette="${PALETTE}"]`);
const isOpen = (hud) => paletteOf(hud)?.classList.contains("active") ?? false;

/**
 * Our palette is opened and closed by us, never through Foundry's togglePalette, so Foundry never tracks
 * it as its active palette (it may not exist yet when Foundry re-renders the HUD).
 */
function setOpen(hud, open) {
  const palette = paletteOf(hud);
  if (!palette) return;
  if (open && hud.activePalette) hud.togglePalette?.(null); // collapse Foundry's open palette
  palette.classList.toggle("active", open);
  hud.element.querySelector(".ktv-button")?.classList.toggle("active", open);
  openFor = open ? hud.document.id : null;
}

function modeButton(mode, active) {
  return el("button", {
    type: "button", class: `ktv-mode${active ? " active" : ""}`,
    "data-ktv-mode": mode, "aria-pressed": String(active)
  }, t(mode === "restricted" ? "KTV.HUD.Restricted" : "KTV.HUD.Normal"));
}

function userRow(doc, user, listed) {
  const owner = isOwner(doc, user);
  const checked = owner || listed.includes(user.id);
  const color = user.color?.css ?? String(user.color ?? "#888");
  return el("label", { class: `ktv-user${owner ? " owner" : ""}${user.active ? "" : " offline"}`, title: user.active ? null : t("KTV.HUD.Offline") },
    el("input", { type: "checkbox", "data-user-id": user.id, checked, disabled: owner }),
    el("span", { class: "ktv-swatch", style: { backgroundColor: color } }),
    el("span", { class: "ktv-name" }, user.name),
    user.character ? el("span", { class: "ktv-char" }, user.character.name) : null,
    owner ? el("span", { class: "ktv-tag" }, t("KTV.HUD.Owner")) : null
  );
}

function fill(palette, hud) {
  const doc = hud.document;
  const f = flagsOf(doc) ?? {};
  const restricted = f.restricted === true;
  const listed = Array.isArray(f.users) ? f.users : [];
  const count = targetsOf(hud).length;
  const players = game.users.filter((u) => !u.isGM).sort((a, b) => a.name.localeCompare(b.name));
  const parts = [
    el("h4", { class: "ktv-title" }, t("KTV.HUD.Title")),
    el("div", { class: "ktv-modes", role: "group" }, modeButton("normal", !restricted), modeButton("restricted", restricted)),
    el("p", { class: "ktv-hint" }, t(restricted ? "KTV.HUD.RestrictedHint" : "KTV.HUD.NormalHint")),
    restricted
      ? el("div", { class: "ktv-users scrollable" },
        players.length ? players.map((u) => userRow(doc, u, listed)) : el("p", { class: "ktv-hint" }, t("KTV.HUD.NoPlayers")))
      : null,
    count > 1 ? el("p", { class: "ktv-hint ktv-many" }, t("KTV.HUD.Several", { count })) : null
  ];
  palette.replaceChildren(...parts.filter(Boolean));
}

async function apply(palette, hud, change) {
  palette.inert = true;
  try {
    await setVisibility(targetsOf(hud), change);
  } catch (err) {
    console.error(err);
    ui.notifications.error(err.message);
  } finally {
    palette.inert = false;
    if (palette.isConnected) fill(palette, hud);
  }
}

function onRender(hud, html) {
  if (!game.user.isGM) return;
  const doc = hud.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!doc || !root) return;
  const anchor = root.querySelector('.control-icon[data-action="visibility"]');
  const column = anchor?.parentElement ?? root.querySelector(".col.right");
  if (!column) return;

  const button = el("button", {
    type: "button", class: `control-icon ktv-button${isRestricted(doc) ? " ktv-on" : ""}`,
    "data-tooltip": t("KTV.HUD.Button"), "aria-label": t("KTV.HUD.Button")
  }, el("i", { class: "fa-solid fa-user-lock", inert: true }));
  const palette = el("div", { class: "palette ktv-palette", "data-palette": PALETTE });
  if (anchor) anchor.after(button, palette);
  else column.append(button, palette);
  fill(palette, hud);

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setOpen(hud, !isOpen(hud));
  });
  // Keep the HUD form and the canvas out of the palette's events.
  for (const type of ["change", "input", "submit", "click", "dblclick", "contextmenu", "pointerdown", "wheel"]) {
    palette.addEventListener(type, (event) => event.stopPropagation());
  }
  palette.addEventListener("click", (event) => {
    const mode = event.target.closest("[data-ktv-mode]")?.dataset.ktvMode;
    if (!mode) return;
    event.preventDefault();
    const restricted = mode === "restricted";
    if (restricted !== isRestricted(doc)) apply(palette, hud, { restricted });
  });
  palette.addEventListener("change", (event) => {
    const userId = event.target.dataset?.userId;
    if (!userId) return;
    apply(palette, hud, event.target.checked ? { addUser: userId } : { removeUser: userId });
  });
  // Opening one of Foundry's palettes closes ours.
  for (const other of root.querySelectorAll('[data-action="togglePalette"]')) {
    other.addEventListener("click", () => setOpen(hud, false));
  }

  if (openFor === doc.id) setOpen(hud, true);
  else openFor = null;
}

/** Called when a token's restriction or ownership changed: refresh an open HUD for it. */
export function refreshHud(doc) {
  if (!game.user.isGM) return;
  const hud = canvas.tokens?.hud;
  if (!hud?.rendered || hud.document !== doc) return;
  const palette = paletteOf(hud);
  if (palette && !palette.inert) fill(palette, hud);
  hud.element.querySelector(".ktv-button")?.classList.toggle("ktv-on", isRestricted(doc));
}

export function registerHud() {
  Hooks.on("renderTokenHUD", onRender);
  Hooks.on("closeTokenHUD", () => { openFor = null; });
}

