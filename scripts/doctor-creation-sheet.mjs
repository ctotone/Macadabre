import {
  animalKinds, applyDoctorCreation, canCreateDoctor, doctorCreationDraftFlag, planDoctorCreation, readDoctorCreationDraft
} from "./doctor-creation.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const openAssistants = new WeakMap();
const inspirationTables = { name: "90a868d5b55c3fc7", mark: "0c021cada6c4f790" };

async function rollInspiration(id) {
  const table = await game.packs.get("macadabre.tables")?.getDocument(id);
  if (!table) throw new Error("Table de tirage introuvable.");
  const { total } = await new foundry.dice.Roll(table.formula).evaluate();
  const result = table.results.find(({ range }) => total >= range[0] && total <= range[1]);
  const html = new DOMParser().parseFromString(result?.description ?? "", "text/html");
  const choices = Array.from(html.querySelectorAll("li"), li => li.textContent.trim()).filter(Boolean);
  if (choices.length !== 6) throw new Error(`Résultat incomplet pour ${table.name} · ${total}`);
  return { total, choices };
}
const entryLabels = { ability: "Capacités", skill: "Compétences", equipment: "Équipement" };
const scoreLabels = { soul: "Âme", body: "Corps", mind: "Esprit" };
const scoreIcons = { soul: "ame", body: "corps", mind: "esprit" };

class DoctorCreationSheet extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["macadabre-doctor-creation"],
    tag: "dialog",
    window: { title: "Création du Docteur", minimizable: false, resizable: true },
    position: { width: 880, height: 750 },
    actions: {
      rollCreationDie: this.#rollDie, validateDoctor: this.#validate,
      rollDoctorName: this.#rollName, rollMark: this.#rollMark, chooseMark: this.#chooseMark
    }
  };

  static PARTS = {
    creation: { template: "systems/macadabre/templates/doctor-creation.hbs", scrollable: [".macadabre-creation-body"] }
  };

  #actor;
  #draft;
  #plan;
  #editedName;
  #busy = false;

  constructor(actor) {
    super();
    this.#actor = actor;
    this.#draft = readDoctorCreationDraft(actor);
  }

  _getHeaderControls() {
    return [];
  }

  async _prepareContext(options) {
    const actor = this.#actor;
    const { dice, locked, replacement, animalsLocked, animalKind, animalBody } = this.#draft;
    const plan = this.#plan = planDoctorCreation(actor.system, actor.items.contents, dice, this.#draft);
    const existingMark = actor.system.distinguishingMark?.trim();
    return {
      ...await super._prepareContext(options),
      actorName: this.#editedName ?? this.#draft.doctorName ?? actor.name,
      existingMark,
      mark: existingMark || this.#draft.distinguishingMark,
      markRoll: existingMark || locked ? null : this.#draft.markRoll,
      portrait: actor.img,
      locked,
      animalsLocked,
      replacement,
      rows: plan.rows,
      scores: Object.entries(scoreLabels).map(([field, label]) => ({
        label, icon: `systems/macadabre/assets/fiche/${scoreIcons[field]}.webp`,
        value: plan.updates[`system.${field}`] ?? actor.system[field] ?? "—"
      })),
      groups: Object.entries(entryLabels).map(([type, label]) => ({
        label, items: plan.additions.filter(item => item.type === type)
      })),
      animals: plan.animalAbility ? {
        kinds: animalKinds.map(name => ({ name, selected: name === animalKind })),
        splits: Array.from({ length: 5 }, (_value, body) => ({ body, mind: 4 - body, selected: body === animalBody }))
      } : null,
      ready: dice.every(Number.isInteger)
    };
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.element.addEventListener("cancel", event => {
      event.preventDefault();
      void this.close();
    });
    this.element.showModal();
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.parts.creation.oninput = ({ target }) => {
      if (target.name === "doctorName") this.#editedName = target.value;
    };
    this.parts.creation.onchange = ({ target }) => {
      const { name, checked, value } = target;
      if (name === "replacement") void this.#editDraft({ replacement: checked }, target);
      if (name === "animalKind") void this.#editDraft({ animalKind: value }, target);
      if (name === "animalBody") void this.#editDraft({ animalBody: Number(value) }, target);
    };
  }

  async close(options = {}) {
    if (this.#busy) return this;
    if (this.#editedName !== undefined && this.#editedName !== this.#draft.doctorName && canCreateDoctor(this.#actor)) {
      this.#busy = true;
      try {
        if (!await this.#saveDraft()) {
          await this.render();
          return this;
        }
      } catch (error) {
        console.error("Macadabre | Nom du Docteur", error);
        ui.notifications.error("Le nom du Docteur n’a pas pu être enregistré dans le brouillon.");
        return this;
      } finally {
        this.#busy = false;
      }
    }
    return super.close({ ...options, animate: false });
  }

  _onClose(options) {
    super._onClose(options);
    openAssistants.delete(this.#actor);
  }

  static async #rollDie(_event, target) {
    const index = Number(target.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= this.#draft.dice.length) return;
    await this.#editDraft(async () => {
      const roll = await new foundry.dice.Roll("1d6").evaluate();
      const dice = this.#draft.dice.slice();
      dice[index] = roll.total;
      return { dice };
    }, target);
  }

  static async #rollName(_event, target) {
    await this.#editDraft(async () => {
      const { choices } = await rollInspiration(inspirationTables.name);
      const index = await new foundry.dice.Roll("1d6").evaluate();
      return { doctorName: choices[index.total - 1] };
    }, target);
  }

  static async #rollMark(_event, target) {
    if (this.#actor.system.distinguishingMark?.trim()) return;
    await this.#editDraft(async () => ({ markRoll: await rollInspiration(inspirationTables.mark) }), target);
  }

  static async #chooseMark(_event, target) {
    const distinguishingMark = this.#draft.markRoll?.choices[Number(target.dataset.index)];
    if (!distinguishingMark || this.#actor.system.distinguishingMark?.trim()) return;
    await this.#editDraft({ distinguishingMark, markRoll: null }, target);
  }

  async #editDraft(changes, target) {
    const actor = this.#actor;
    const editsAnimals = target.name === "animalKind" || target.name === "animalBody";
    const isLocked = editsAnimals ? this.#draft.animalsLocked : this.#draft.locked;
    if (this.#busy || isLocked || !canCreateDoctor(actor)) return;
    this.#busy = true;
    const action = target.dataset.action;
    let focus = target.name ? `[name="${target.name}"]` : `[data-action="${action}"]`;
    if (action === "rollCreationDie") focus += `[data-index="${target.dataset.index}"]`;
    if (action === "chooseMark") focus = '[data-action="rollMark"]';
    try {
      const updates = typeof changes === "function" ? await changes() : changes;
      await this.#saveDraft(updates);
    } catch (error) {
      console.error("Macadabre | Brouillon du Docteur", error);
      ui.notifications.error("La modification du brouillon n’a pas pu être enregistrée.");
    } finally {
      try {
        await this.render();
        if (action === "rollMark") this.element.querySelector(".macadabre-mark-options")?.scrollIntoView({ block: "nearest" });
        if (target.ownerDocument.activeElement === target.ownerDocument.body) this.element.querySelector(focus)?.focus();
      } finally {
        this.#busy = false;
      }
    }
  }

  async #saveDraft(changes = {}) {
    const actor = this.#actor;
    if (!canCreateDoctor(actor)) return false;
    const latest = readDoctorCreationDraft(actor);
    if (JSON.stringify(latest) !== JSON.stringify(this.#draft)) {
      this.#draft = latest;
      ui.notifications.warn("Le brouillon a changé. La préfiche a été actualisée.");
      return false;
    }
    const { locked, animalsLocked, ...data } = { ...latest, ...changes };
    const doctorName = changes.doctorName ?? this.#editedName ?? latest.doctorName;
    if (doctorName !== latest.doctorName || Object.keys(changes).length) {
      await actor.setFlag("macadabre", doctorCreationDraftFlag, { ...data, doctorName });
      if (changes.doctorName !== undefined) this.#editedName = undefined;
      this.#draft = readDoctorCreationDraft(actor);
    }
    return true;
  }

  static async #validate() {
    if (this.#busy || !canCreateDoctor(this.#actor)) return;
    if (!this.parts.creation.querySelector('[name="doctorName"]').reportValidity()) return;
    this.#busy = true;
    let applied;
    try {
      if (await this.#saveDraft()) {
        applied = await applyDoctorCreation(this.#actor, this.#draft, this.#plan);
        if (!applied) ui.notifications.warn("La préfiche a changé. Vérifiez les résultats avant de valider.");
      }
    } catch (error) {
      console.error("Macadabre | Création du Docteur", error);
      ui.notifications.error("La création du Docteur a été interrompue. Vous pouvez reprendre la validation.");
    } finally {
      this.#busy = false;
    }
    if (applied) {
      await this.close();
      await this.#actor.sheet?.render({ force: true });
    } else {
      this.#draft = readDoctorCreationDraft(this.#actor);
      await this.render();
    }
  }
}

export async function openDoctorCreation(actor) {
  if (!canCreateDoctor(actor) || openAssistants.has(actor)) return;
  const assistant = new DoctorCreationSheet(actor);
  openAssistants.set(actor, assistant);
  try {
    await assistant.render({ force: true });
  } catch (error) {
    openAssistants.delete(actor);
    console.error("Macadabre | Ouverture de la création du Docteur", error);
    ui.notifications.error("La préfiche du Docteur n’a pas pu être ouverte.");
  }
}
