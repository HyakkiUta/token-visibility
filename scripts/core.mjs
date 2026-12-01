/**
 * Kaa'sma — Token Visibility · core rules (no side effects).
 *
 * A token is "Restricted" when flags["kaasma-token-visibility"].restricted is true.
 * A restricted token can be seen only by:
 *   - Gamemasters (and Assistant GMs),
 *   - users with OWNER permission on the token's actor (its assigned ownership, never "who controls it"),
 *   - users listed in flags["kaasma-token-visibility"].users.
 * Everyone else gets Foundry's behaviour for a token that is not there.
 */

export const ID = "kaasma-token-visibility";
export const PALETTE = ID;

/** @returns {{restricted?: boolean, users?: string[]}|undefined} */
export const flagsOf = (doc) => doc?.flags?.[ID];

/** Is `user` allowed to see a token whose restriction flags are `f`? */
export function authorized(doc, f, user) {
  if (!user) return false;
  if (user.isGM) return true;
  const users = f?.users;
  if (Array.isArray(users) && users.includes(user.id)) return true;
  return doc?.actor?.testUserPermission(user, "OWNER") ?? false;
}

/** Is this an owner of the token's actor (automatically authorized)? */
export const isOwner = (doc, user) => !!user && !user.isGM && (doc?.actor?.testUserPermission(user, "OWNER") ?? false);

const asDoc = (t) => t?.document ?? t;

/** Is the token (TokenDocument or Token) set to Restricted? */
export function isRestricted(token) {
  return flagsOf(asDoc(token))?.restricted === true;
}

/** Can `user` (default: this client) see the token as far as this module is concerned? */
export function canSee(token, user = game.user) {
  const doc = asDoc(token);
  const f = flagsOf(doc);
  return !f?.restricted || authorized(doc, f, user);
}

/** Hot path: must this client hide the token? One property read when the token is Normal. */
export function hiddenHere(doc) {
  const f = doc.flags[ID];
  return f?.restricted === true && !authorized(doc, f, game.user);
}

const sameMembers = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

/**
 * Change the visibility of one or more tokens. Only tokens that actually change are written,
 * in one update per scene.
 * @param {TokenDocument|Token|Array<TokenDocument|Token>} tokens
 * @param {object} change
 * @param {boolean} [change.restricted]  Normal (false) or Restricted (true)
 * @param {string[]} [change.users]      replace the list of authorized players (user ids)
 * @param {string} [change.addUser]      authorize one more player
 * @param {string} [change.removeUser]   remove one player
 * @returns {Promise<number>} number of tokens updated
 */
export async function setVisibility(tokens, { restricted, users, addUser, removeUser } = {}) {
  if (!game.user.isGM) throw new Error(`${ID} | Only a Gamemaster can change token visibility.`);
  const byScene = new Map();
  for (const doc of [tokens].flat().map(asDoc)) {
    const scene = doc?.parent;
    if (!scene || !doc.id) continue;
    const f = flagsOf(doc) ?? {};
    const update = { _id: doc.id };
    let dirty = false;
    if (typeof restricted === "boolean" && (f.restricted === true) !== restricted) {
      update[`flags.${ID}.restricted`] = restricted;
      dirty = true;
    }
    const before = Array.isArray(f.users) ? f.users : [];
    let after = Array.isArray(users) ? [...new Set(users.filter((id) => typeof id === "string"))] : before;
    if (addUser && !after.includes(addUser)) after = [...after, addUser];
    if (removeUser && after.includes(removeUser)) after = after.filter((id) => id !== removeUser);
    if (!sameMembers(after, before)) {
      update[`flags.${ID}.users`] = after;
      dirty = true;
    }
    if (!dirty) continue;
    if (!byScene.has(scene)) byScene.set(scene, []);
    byScene.get(scene).push(update);
  }
  let count = 0;
  for (const [scene, updates] of byScene) {
    await scene.updateEmbeddedDocuments("Token", updates);
    count += updates.length;
  }
  return count;
}
