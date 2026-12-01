# Kaa'sma — Token Visibility

Choose exactly which players can see a token, whatever the scene's vision settings.

Foundry VTT v13 · any game system · no settings · [libWrapper](https://foundryvtt.com/packages/lib-wrapper) recommended (works without it).

## Use

Right-click a token → the **lock** button next to Foundry's own visibility (eye) button:

- **Normal**: Foundry's usual rules.
- **Restricted**: only the GM, the owners of the token's actor, and the players you tick can see it.
  Owners are ticked automatically and can't be unticked. Ownership is read from the actor's
  permissions, never from who is controlling the token at the moment.

Changes apply immediately for everyone, are saved on the token and survive reloads, reconnections and
scene changes. With several tokens selected, the change applies to all of them (like Foundry's own HUD
buttons). The GM sees a small lock on restricted tokens.

Authorized players see the token exactly as Foundry normally would: walls, darkness and vision still apply.
Foundry's **Hidden (GM only)** toggle is untouched and still wins.

## What an unauthorized player gets

The token behaves as if it were not there, even with Token Vision off, Global Illumination, or while
controlling other or several tokens:

- not drawn (image, nameplate, bars, effects, border, movement path, turn marker), not hoverable, not
  selectable, not targetable (an existing target is released);
- not revealed by detection modes (tremorsense, see invisibility…);
- its light, darkness and shared vision are removed for that player, so they can't give its position away;
- hidden from the combat tracker and the Carousel Combat Tracker;
- no chat bubble (and no camera pan) when it speaks in character;
- Sequencer / Automated Animations effects *attached* to it hide with it.

## Limits — please read

This is display control, not data security. Foundry sends every token on a scene (Restricted, Hidden,
or not) to every connected browser. A player who opens the developer console can still find it, the
same as with Foundry's own Hidden tokens. Also not filtered:

- chat messages that name the token (speaker, rolls, item cards) — whisper them;
- effects merely played at the token's position (not attached to it), lights or tiles attached with
  Token Attacher (they are separate objects), and other modules' own lists of tokens;
- the actor itself (sheet, directory) — that's the actor's permissions.

## Coming from Conditional Visibility

Configure Settings → Kaa'sma — Token Visibility → **Convert its tokens** (a notice reminds the GM while any
token still uses Conditional Visibility). Each token Conditional Visibility hid from some tokens becomes
Restricted; a player stays authorized if, under Conditional Visibility, at least one token they own or
observe on that scene (with vision, not hidden) could see it. Conditional Visibility's data is left in
place. Then disable Conditional Visibility — the two must not run together.

## API (macros)

```js
const api = game.modules.get("kaasma-token-visibility").api;
api.isRestricted(token);                                   // boolean
api.canSee(token, user = game.user);                       // boolean
await api.setVisibility(tokens, { restricted: true });     // GM only; only changed tokens are written
await api.setVisibility(tokens, { addUser: userId });      // also removeUser, or users: [ids] to replace
await api.convertConditionalVisibility({ dryRun: true });  // preview the conversion
```

Data: `flags["kaasma-token-visibility"] = { restricted: boolean, users: string[] }` on the TokenDocument.
Setting it on an actor's prototype token makes its new tokens Restricted too.
