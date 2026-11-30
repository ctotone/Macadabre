import { animalKinds, readDoctorCreationDraft } from "./doctor-creation.mjs";

const { DialogV2 } = foundry.applications.api;
export const creationTypes = ["profile", "specialization", "aspiration", "stressReaction"];
const applying = new WeakSet();
const labels = {
  profile: "Profil", specialization: "Spécialisation", aspiration: "Aspiration", stressReaction: "Réaction au stress",
  soul: "Âme", body: "Corps", bodyMax: "Corps max", mind: "Esprit"
};
const normalize = value => value.trim().toLocaleLowerCase("fr");
const itemKey = item => `${item.type}:${normalize(item.name)}`;
const eligible = actor => actor?.isOwner && actor.type === "character" && actor.system.mode === "doctor";

export async function readCreationReferences(item) {
  const gear = game.packs.get("macadabre.equipment");
  const sources = await Promise.all((item.system.references ?? []).map(uuid => {
    // Profiles previously imported into a world can still refer to the old equipment location.
    const oldId = /^Compendium\.macadabre\.creation\.Item\.([a-zA-Z0-9]{16})$/.exec(uuid)?.[1];
    return fromUuid(oldId && gear?.index.has(oldId) ? `Compendium.macadabre.equipment.Item.${oldId}` : uuid);
  }));
  if (sources.some(source => !source || !["ability", "skill", "equipment"].includes(source.type))) {
    throw Error("Des éléments du catalogue sont introuvables.");
  }
  return sources;
}

async function selectDoctor() {
  const actors = game.actors.filter(eligible).sort((a, b) => a.name.localeCompare(b.name, "fr"));
  if (actors.length <= 1) return actors[0];
  const content = document.createElement("div");
  const label = document.createElement("label");
  label.textContent = "Docteur cible";
  const select = document.createElement("select");
  select.name = "actorId";
  for (const actor of actors) select.add(new Option(actor.name, actor.id));
  label.append(select);
  content.append(label);
  const result = await DialogV2.input({
    window: { title: "Appliquer à la fiche" }, content, modal: true, ok: { label: "Continuer" },
    buttons: [{ action: "cancel", label: "Annuler", callback: () => false }]
  });
  return game.actors.get(result?.actorId) ?? null;
}

function planApplication(item, actor, sources) {
  const { type, name } = item;
  const current = actor.system[type]?.trim();
  const conflict = current && normalize(current) !== normalize(name);
  const fields = [];
  const additions = [];
  if (conflict) return { conflict: current, fields, additions, animal: false };

  fields.push({ key: type, label: labels[type], current, value: name, changed: !current });
  const { replacement } = readDoctorCreationDraft(actor);
  if (type === "profile") {
    const { soul, body, mind } = item.system;
    const bodyMax = body === null ? null : body - (replacement ? 1 : 0);
    for (const [key, value] of Object.entries({ soul, body: actor.system.bodyMax ?? bodyMax, bodyMax, mind })) {
      if (value === null) continue;
      fields.push({ key, label: labels[key], current: actor.system[key], value, changed: actor.system[key] === null });
    }
  }
  const existing = new Set(actor.items.map(itemKey));
  for (const source of sources) {
    if (replacement && source.type === "equipment") continue;
    const key = itemKey(source);
    if (existing.has(key) || actor.items.has(source.id)) continue;
    existing.add(key);
    additions.push({ id: source.id, uuid: source.uuid, name: source.name, type: source.type, img: source.img,
      description: source.system.description });
  }
  const animal = Boolean(item.system.animalHandler && additions.some(entry => entry.type === "ability"));
  return { fields, additions, animal };
}

export async function openCompendiumApplication(item, actor) {
  actor ??= await selectDoctor();
  if (actor === null) return;
  if (!eligible(actor)) {
    ui.notifications.warn("Choisissez un Docteur dont vous pouvez modifier la fiche.");
    return;
  }
  if (applying.has(actor)) return;
  applying.add(actor);
  try {
    const sources = await readCreationReferences(item);
    const plan = planApplication(item, actor, sources);
    const content = await foundry.applications.handlebars.renderTemplate("systems/macadabre/templates/compendium-application.hbs", {
      actorName: actor.name, itemName: item.name, label: labels[item.type], ...plan, animalKinds
    });
    const canApply = !plan.conflict && (plan.fields.some(field => field.changed) || plan.additions.length);
    const result = await DialogV2.input({
      classes: ["macadabre-compendium-preview"], window: { title: "Appliquer à la fiche" }, content, modal: true,
      ...(canApply ? { ok: { label: "Appliquer" }, buttons: [{ action: "cancel", label: "Annuler", callback: () => false }] }
        : { ok: { label: "Fermer", callback: () => false } })
    });
    if (!result || typeof result !== "object" || !canApply) return;

    const current = planApplication(item, actor, sources);
    if (!eligible(actor) || JSON.stringify(current) !== JSON.stringify(plan)) {
      ui.notifications.warn("La fiche a changé. Rouvrez l’aperçu pour vérifier les éléments à appliquer.");
      return;
    }
    const animalBody = Number(result.animalBody);
    if (plan.animal && (!animalKinds.includes(result.animalKind) || !Number.isInteger(animalBody) || animalBody < 0 || animalBody > 4)) return;

    const updates = Object.fromEntries(plan.fields.filter(field => field.changed).map(({ key, value }) => [`system.${key}`, value]));
    if (Object.keys(updates).length) await actor.update(updates);
    // Stable IDs allow a retry after a partial write without cloning an entry twice.
    const remaining = planApplication(item, actor, sources).additions;
    const additions = remaining.map(({ id, uuid, name, type, img, description }) => ({
      _id: id, name, type, img, _stats: { compendiumSource: uuid }, system: {
        description: plan.animal && type === "ability"
          ? `${description}\n${result.animalKind} · Corps ${animalBody}, Esprit ${4 - animalBody}.` : description
      }
    }));
    if (additions.length) await actor.createEmbeddedDocuments("Item", additions, { keepId: true });
    ui.notifications.info(`${item.name} · ${actor.name}`);
  } catch (error) {
    console.error("Macadabre | Application d’une entrée de compendium", error);
    ui.notifications.error("L’entrée n’a pas pu être appliquée entièrement. Rouvrez l’aperçu pour vérifier la fiche.");
  } finally {
    applying.delete(actor);
  }
}
