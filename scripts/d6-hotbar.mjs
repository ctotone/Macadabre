const shortcutFlag = "d6ShortcutHandled";
const name = "Lancer D6";
const img = "systems/macadabre/assets/fiche/dice_classique_macadabre.webp";
const command = `const roll = await new foundry.dice.Roll("1d6").evaluate();

await roll.toMessage({
  speaker: ChatMessage.getSpeaker(),
  flavor: "Lancer de D6"
});`;

function isD6Macro(macro) {
  return macro?.type === "script" && macro.command?.trim() === command;
}

async function placeShortcut(macro) {
  const user = game.user;
  if (user.getFlag("macadabre", shortcutFlag)) return;
  const update = { [`flags.macadabre.${shortcutFlag}`]: true };
  const exists = Object.values(user.hotbar).some(id => isD6Macro(game.macros.get(id)));
  if (!exists) {
    // La première case du MJ est réservée à Animations Macadabre.
    for (let slot = user.isGM ? 2 : 1; slot <= 10; slot++) {
      if (user.hotbar[slot]) continue;
      update[`hotbar.${slot}`] = macro.id;
      break;
    }
  }
  // Même si la page est pleine, ne pas réessayer aux connexions suivantes.
  await user.update(update);
}

export async function initializeD6Macro() {
  const limited = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
  const shared = macro => isD6Macro(macro) && macro.ownership.default >= limited;
  let macro = game.macros.find(shared);
  // Ne pas modifier les droits d’une copie privée déjà présente dans le monde.
  if (!macro && game.user.isActiveGM) {
    macro = await foundry.documents.Macro.create({
      name, img, command, type: "script", scope: "global", ownership: { default: limited }
    });
  }
  if (game.user.getFlag("macadabre", shortcutFlag)) return;
  if (macro) {
    if (macro.canUserExecute(game.user)) await placeShortcut(macro);
    return;
  }

  // Le joueur peut arriver avant la première connexion de la Comtesse.
  const listener = Hooks.on("createMacro", created => {
    if (!shared(created) || !created.canUserExecute(game.user)) return;
    Hooks.off("createMacro", listener);
    void placeShortcut(created).catch(error => console.error("Macadabre | Raccourci Lancer D6", error));
  });
}
