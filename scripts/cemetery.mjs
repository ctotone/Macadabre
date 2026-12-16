import { randomPortrait } from "./portraits.mjs";

export const deathPortrait = "systems/macadabre/assets/fiche/portraits/docteur-mort.webp";
const name = "Cimetière des Docteurs";
let queue = Promise.resolve();
const reviveQuery = "macadabre.reviveDoctor";

export function isDeadDoctor(actor) {
  return actor.type === "character" && actor.system.mode === "doctor"
    && Boolean(actor.getFlag("macadabre", "deathId"));
}

export function canRevive(actor, user = game.user) {
  return isDeadDoctor(actor) && !actor.pack && !actor.isToken && Boolean(user)
    && (user.isGM || actor.getFlag("macadabre", "notebookOwners")?.includes(user.id) === true);
}

function restoreDoctor({ actorId, deathId }, { user }) {
  const task = queue.then(async () => {
    const actor = game.actors.get(actorId);
    if (!game.user.isGM || !actor || !canRevive(actor, user)
      || deathId !== actor.getFlag("macadabre", "deathId")
      || deathId !== actor.getFlag("macadabre", "archivedDeathId")) return false;
    const previous = actor.getFlag("macadabre", "beforeBurial");
    const folder = game.folders.get(previous?.folder ?? "");
    const levels = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const ownership = { default: levels.NONE };
    for (const id of actor.getFlag("macadabre", "notebookOwners") ?? []) {
      if (game.users.has(id)) ownership[id] = levels.OWNER;
    }
    const { ForcedDeletion, ForcedReplacement } = foundry.data.operators;
    const changes = {
      img: actor.getFlag("macadabre", "livingPortrait") || (actor.img !== deathPortrait ? actor.img : randomPortrait()),
      folder: folder?.type === "Actor" && folder !== cemetery() ? folder.id : null,
      ownership: ForcedReplacement.create(previous?.ownership ?? ownership)
    };
    for (const key of ["deathId", "archivedDeathId", "notebookOwners", "livingPortrait", "beforeBurial"]) {
      changes[`flags.macadabre.${key}`] = new ForcedDeletion();
    }
    await actor.update(changes);
    return !isDeadDoctor(actor);
  });
  queue = task.catch(error => console.error("Macadabre | Retour à la vie", error));
  return task;
}

const epitaphQuery = "macadabre.writeEpitaph";

export function readEpitaph(actor) {
  const entry = actor.getFlag("macadabre", "epitaph");
  return entry?.deathId === actor.getFlag("macadabre", "deathId") ? entry?.text ?? "" : "";
}

function writeEpitaph({ actorId, deathId, text, original }, { user }) {
  const task = queue.then(async () => {
    const actor = game.actors.get(actorId);
    if (!game.user.isGM || !actor || !user || !canRevive(actor, user)
      || deathId !== actor.getFlag("macadabre", "deathId")
      || typeof text !== "string" || text.length > 500) return false;
    if (readEpitaph(actor) !== original) return false;
    await actor.setFlag("macadabre", "epitaph", { deathId, text });
    return readEpitaph(actor) === text;
  });
  queue = task.catch(error => console.error("Macadabre | Épitaphe", error));
  return task;
}

export async function saveEpitaph(actor, draft) {
  const gm = game.users.activeGM;
  if (!gm) throw new Error("La Comtesse doit être connectée pour graver l’épitaphe.");
  const request = { actorId: actor.id, ...draft };
  const saved = gm.id === game.user.id
    ? await writeEpitaph(request, { user: game.user })
    : await gm.query(epitaphQuery, request, { timeout: 15000 });
  if (!saved) throw new Error("La fiche a changé. Copiez votre texte avant de rouvrir la fiche.");
}

Hooks.once("init", () => {
  CONFIG.queries[reviveQuery] = restoreDoctor;
  CONFIG.queries[epitaphQuery] = writeEpitaph;
});

export async function reviveDoctor(actor, deathId) {
  if (!canRevive(actor)) return;
  const gm = game.users.activeGM;
  if (!gm) return ui.notifications.warn("La Comtesse doit être connectée pour rétablir les droits du Docteur.");
  const request = { actorId: actor.id, deathId };
  try {
    const restored = gm.id === game.user.id
      ? await restoreDoctor(request, { user: game.user })
      : await gm.query(reviveQuery, request, { timeout: 15000 });
    if (restored) ui.notifications.info(`${actor.name} est de retour parmi les vivants.`);
    else ui.notifications.warn("Retour à la vie impossible. Vérifiez le décès, les droits et le classement au cimetière.");
  } catch (error) {
    ui.notifications.error(`Retour à la vie non confirmé. ${error.message}`);
  }
}

export function canOpenNotebook(actor) {
  return game.user.isGM || actor.isOwner
    || actor.getFlag("macadabre", "notebookOwners")?.includes(game.user.id);
}

function cemetery() {
  return game.folders.find(folder => folder.type === "Actor" && !folder.folder
    && folder.getFlag("macadabre", "cemetery") === true);
}

function pending(actor) {
  const death = actor.getFlag("macadabre", "deathId");
  return actor.type === "character" && actor.system.mode === "doctor" && actor.img === deathPortrait
    && death && death !== actor.getFlag("macadabre", "archivedDeathId");
}

export function archiveDoctor(actor) {
  if (!game.user.isActiveGM || !pending(actor) || game.actors.get(actor.id) !== actor) return;
  queue = queue.then(async () => {
    if (!game.user.isActiveGM || !pending(actor)) return;
    const folder = cemetery() ?? await foundry.documents.Folder.create({
      name, type: "Actor", color: "#360102", flags: { macadabre: { cemetery: true } }
    });
    if (!folder || !pending(actor)) return;
    const observer = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
    const ownership = { default: observer };
    for (const id of Object.keys(actor.ownership)) {
      if (id !== "default" && !game.users.get(id)?.isGM) ownership[id] = observer;
    }
    const owners = game.users.filter(user => !user.isGM && actor.testUserPermission(user, "OWNER"));
    await actor.update({ ownership, folder: folder.id,
      "flags.macadabre.beforeBurial": { folder: actor.folder?.id ?? null, ownership: { ...actor.ownership } },
      "flags.macadabre.notebookOwners": owners.map(user => user.id),
      "flags.macadabre.archivedDeathId": actor.getFlag("macadabre", "deathId") });
  }).catch(error => {
    console.error("Macadabre | Cimetière", error);
    ui.notifications.error(`Archivage impossible pour ${actor.name}. Vérifiez les droits et le dossier.`);
  });
  return queue;
}

Hooks.once("ready", () => {
  if (game.user.isActiveGM) for (const actor of game.actors) archiveDoctor(actor);
});

Hooks.on("renderActorDirectory", (_app, element) => {
  const folder = cemetery();
  if (!folder) return;
  const row = element.querySelector(`[data-folder-id="${folder.id}"]`);
  if (!row) return;
  row.classList.add("macadabre-cemetery");
  row.parentElement.append(row);
});
