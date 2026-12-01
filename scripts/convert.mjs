/**
 * Kaa'sma — Token Visibility · one-time conversion from Conditional Visibility.
 *
 * Conditional Visibility stores, on each token, the ids of the tokens that can NOT see it
 * (flags["conditional-visibility"].tokens). Converting makes such a token Restricted and authorizes
 * each player who, under Conditional Visibility, could see it through at least one of the tokens
 * they own or observe on that scene (with vision, not hidden, not in the list). Owners of the token
 * and the GM are always authorized. Conditional Visibility's flags are left in place.
 */

import { ID } from "./core.mjs";

const CV = "conditional-visibility";

const cvList = (doc) => {
  const list = doc.flags?.[CV]?.tokens;
  return Array.isArray(list) && list.length ? list : null;
};

/** Tokens still hidden with Conditional Visibility and not yet converted. */
export function countUnconverted() {
  let count = 0;
  let scenes = 0;
  for (const scene of game.scenes) {
    let n = 0;
    for (const doc of scene.tokens) if (cvList(doc) && !doc.flags?.[ID]) n++;
    if (n) { count += n; scenes++; }
  }
  return { count, scenes };
}

/** Planned updates, grouped by scene. */
function plan() {
  const players = game.users.filter((u) => !u.isGM);
  const out = [];
  for (const scene of game.scenes) {
    const updates = [];
    for (const doc of scene.tokens) {
      const list = cvList(doc);
      if (!list || doc.flags?.[ID]) continue;
      const blocked = new Set(list);
      const viewers = scene.tokens.filter((v) => v !== doc && !blocked.has(v.id) && v.sight?.enabled && !v.hidden);
      const users = players
        .filter((u) => !doc.actor?.testUserPermission(u, "OWNER"))
        .filter((u) => viewers.some((v) => v.actor?.testUserPermission(u, "OBSERVER")))
        .map((u) => u.id);
      updates.push({ _id: doc.id, [`flags.${ID}`]: { restricted: true, users } });
    }
    if (updates.length) out.push({ scene, updates });
  }
  return out;
}

/**
 * Convert every token hidden with Conditional Visibility.
 * @param {object} [options]
 * @param {boolean} [options.dryRun=false]  return the plan without writing anything
 * @returns {Promise<{count: number, plan: Array<{scene: string, updates: object[]}>}>}
 */
export async function convertConditionalVisibility({ dryRun = false } = {}) {
  if (!game.user.isGM) throw new Error(`${ID} | Only a Gamemaster can convert tokens.`);
  const todo = plan();
  const count = todo.reduce((n, p) => n + p.updates.length, 0);
  if (!dryRun) for (const { scene, updates } of todo) await scene.updateEmbeddedDocuments("Token", updates);
  return { count, plan: todo.map(({ scene, updates }) => ({ scene: scene.name, updates })) };
}

/** Configure Settings → "Convert its tokens". */
export class ConvertMenu extends foundry.applications.api.ApplicationV2 {
  async render() {
    const { DialogV2 } = foundry.applications.api;
    const title = game.i18n.localize("KTV.Convert.Title");
    const { count, scenes } = countUnconverted();
    if (!count) {
      DialogV2.prompt({ window: { title }, content: `<p>${game.i18n.localize("KTV.Convert.None")}</p>`, rejectClose: false });
      return this;
    }
    const ok = await DialogV2.confirm({
      window: { title },
      content: `<p>${game.i18n.format("KTV.Convert.Found", { count, scenes })}</p>`,
      yes: { label: game.i18n.localize("KTV.Convert.Button"), icon: "fa-solid fa-right-left" },
      rejectClose: false
    });
    if (ok) {
      const result = await convertConditionalVisibility();
      ui.notifications.info(game.i18n.format("KTV.Convert.Done", { count: result.count }));
    }
    return this;
  }
}
