/**
 * Kaa'sma — Token Visibility
 * Choose exactly which players can see a token, regardless of the scene's vision settings.
 *
 * How it works (all event-driven, nothing runs on a timer):
 *  - Token#isVisible is answered "false" for players who are not authorized, before Foundry looks at
 *    vision, lighting or Token Vision. Everything that relies on it (rendering, hover, click, box
 *    selection, targeting, detection modes, effects bound to the token) follows.
 *  - The token gives that player no light, no darkness and no shared vision, so its position cannot
 *    be read from the lighting.
 *  - Its combatant is hidden from that player's combat tracker and combat dock.
 *  - Chat bubbles spoken by the token are not shown (nor panned to) for that player.
 */

import { ID, authorized, canSee, hiddenHere, isRestricted, setVisibility } from "./core.mjs";
import { registerHud, refreshHud } from "./hud.mjs";
import { ConvertMenu, convertConditionalVisibility, countUnconverted } from "./convert.mjs";

/* -------------------------------------------- */
/*  Wrapping (libWrapper when present)          */
/* -------------------------------------------- */

function resolve(path) {
  const parts = path.split(".");
  const prop = parts.pop();
  let obj = globalThis;
  for (const p of parts) obj = obj?.[p];
  return [obj, prop];
}

/**
 * Minimal stand-in for libWrapper "MIXED" when it is not installed: patches the prototype that defines
 * the property (so subclasses that inherit it, or override it and call super, all go through it).
 * The wrapper receives the original and calls it with wrapped.call(this) — no allocation per call.
 */
function manualWrap(path, fn) {
  const [start, prop] = resolve(path);
  let obj = start;
  while (obj && !Object.prototype.hasOwnProperty.call(obj, prop)) obj = Object.getPrototypeOf(obj);
  const desc = obj && Object.getOwnPropertyDescriptor(obj, prop);
  if (!desc) return console.warn(`${ID} | Cannot patch ${path}`);
  if (desc.get) {
    const get = desc.get;
    Object.defineProperty(obj, prop, { ...desc, get() { return fn.call(this, get); } });
  } else if (typeof desc.value === "function") {
    const orig = desc.value;
    Object.defineProperty(obj, prop, { ...desc, value(...args) { return fn.call(this, orig, ...args); } });
  }
}

function wrap(path, fn, fast = false) {
  if (globalThis.libWrapper) libWrapper.register(ID, path, fn, "MIXED", fast ? { perf_mode: "FAST" } : undefined);
  else manualWrap(path, fn);
}

/* -------------------------------------------- */
/*  Wrappers                                    */
/* -------------------------------------------- */

/** Token#isVisible — hot path (runs on every visibility refresh): one property read for Normal tokens. */
function isVisible(wrapped) {
  if (hiddenHere(this.document)) {
    this.detectionFilter = null;
    return false;
  }
  return wrapped.call(this);
}

/** Token#_isLightSource / Token#_isVisionSource — evaluated only when sources are (re)initialized. */
function noSourceWhenHidden(wrapped, ...args) {
  return hiddenHere(this.document) ? false : wrapped.call(this, ...args);
}

/** Combatant#visible — combat tracker and combat dock. */
function combatantVisible(wrapped) {
  const token = this.token;
  return token && hiddenHere(token) ? false : wrapped.call(this);
}

/* -------------------------------------------- */
/*  Canvas                                      */
/* -------------------------------------------- */

/** Objects of a token that Foundry draws outside the token itself. */
function conceal(token) {
  token._ktvConcealed = true;
  if (token.visible) token.visible = false;
  const { mesh, border, ruler, turnMarker } = token;
  if (mesh?.visible) mesh.visible = false;
  if (border?.visible) border.visible = false;
  if (ruler?.visible) ruler.visible = false;
  if (turnMarker && turnMarker.parent !== token && turnMarker.visible) turnMarker.visible = false;
}

function reveal(token) {
  token._ktvConcealed = false;
  const { mesh, ruler, turnMarker } = token;
  if (mesh) mesh.visible = token.visible;
  if (ruler && "isVisible" in ruler) {
    const v = ruler.isVisible;
    if (ruler.visible !== v) ruler.visible = v;
  }
  if (turnMarker && turnMarker.parent !== token) turnMarker.visible = true;
}

/* GM badge: a small lock on restricted tokens, sharing one geometry. */
let badgeTemplate;
function makeBadge() {
  if (!badgeTemplate || badgeTemplate.destroyed) {
    const g = (badgeTemplate = new PIXI.Graphics());
    g.lineStyle({ width: 2, color: 0xf2c46d, alpha: 1 }).beginFill(0x15131f, 0.88).drawCircle(0, 0, 15).endFill();
    g.lineStyle({ width: 2.6, color: 0xffffff, alpha: 1, cap: PIXI.LINE_CAP.ROUND })
      .moveTo(-5, -1).lineTo(-5, -4).arc(0, -4, 5, Math.PI, 2 * Math.PI).lineTo(5, -1);
    g.lineStyle(0).beginFill(0xffffff, 1).drawRoundedRect(-7.5, -2, 15, 11, 2).endFill();
    g.beginFill(0x15131f, 1).drawCircle(0, 2.6, 1.7).drawRect(-0.8, 2.6, 1.6, 3.6).endFill();
  }
  const badge = new PIXI.Graphics(badgeTemplate.geometry);
  badge.eventMode = "none";
  badge.name = `${ID}-badge`;
  return badge;
}

function updateBadge(token, show) {
  let badge = token._ktvBadge;
  if (!show) {
    if (badge && !badge.destroyed) badge.destroy();
    token._ktvBadge = undefined;
    return;
  }
  if (!badge || badge.destroyed || badge.parent !== token) badge = token._ktvBadge = token.addChild(makeBadge());
  const s = Math.max(14, Math.min(token.w, token.h) * 0.22);
  badge.scale.set(s / 32);
  badge.position.set(token.w - s * 0.3, s * 0.3);
}

function onRefreshToken(token) {
  const doc = token.document;
  const f = doc.flags[ID];
  const restricted = f?.restricted === true;
  const gm = game.user.isGM;
  if (restricted && !gm && !authorized(doc, f, game.user)) conceal(token);
  else if (token._ktvConcealed) reveal(token);
  if ((gm && restricted) || token._ktvBadge) updateBadge(token, gm && restricted);
}

/**
 * Re-evaluate tokens after their restriction, actor or ownership changed (or this user's role).
 * A GM's view never depends on restrictions, so a GM client only redraws the badge.
 */
function refreshTokens(tokens, { roleChanged = false } = {}) {
  const gm = game.user.isGM;
  let visibilityChanged = false;
  for (const token of tokens) {
    if (!token || token.destroyed) continue;
    if (!gm || roleChanged) {
      token.initializeSources?.();
      if (token.isTargeted && !canSee(token.document)) token.setTarget?.(false, { releaseOthers: false });
      visibilityChanged = true;
    }
    token.renderFlags.set({ refreshVisibility: true, refreshState: true });
  }
  if (!visibilityChanged) return;
  // Bound effects (Sequencer, Automated Animations) and detection re-check on the next vision refresh.
  canvas.perception.update({ refreshVision: true });
  const docs = new Set(tokens.map((t) => t.document));
  if (game.combat?.combatants.some((c) => docs.has(c.token))) {
    ui.combat?.render();
    if (ui.combatDock?.rendered) ui.combatDock.refresh?.();
  }
}

const restrictedOnCanvas = (filter = () => true) =>
  canvas.ready ? canvas.tokens.placeables.filter((t) => isRestricted(t) && filter(t)) : [];

function onTokenChanged(doc) {
  refreshHud(doc);
  if (doc.object && doc.parent === canvas.scene) refreshTokens([doc.object]);
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

Hooks.once("init", () => {
  game.modules.get(ID).api = { canSee, isRestricted, setVisibility, convertConditionalVisibility, countUnconverted };

  game.settings.registerMenu(ID, "convert", {
    name: "KTV.Convert.MenuName",
    label: "KTV.Convert.MenuLabel",
    hint: "KTV.Convert.MenuHint",
    icon: "fa-solid fa-right-left",
    type: ConvertMenu,
    restricted: true
  });

  registerHud();

  Hooks.on("refreshToken", onRefreshToken);

  Hooks.on("updateToken", (doc, changed) => {
    const fl = changed.flags;
    const relevant = (fl && ((ID in fl) || (`-=${ID}` in fl)))
      || ("actorId" in changed) || ("actorLink" in changed)
      || (changed.delta && ("ownership" in changed.delta));
    if (relevant) onTokenChanged(doc);
  });

  Hooks.on("updateActorDelta", (delta, changed) => {
    if (("ownership" in changed) && isRestricted(delta.parent)) onTokenChanged(delta.parent);
  });

  Hooks.on("updateActor", (actor, changed) => {
    if (!("ownership" in changed)) return;
    const tokens = restrictedOnCanvas((t) => t.actor === actor || t.document.actorId === actor.id);
    if (!tokens.length) return;
    tokens.forEach((t) => refreshHud(t.document));
    refreshTokens(tokens);
  });

  Hooks.on("deleteActor", (actor) => {
    const tokens = restrictedOnCanvas((t) => t.document.actorId === actor.id);
    if (tokens.length) refreshTokens(tokens);
  });

  Hooks.on("updateUser", (user, changed) => {
    if (!("role" in changed) || user !== game.user) return; // only this client's own role matters
    const tokens = restrictedOnCanvas();
    if (tokens.length) refreshTokens(tokens, { roleChanged: true });
  });

  // Chat bubbles would show (and pan to) the token's position.
  Hooks.on("chatBubbleHTML", (token) => (token?.document && hiddenHere(token.document) ? false : undefined));
});

Hooks.once("setup", () => {
  // Registered after every module's init so CONFIG classes are final.
  wrap("CONFIG.Token.objectClass.prototype.isVisible", isVisible, true);
  wrap("CONFIG.Token.objectClass.prototype._isLightSource", noSourceWhenHidden);
  wrap("CONFIG.Token.objectClass.prototype._isVisionSource", noSourceWhenHidden);
  wrap("CONFIG.Combatant.documentClass.prototype.visible", combatantVisible);
});

Hooks.once("ready", () => {
  if (!game.user.isGM) return;
  const { count } = countUnconverted();
  if (count) ui.notifications.info(game.i18n.format("KTV.Convert.Notice", { count }));
});
