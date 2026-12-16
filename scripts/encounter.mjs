import { addParticipant, advanceRound, newEncounter, outcomes, recordResult, removeParticipant, roundView, tableView } from "./encounter-data.mjs";

const { ApplicationV2, DialogV2, HandlebarsApplicationMixin } = foundry.applications.api;
const scope = "macadabre";
const read = () => game.settings.get(scope, "encounter");
const shared = () => game.settings.get(scope, "encounterRound");
let panel;
let carousel;
let pending = Promise.resolve();

function displayRound(view) {
  carousel?.remove();
  if (!view?.portraits?.length) return;
  const top = document.getElementById("ui-top");
  if (!top) return;
  const bar = carousel = document.createElement("section");
  bar.className = "macadabre-round";
  bar.setAttribute("aria-label", "Présences du tour");
  const strip = document.createElement("div");
  strip.className = "mac-round-strip";
  strip.tabIndex = 0;
  for (const { name, img, result } of view.portraits) {
    const choice = outcomes.find(item => item.value === result);
    const frame = document.createElement("span");
    frame.className = "mac-round-portrait " + (choice?.value ?? "waiting");
    frame.dataset.tooltipText = name;
    frame.dataset.tooltipDirection = "DOWN";
    const image = document.createElement("img");
    image.src = img;
    image.alt = name + " · " + (choice?.label ?? "À jouer");
    frame.append(image);
    if (choice) {
      const badge = document.createElement("b");
      badge.textContent = choice.mark;
      frame.append(badge);
    }
    strip.append(frame);
  }
  bar.append(strip);
  top.append(bar);
}

async function publish(state) {
  const view = roundView(state);
  displayRound(state.visibility === "off" ? null : view);
  const broadcast = state.visibility === "all" ? view : {};
  if (JSON.stringify(broadcast) !== JSON.stringify(shared())) {
    await game.settings.set(scope, "encounterRound", broadcast);
  }
}

function update(change) {
  pending = pending.then(async () => {
    if (!game.user.isActiveGM) return;
    const state = foundry.utils.deepClone(read());
    if (change(state) === false) return;
    await game.settings.set(scope, "encounter", state);
    if (panel?.rendered) await panel.render();
    await publish(state);
  }).catch(error => {
    console.error("Macadabre | Affrontement", error);
    ui.notifications.error("Vérifiez la console et le carrousel. " + error.message);
  });
  return pending;
}

Hooks.once("init", () => {
  game.settings.register(scope, "encounter", { scope: "user", config: false, type: Object, default: newEncounter() });
  game.settings.register(scope, "encounterRound", { scope: "world", config: false, type: Object, default: {},
    onChange: view => { if (!game.user.isActiveGM) displayRound(view); } });
  (game.macadabre ??= {}).openEncounter = async () => {
    if (!game.user.isActiveGM) return ui.notifications.warn("Console réservée à la Comtesse active.");
    panel ??= new EncounterPanel();
    await panel.render({ force: true });
    panel.bringToFront();
  };
});

Hooks.on("getSceneControlButtons", controls => {
  const tools = controls.tokens?.tools;
  if (!tools || !game.user.isActiveGM) return;
  tools.macadabreEncounter = {
    name: "macadabreEncounter",
    title: "Affrontement Macadabre",
    icon: "macadabre-encounter-tool",
    order: Math.max(0, ...Object.values(tools).map(tool => tool.order ?? 0)) + 1,
    button: true,
    onChange: () => game.macadabre.openEncounter()
  };
});

class EncounterPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "macadabre-encounter", classes: ["macadabre-encounter"],
    window: { title: "Affrontement · Comtesse", resizable: true, icon: "fa-solid fa-hourglass-half" },
    position: { width: 760, height: 560 }
  };
  static PARTS = {
    board: { template: "systems/macadabre/templates/encounter.hbs", scrollable: [".mac-round-table"] }
  };
  #editing;
  #lastColumn;

  async _prepareContext() {
    return tableView(read(), this.#editing);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const board = this.element.querySelector(".mac-board");
    const scroll = board.querySelector(".mac-round-table");
    const lastColumn = context.nextRound ?? context.round;
    if (scroll && this.#lastColumn !== lastColumn) scroll.scrollLeft = scroll.scrollWidth;
    this.#lastColumn = lastColumn;
    board.ondragover = event => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      board.classList.add("dragging");
    };
    board.ondragleave = event => {
      if (!board.contains(event.relatedTarget)) board.classList.remove("dragging");
    };
    board.ondrop = event => {
      event.preventDefault();
      event.stopPropagation();
      board.classList.remove("dragging");
      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
      const actor = data.type === "Actor" && game.actors.find(a => a.uuid === data.uuid);
      if (!actor || actor.type !== "character") return ui.notifications.warn("Déposez un Docteur ou un Allié du monde.");
      void update(state => {
        if (addParticipant(state, actor)) return true;
        ui.notifications.warn("Ce personnage participe déjà à l’affrontement.");
        return false;
      });
    };
    board.querySelector("select").onchange = event => {
      const visibility = event.target.value;
      void update(state => { state.visibility = visibility; state.visibilityChosen = true; });
    };
    board.onclick = event => {
      const button = event.target.closest("button[data-command]");
      if (!button || !game.user.isActiveGM) return;
      const id = button.closest("tr")?.dataset.id;
      const round = Number(button.closest("td")?.dataset.round);
      const { command, value } = button.dataset;
      if (command === "clear") {
        this.#editing = undefined;
        void update(state => recordResult(state, id, round, null));
      } else if (command === "edit") {
        this.#editing = { id, round };
        void this.render();
      } else if (command === "mark") {
        this.#editing = undefined;
        void update(state => recordResult(state, id, round, value));
      } else if (command === "next") {
        this.#editing = undefined;
        void update(state => advanceRound(state, round));
      } else if (command === "end" || command === "remove") {
        void this.#confirmRemoval(id);
      }
    };
  }

  async #confirmRemoval(id) {
    const confirmed = await DialogV2.confirm({
      window: { title: id ? "Retirer le participant" : "Terminer l’affrontement" },
      content: id ? "<p>Retirer ce personnage et ses résultats du tableau ? Sa fiche restera intacte.</p>"
        : "<p>Effacer le tableau et fermer le carrousel pour tous ? Les fiches resteront intactes.</p>",
      rejectClose: false, yes: { label: id ? "Retirer" : "Terminer" }, no: { label: "Annuler", default: true }
    });
    if (!confirmed) return;
    this.#editing = undefined;
    await update(state => {
      if (id) removeParticipant(state, id);
      else Object.assign(state, newEncounter());
    });
  }
}

export async function initializeEncounter() {
  if (!game.user.isActiveGM) return displayRound(shared());
  const state = read();
  if (!state.rows.length && state.visibility === "gm" && !state.visibilityChosen) {
    await game.settings.set(scope, "encounter", newEncounter());
  }
  await publish(read());
  const user = game.user;
  const command = "await game.macadabre.openEncounter();";
  const img = "systems/macadabre/assets/fiche/icone-affrontement.webp";
  const matches = m => m?.type === "script" && m.command?.trim() === command;
  const existing = Object.values(user.hotbar).map(id => game.macros.get(id)).find(matches)
    ?? game.macros.find(matches);
  if (existing?.img === "systems/macadabre/assets/fiche/token_docteur.webp") {
    await existing.update({ img });
  }
  const macro = existing ?? await foundry.documents.Macro.create({
    name: "Affrontement Macadabre", command, type: "script", scope: "global", img,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE }
  });
  if (!macro || Object.values(user.hotbar).includes(macro.id)) return;
  const slot = Array.from({ length: 50 }, (_, i) => i + 1).find(n => !user.hotbar[n]);
  if (!slot) return ui.notifications.warn("Barre de macros pleine. Affrontement Macadabre reste disponible dans le répertoire des macros.");
  await user.assignHotbarMacro(macro, slot);
}
