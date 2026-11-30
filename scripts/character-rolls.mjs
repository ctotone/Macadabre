import { infectionCheckQuote, stressCheckQuote } from "./soul-text.mjs";

const checks = {
  infection: { field: "soul", label: "Infection", thresholdLabel: "Âme", dice: 1 },
  stress: { field: "soul", label: "Résister au stress", thresholdLabel: "Âme", dice: 1 },
  action: { field: "mind", label: "Action ordinaire", thresholdLabel: "Esprit", dice: 1 },
  skill: { field: "mind", label: "Action avec compétence", thresholdLabel: "Esprit", dice: 2 }
};

export async function rollCharacterCheck(actor, kind, token) {
  if (!actor.isOwner) return;
  const { field, label, thresholdLabel, dice } = checks[kind];
  const threshold = actor.system[field];
  if (!Number.isInteger(threshold)) {
    ui.notifications.warn(`Renseignez la valeur d’${thresholdLabel} avant de lancer le jet.`);
    return;
  }

  const isSoul = field === "soul";
  const messageMode = isSoul ? "public" : game.settings.get("core", "messageMode");
  const formula = `${dice}d6`;
  const roll = await new foundry.dice.Roll(formula).evaluate({ allowInteractive: messageMode !== "blind" });
  const results = roll.dice.flatMap(die => die.results.filter(result => result.active)
    .map(({ result: value }) => ({ value, success: value <= threshold })));
  const success = results.some(result => result.success);
  let quote;
  if (kind === "infection") quote = infectionCheckQuote(success);
  if (kind === "stress") quote = stressCheckQuote(success);
  const content = await foundry.applications.handlebars.renderTemplate("systems/macadabre/templates/character-roll.hbs", {
    label, formula, characteristic: field, thresholdLabel, threshold, success, results, quote
  });
  const speaker = foundry.documents.ChatMessage.getSpeaker({ actor, token });
  const flags = isSoul && !success ? { macadabre: { soulWorkflow: { kind, actorUuid: actor.uuid } } } : {};
  await roll.toMessage({ speaker, content, flags }, { messageMode });
}

