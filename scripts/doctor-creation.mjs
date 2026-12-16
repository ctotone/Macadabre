import { catalogItemImage, specializations, standardGear, tables } from "./doctor-creation-data.mjs";

const creationFlag = "doctorCreation";
export const doctorCreationDraftFlag = "doctorCreationDraft";
export const animalKinds = ["Chiens", "Corbeaux", "Rats"];
const standardGearNames = new Set(standardGear.map(value => normalize(Array.isArray(value) ? value[0] : value)));
const resetFields = [
  { field: "distinguishingMark", label: "Signe particulier", empty: "" },
  ...tables.map(({ field, label }) => ({ field, label, empty: "" })),
  ...Object.entries({ soul: "Âme", body: "Corps", bodyMax: "Corps max", mind: "Esprit" })
    .map(([field, label]) => ({ field, label, empty: null }))
];
const entryLabels = { skill: "Compétence", ability: "Capacité", equipment: "Équipement" };

function itemSnapshot(item) {
  const { _id, _stats, ...data } = item.toObject();
  return data;
}

function normalize(value) {
  return value.trim().toLocaleLowerCase("fr");
}

export function describeDoctorCreationResult(field, value) {
  if (!value) return;
  const name = normalize(value);
  const table = tables.find(entry => entry.field === field);
  return table?.faces.find(choice => choice.name && normalize(choice.name) === name)?.description;
}

function itemData(type, value) {
  const [name, description = ""] = Array.isArray(value) ? value : [value];
  return { type, name, img: catalogItemImage(type, name), system: { description } };
}

export async function grantStandardGear(actor) {
  const known = new Set(actor.items.contents.filter(item => item.type === "equipment").map(item => normalize(item.name)));
  const missing = standardGear.map(value => itemData("equipment", value)).filter(item => !known.has(normalize(item.name)));
  if (!missing.length) return;
  const created = await actor.createEmbeddedDocuments("Item", missing);
  if (created.length !== missing.length) throw new Error("Équipement initial incomplet.");
}

export function planDoctorCreation(system, items, dice, { replacement = false, distinguishingMark } = {}) {
  const updates = {};
  if (distinguishingMark?.trim()) updates["system.distinguishingMark"] = distinguishingMark;
  const rules = {};
  const rows = tables.map(({ field, label, faces, entries }, index) => {
    const die = dice[index];
    const face = faces[die - 1];
    const result = entries ? entries[face]?.name : face?.name ?? face;
    if (result) updates[`system.${field}`] = result;
    if (entries && result) rules[field] = entries[face];
    const detail = describeDoctorCreationResult(field, result);
    return { index, label, die, result, detail };
  });

  if (rules.profile) {
    const { soul, body, mind } = rules.profile;
    const bodyMax = body - (replacement ? 1 : 0);
    for (const [field, value] of Object.entries({ soul, body: bodyMax, bodyMax, mind })) {
      updates[`system.${field}`] = value;
    }
  }

  const known = new Set(items.map(item => `${item.type}:${normalize(item.name)}`));
  const additions = [];
  function add(type, value) {
    const entry = itemData(type, value);
    const key = `${type}:${normalize(entry.name)}`;
    if (known.has(key)) return;
    known.add(key);
    additions.push(entry);
  }
  for (const rule of [rules.profile, rules.specialization]) {
    if (!rule) continue;
    add("ability", rule.ability);
    for (const value of rule.skills) add("skill", value);
    if (!replacement) {
      for (const value of rule.equipment) add("equipment", value);
    }
  }
  if (!replacement) {
    for (const value of standardGear) add("equipment", value);
  }

  const animalAbility = rules.specialization === specializations.animalHandler
    ? additions.find(entry => entry.type === "ability" && entry.name === specializations.animalHandler.ability[0])
    : undefined;
  // Détecter aussi les modifications de la fiche depuis l’aperçu.
  const before = Object.fromEntries(Object.keys(updates).map(path => [path, system[path.slice("system.".length)]]));
  return { updates, rows, additions, animalAbility, before };
}

export function canCreateDoctor(actor) {
  return actor.isOwner && actor.system.mode === "doctor" && !actor.getFlag("macadabre", creationFlag)?.complete;
}

export function readDoctorCreationDraft(actor) {
  const saved = actor.getFlag("macadabre", creationFlag);
  const draft = actor.getFlag("macadabre", doctorCreationDraftFlag);
  const source = saved?.dice ? saved : draft;
  return {
    locked: Boolean(saved?.dice && !saved.complete),
    animalsLocked: Boolean(saved?.animalKind),
    dice: tables.map((_table, index) => source?.dice?.[index] ?? null),
    replacement: source?.replacement === true,
    animalKind: saved?.animalKind ?? draft?.animalKind ?? animalKinds[0],
    animalBody: saved?.animalBody ?? draft?.animalBody ?? 2,
    doctorName: draft?.doctorName ?? saved?.doctorName ?? null,
    distinguishingMark: source?.distinguishingMark ?? null,
    markRoll: draft?.markRoll ?? null
  };
}

export async function applyDoctorCreation(actor, draft, preview) {
  if (!canCreateDoctor(actor) || draft.dice.length !== tables.length
    || !draft.dice.every(die => Number.isInteger(die) && die >= 1 && die <= 6)) return false;
  const name = (draft.doctorName ?? actor.name).trim();
  if (!name) return false;
  const { locked, animalsLocked, markRoll, ...creation } = draft;
  const state = readDoctorCreationDraft(actor);
  const plan = planDoctorCreation(actor.system, actor.items.contents, draft.dice, draft);
  if (JSON.stringify(state) !== JSON.stringify(draft) || JSON.stringify(plan) !== JSON.stringify(preview)) return false;

  if (plan.animalAbility) {
    const { animalBody, animalKind } = draft;
    if (!animalKinds.includes(animalKind) || !Number.isInteger(animalBody) || animalBody < 0 || animalBody > 4) return false;
    plan.animalAbility.system.description += `\n${animalKind} · Corps ${animalBody}, Esprit ${4 - animalBody}.`;
  }
  const saved = actor.getFlag("macadabre", creationFlag);
  const provenance = saved?.provenance ? foundry.utils.deepClone(saved.provenance) : { legacy: locked, fields: [], items: [] };
  const fields = Object.entries(plan.updates).map(([path, applied]) => {
    const field = path.slice("system.".length);
    return { field, before: actor.system[field], applied };
  });
  const additions = plan.additions.map(item => ({
    ...item,
    _id: foundry.utils.randomID(),
    ownership: { [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
  }));
  if (additions.length) {
    // Enregistrer les objets prévus avant leur création pour pouvoir reprendre en cas d’interruption.
    const ItemClass = CONFIG.Item.documentClass;
    provenance.items = [...provenance.items, ...additions.map(data => ({
      id: data._id, source: itemSnapshot(new ItemClass(data, { parent: actor }))
    }))];
  }
  if (!locked || additions.length || (plan.animalAbility && !animalsLocked)) {
    await actor.setFlag("macadabre", creationFlag, { ...creation, provenance, complete: false });
  }
  if (!canCreateDoctor(actor)) return false;
  if (additions.length) {
    const created = await actor.createEmbeddedDocuments("Item", additions, { keepId: true });
    if (created.length !== additions.length) throw new Error("Certains objets de départ n’ont pas été créés.");
    const added = new Map(created.map(item => [item.id, itemSnapshot(item)]));
    provenance.items = provenance.items.map(entry => added.has(entry.id) ? { ...entry, source: added.get(entry.id) } : entry);
  }
  provenance.fields = fields.filter(({ field, before }) => actor.system[field] === before);
  await actor.update({
    ...Object.fromEntries(provenance.fields.map(({ field, applied }) => [`system.${field}`, applied])),
    ...(draft.doctorName !== null && { name }),
    [`flags.macadabre.${creationFlag}`]: { ...creation, provenance, complete: true },
    [`flags.macadabre.${doctorCreationDraftFlag}`]: new foundry.data.operators.ForcedDeletion()
  });
  return true;
}

export function canResetDoctorCreation(actor) {
  return game.user.isGM && actor.isOwner && actor.system.mode === "doctor"
    && Boolean(actor.getFlag("macadabre", creationFlag) || actor.getFlag("macadabre", doctorCreationDraftFlag));
}

export function planDoctorCreationReset(actor) {
  const creation = actor.getFlag("macadabre", creationFlag);
  const draft = actor.getFlag("macadabre", doctorCreationDraftFlag);
  const provenance = creation?.provenance;
  const legacy = Boolean(creation && (!provenance || provenance.legacy));
  const fields = resetFields.flatMap(({ field, label, empty }) => {
    const value = actor.system[field];
    const saved = provenance?.fields.find(entry => entry.field === field);
    if (saved && value === saved.applied) return [{ field, label, value, before: saved.before, checked: true }];
    if (!saved && legacy && value != null && value !== "") return [{ field, label, value, before: empty, checked: false }];
    return [];
  });
  const recorded = new Map(provenance?.items.map(entry => [entry.id, entry.source]));
  const items = actor.items.contents.flatMap(item => {
    if (!Object.hasOwn(entryLabels, item.type)) return [];
    if (item.type === "equipment" && standardGearNames.has(normalize(item.name))) return [];
    const source = itemSnapshot(item);
    const saved = recorded.get(item.id);
    const checked = saved && foundry.utils.equals(saved, source);
    if (!checked && (saved || !legacy)) return [];
    return [{ id: item.id, name: item.name, type: entryLabels[item.type], source, checked: Boolean(checked) }];
  });
  return { fields, items, legacy, revision: JSON.stringify([creation, draft]) };
}

export async function resetDoctorCreation(actor, preview, selections) {
  if (!canResetDoctorCreation(actor) || !foundry.utils.equals(planDoctorCreationReset(actor), preview)) return false;
  const ids = preview.items.filter(({ id }) => Object.hasOwn(selections, `item.${id}`)).map(({ id }) => id);
  if (ids.length) {
    await actor.deleteEmbeddedDocuments("Item", ids);
    if (ids.some(id => actor.items.has(id))) throw new Error("Certains objets sélectionnés sont encore présents.");
  }
  if (!canResetDoctorCreation(actor) || planDoctorCreationReset(actor).revision !== preview.revision) return false;
  const fields = preview.fields.filter(({ field, value }) =>
    actor.system[field] === value && Object.hasOwn(selections, `field.${field}`));
  await actor.update({
    ...Object.fromEntries(fields.map(({ field, before }) => [`system.${field}`, before])),
    [`flags.macadabre.${creationFlag}`]: new foundry.data.operators.ForcedDeletion(),
    [`flags.macadabre.${doctorCreationDraftFlag}`]: new foundry.data.operators.ForcedDeletion()
  });
  return !actor.getFlag("macadabre", creationFlag) && !actor.getFlag("macadabre", doctorCreationDraftFlag);
}
