import {
  canCreateDoctor, canResetDoctorCreation, describeDoctorCreationResult, grantStandardGear, planDoctorCreationReset, resetDoctorCreation
} from "./doctor-creation.mjs";
import { openDoctorCreation } from "./doctor-creation-sheet.mjs";
import { initializeD6Macro } from "./d6-hotbar.mjs";
import { initializeEncounter } from "./encounter.mjs";
import { catalogItemImage } from "./doctor-creation-data.mjs";
import { creationTypes, openCompendiumApplication, readCreationReferences } from "./compendium-creation.mjs";
import { rollCharacterCheck } from "./character-rolls.mjs";
import { renderMacadabreChat } from "./chat-cards.mjs";
import { enableChatSharing } from "./chat-share.mjs";
import { archiveDoctor, canOpenNotebook, canRevive, deathPortrait, isDeadDoctor, readEpitaph, reviveDoctor, saveEpitaph } from "./cemetery.mjs";
import { randomPortrait, refreshPortraits } from "./portraits.mjs";
import { playDoctorDeathOverlay, playSoulOverlay, previewSoulOverlay, soulOverlayChoices } from "./soul-overlay.mjs";
import { followSoulExpansion, handleSoulRequest, querySoulDetails, renderSoulWorkflow, soulDetailsQuery } from "./soul-workflow.mjs";

const { ApplicationV2, DialogV2, HandlebarsApplicationMixin } = foundry.applications.api;
const { DocumentSheetConfig, FilePicker } = foundry.applications.apps;
const { ActorSheetV2, ItemSheetV2 } = foundry.applications.sheets;
const { ArrayField, BooleanField, NumberField, StringField } = foundry.data.fields;
const root = "systems/macadabre";
const creationChoiceFlag = "actorCreationChoice";
const animationMacroSetting = "animationMacroInitialized";
const textField = () => new StringField({ blank: true, nullable: false, initial: "", trim: false });

const itemTypes = {
  skill: { title: "Compétences", label: "Compétence" },
  ability: { title: "Capacités", label: "Capacité" },
  equipment: { title: "Équipement", label: "Équipement" }
};

function entryGroup(actor, type) {
  return {
    type,
    ...itemTypes[type],
    items: actor.items.filter(item => item.type === type).sort((a, b) => a.sort - b.sort)
      .map(item => ({
        id: item.id,
        name: item.name,
        description: item.system.description?.trim()
      }))
  };
}

const entryActions = {
  async addEntry(_event, target) {
    const type = target.dataset.type;
    if (!this.isEditable || !Object.hasOwn(itemTypes, type)) return;
    const [item] = await this.actor.createEmbeddedDocuments("Item", [{ type, name: itemTypes[type].label }]);
    await item?.sheet.render({ force: true });
  },

  async openEntry(_event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]").dataset.itemId);
    await item?.sheet.render({ force: true });
  },

  async removeEntry(_event, target) {
    if (!this.isEditable) return;
    const item = this.actor.items.get(target.closest("[data-item-id]").dataset.itemId);
    if (!item) return;
    const confirmed = await MacadabreDialog.confirmOnSheet(this, {
      title: "Retirer l’entrée",
      message: "Retirer cette entrée de la fiche du personnage ?",
      label: "Retirer"
    });
    if (confirmed === true && this.isEditable && this.actor.items.has(item.id)) await item.delete();
  }
};

class MacadabreActor extends foundry.documents.Actor {
  static createDialog(data = {}, createOptions = {}, dialogOptions = {}, renderOptions = {}) {
    if (dialogOptions.template || (data.type && data.type !== "character")
      || (dialogOptions.types && !dialogOptions.types.includes("character"))) {
      return super.createDialog(data, createOptions, dialogOptions, renderOptions);
    }

    // Foundry submits the selected sheet mode while both choices remain character Actors.
    const { context, render } = dialogOptions;
    return super.createDialog({ ...data, type: "character" }, createOptions, {
      ...dialogOptions,
      context: {
        ...context, hasTypes: true, type: data.system?.mode === "ally" ? "ally" : "doctor",
        types: [
          { value: "doctor", label: game.i18n.localize("TYPES.Actor.character") },
          { value: "ally", label: "Allié" }
        ]
      },
      render(event, dialog) {
        const select = dialog.element.querySelector('select[name="type"]');
        if (select) select.name = "system.mode";
        return render?.(event, dialog);
      }
    }, renderOptions);
  }

  static getDefaultArtwork(actorData) {
    const artwork = super.getDefaultArtwork(actorData);
    if (actorData.type === "character") {
      artwork.img = actorData.img || randomPortrait();
    }
    return artwork;
  }

  #canOfferCreationChoice() {
    const { compendiumSource, duplicateSource, exportSource } = this._stats ?? {};
    return this.type === "character" && this.system.mode === "doctor" && !this.parent && !this.pack
      && !compendiumSource && !duplicateSource && !exportSource;
  }

  get creationChoicePending() {
    return this.#canOfferCreationChoice() && this.getFlag("macadabre", creationChoiceFlag) === "pending";
  }

  async _preCreate(data, options, user) {
    const allowed = await super._preCreate(data, options, user);
    if (allowed !== false && this.#canOfferCreationChoice()
      && !this.getFlag("macadabre", creationChoiceFlag) && !this.getFlag("macadabre", "doctorCreation")) {
      this.updateSource({ [`flags.macadabre.${creationChoiceFlag}`]: "pending" });
    }
    return allowed;
  }
}

class CharacterData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const score = () => new NumberField({ integer: true, nullable: true, initial: null });
    return {
      mode: new StringField({ choices: ["doctor", "ally"], initial: "doctor", nullable: false, blank: false }),
      sex: textField(),
      description: textField(),
      distinguishingMark: textField(),
      profile: textField(),
      specialization: textField(),
      aspiration: textField(),
      stressReaction: textField(),
      soul: score(),
      body: score(),
      bodyMax: score(),
      mind: score()
    };
  }
}

class EntryData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return { description: textField() };
  }
}

class CreationEntryData extends EntryData {
  static defineSchema() {
    const score = () => new NumberField({ integer: true, min: 0, nullable: true, initial: null });
    return {
      ...super.defineSchema(), references: new ArrayField(new StringField()), animalHandler: new BooleanField(),
      soul: score(), body: score(), mind: score()
    };
  }
}

const AutoSaveSheet = Base => class extends HandlebarsApplicationMixin(Base) {
  static DEFAULT_OPTIONS = { form: { submitOnChange: false, closeOnSubmit: false } };

  #updates = Promise.resolve();

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.querySelector("[data-autosave]").oninput = event => {
      if (event.target.name) event.target.dataset.draft = "";
    };
  }

  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const field = event.target;
    if (!this.isEditable || !field.name || !field.closest("[data-autosave]")) return;
    if (!field.reportValidity()) return;

    const path = field.name;
    const value = field.type === "number" ? (field.value === "" ? null : field.valueAsNumber) : field.value;
    delete field.dataset.draft;
    this.#updates = this.#updates.then(async () => {
      const previous = foundry.utils.getProperty(this.document, path);
      if (previous === value) return;
      await this.saveField(path, value);
    }).catch(error => {
      ui.notifications.error(`La modification n’a pas pu être enregistrée. ${error.message}`);
    });
  }

  async saveField(path, value) {
    await this.document.update({ [path]: value });
  }

  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);
    const draft = priorElement.querySelector(":focus[data-draft]");
    if (!draft) return;
    const replacement = newElement.querySelector(`[name="${CSS.escape(draft.name)}"]`);
    if (!replacement) return;
    replacement.value = draft.value;
    replacement.dataset.draft = "";
    state.draftSelection = [replacement, draft.selectionStart, draft.selectionEnd];
  }

  _syncPartState(partId, newElement, priorElement, state) {
    super._syncPartState(partId, newElement, priorElement, state);
    if (!state.draftSelection) return;
    const [field, start, end] = state.draftSelection;
    if (start !== null) field.setSelectionRange(start, end);
  }
};

const EntryTooltips = Base => class extends Base {
  async _onRender(context, options) {
    await super._onRender(context, options);
    enableChatSharing(this.element, this.actor);
    for (const button of this.element.querySelectorAll(".macadabre-item-help")) {
      button.disabled = false;
      button.onfocus = () => game.tooltip.activate(button);
      button.onblur = () => this.#clearEntryTooltip(button);
      button.onkeydown = event => {
        if (event.key === "Escape") this.#clearEntryTooltip(button);
      };
    }
  }

  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);
    this.#clearEntryTooltip(priorElement);
  }

  async _preClose(options) {
    this.#clearEntryTooltip(this.element);
    await super._preClose(options);
  }

  #clearEntryTooltip(container) {
    const target = game.tooltip.element;
    if (target?.matches(".macadabre-item-help") && container?.contains(target)) game.tooltip.deactivate();
  }
};

class MacadabreDialog extends DialogV2 {
  static confirmOnSheet(sheet, { title, message, content, label, yesCallback, submit, close }) {
    return this.confirm({
      classes: ["macadabre-spirit-roll", "macadabre-confirmation", ...(content ? ["macadabre-creation-reset"] : [])],
      window: { title, frame: false, positioned: false },
      modal: true,
      content: `<header class="macadabre-spirit-roll-heading"><h2>${title}</h2></header>
        ${content ?? `<p class="macadabre-confirmation-message">${message}</p>`}`,
      yes: { label, icon: "", type: "button", ...(yesCallback && { callback: yesCallback }) },
      no: { label: "Annuler", icon: "" },
      render: (_event, { element }) => {
        element.setAttribute("aria-label", title);
        const { left, top, width, height } = sheet.element.getBoundingClientRect();
        element.style.setProperty("--macadabre-spirit-center-x", `${left + width / 2}px`);
        element.style.setProperty("--macadabre-spirit-center-y", `${top + height / 2}px`);
      },
      rejectClose: false,
      submit,
      close
    });
  }

  close(options = {}) {
    return super.close({ ...options, animate: false });
  }
}

function appendPrerollIllustration(button, src) {
  const illustration = button.ownerDocument.createElement("img");
  illustration.className = "macadabre-preroll-illustration";
  illustration.src = src;
  illustration.alt = "";
  button.append(illustration);
}

async function openSoulOverlayPicker() {
  if (!game.user.isGM) return;
  const title = "Quelle animation souhaitez vous jouer ?";
  let selected;
  const dialog = new MacadabreDialog({
    classes: ["macadabre-spirit-roll", "macadabre-soul-picker"],
    window: { title, frame: false, positioned: false },
    modal: true,
    content: `<header class="macadabre-spirit-roll-heading"><h2>${title}</h2></header>`,
    buttons: [
      ...soulOverlayChoices.map(({ action, label }) => ({ action, label, type: "button" })),
      { action: "cancel", label: "Annuler", type: "button", default: true }
    ],
    submit: effect => { selected = effect; }
  });
  dialog.addEventListener("render", () => {
    const { element } = dialog;
    element.setAttribute("aria-label", title);
    for (const { action, image } of soulOverlayChoices) {
      const button = element.querySelector(`button[data-action="${action}"]`);
      appendPrerollIllustration(button, `${root}/assets/animations/${image}`);
    }
  }, { once: true });
  dialog.addEventListener("close", () => {
    if (!game.user.isGM || !soulOverlayChoices.some(({ action }) => action === selected)) return;
    void previewSoulOverlay(selected);
    for (const user of game.users) {
      if (!user.active || user.id === game.user.id) continue;
      void user.query("macadabre.animation", { effect: selected }, { timeout: 8000 })
        .catch(error => {
          console.warn("Macadabre | Animation", error);
          ui.notifications.warn(`Animation non confirmée pour ${user.name}.`);
        });
    }
  }, { once: true });
  await dialog.render({ force: true });
}

async function initializeAnimationMacro() {
  if (!game.user.isActiveGM || game.settings.get("macadabre", animationMacroSetting)) return;

  // Match Foundry's empty-world check and exclude worlds with a previous session.
  const isNewWorld = game.world.playtime === 0 && !(game.actors.size + game.scenes.size + game.items.size + game.journal.size);
  const command = "await game.macadabre.openSoulOverlayPicker();";
  const existing = game.macros.find(macro => macro.type === "script"
    && /^(?:await\s+)?game\.macadabre\.openSoulOverlayPicker\(\);?$/.test(macro.command.trim()));
  const macro = existing ?? await Macro.create({
    name: "Animations Macadabre", type: "script", command,
    img: `${root}/assets/animations/icone_animations.svg`, ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE }
  });
  if (!macro) return;

  const hotbar = game.user.hotbar;
  if (isNewWorld && !hotbar[1] && !Object.values(hotbar).includes(macro.id)) await game.user.assignHotbarMacro(macro, 1);
  await game.settings.set("macadabre", animationMacroSetting, true);
}

// Measure wrapped lines without disturbing the caret or scrolling the editor.
function fitEpitaph(field) {
  const measure = document.createElement("p");
  measure.className = "epitaph-measure";
  measure.setAttribute("aria-hidden", "true");
  field.after(measure);
  const fit = () => {
    if (!field.clientWidth) return;
    const text = field.value ?? field.textContent;
    measure.textContent = (text || field.placeholder || "") + "\u200b";
    const height = measure.clientHeight;
    measure.style.height = "auto";
    let low = 14;
    let high = text.trim() ? Math.min(64, Math.floor(field.clientWidth / 9)) : 24;
    while (low < high) {
      const size = Math.ceil((low + high) / 2);
      measure.style.fontSize = size + "px";
      if (measure.scrollHeight <= height - 12) low = size;
      else high = size - 1;
    }
    measure.style.fontSize = low + "px";
    const linesHeight = measure.scrollHeight;
    measure.style.height = "";
    const box = Math.max(height, Math.min(linesHeight + 12, 240));
    field.style.fontSize = low + "px";
    field.style.height = box + "px";
    field.style.paddingTop = Math.max(0, (box - 2 - linesHeight) / 2) + "px";
    if (linesHeight <= box - 2) field.scrollTop = 0;
  };
  const observer = new ResizeObserver(fit);
  observer.observe(measure);
  field.addEventListener("input", fit);
  fit();
  return () => {
    observer.disconnect();
    field.removeEventListener("input", fit);
    measure.remove();
  };
}

class CharacterSheet extends EntryTooltips(AutoSaveSheet(ActorSheetV2)) {
  static DEFAULT_OPTIONS = {
    classes: ["macadabre-character"],
    position: { width: 900, height: 780 },
    window: { resizable: false },
    actions: {
      createDoctor: this.#createDoctor,
      resetDoctorCreation: this.#resetDoctorCreation,
      switchMode: this.#switchMode,
      editPortrait: this.#editPortrait,
      declareDoctorDeath: this.#declareDoctorDeath,
      reviveDoctor: this.#reviveDoctor,
      rollSoul: this.#rollSoul,
      rollAction: this.#rollAction,
      openInventory: this.#openInventory,
      openNotebook: this.#openNotebook,
      ...entryActions
    }
  };

  static PARTS = {
    sheet: { template: `${root}/templates/character.hbs`, scrollable: [""] }
  };

  #bodyNoticeOpen = false;
  #creationChoiceOpen = false;
  #resetCreationOpen = false;
  #inventory;
  #epitaphDraft;
  #stopFitting;
  #engraving = false;

  async _onDropDocument(event, document) {
    if (document?.documentName === "Item" && creationTypes.includes(document.type)) {
      if (this.isEditable) await openCompendiumApplication(document, this.actor);
      return null;
    }
    return super._onDropDocument(event, document);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.#bindEpitaph();
    const inventory = this.element.querySelector(".macadabre-inventory-trigger");
    inventory.onpointermove = event => {
      const rect = inventory.getBoundingClientRect();
      const x = (event.clientX - rect.left) * inventory.offsetWidth / rect.width;
      const y = (event.clientY - rect.top) * inventory.offsetHeight / rect.height;
      inventory.style.setProperty("--macadabre-inventory-hover-x", `${x}px`);
      inventory.style.setProperty("--macadabre-inventory-hover-y", `${y}px`);
    };
    if (!this.isEditable) {
      const readable = 'button:is([data-action="openEntry"], [data-action="openInventory"], [data-action="openNotebook"], [data-action="reviveDoctor"])';
      for (const button of this.element.querySelectorAll(readable)) button.disabled = false;
    }
    if (options.force) void this.#offerCreationChoice();
  }

  #bindEpitaph() {
    this.#stopFitting?.();
    this.#stopFitting = undefined;
    const inscription = this.element.querySelector(".macadabre-epitaph p");
    if (inscription) this.#stopFitting = fitEpitaph(inscription);
    const field = this.element.querySelector(".macadabre-epitaph textarea");
    const button = this.element.querySelector(".macadabre-epitaph button");
    const deathId = this.actor.getFlag("macadabre", "deathId");
    if (this.#epitaphDraft?.deathId !== deathId) this.#epitaphDraft = undefined;
    if (!field || !button || !canRevive(this.actor)) return;
    field.disabled = false;
    field.readOnly = this.#engraving;
    if (this.#epitaphDraft) field.value = this.#epitaphDraft.text;
    this.#stopFitting = fitEpitaph(field);
    button.disabled = this.#engraving || field.value === readEpitaph(this.actor);
    field.oninput = () => {
      const original = this.#epitaphDraft?.original ?? readEpitaph(this.actor);
      this.#epitaphDraft = { deathId, original, text: field.value };
      button.disabled = field.value === readEpitaph(this.actor);
    };
    button.onclick = async () => {
      if (!this.#epitaphDraft || this.#engraving) return;
      this.#engraving = field.readOnly = button.disabled = true;
      try {
        await saveEpitaph(this.actor, this.#epitaphDraft);
        this.#epitaphDraft = undefined;
        ui.notifications.info("Épitaphe enregistrée.");
      } catch (error) {
        ui.notifications.error(error.message);
      } finally {
        this.#engraving = false;
        if (this.rendered) this.#bindEpitaph();
      }
    };
  }

  async _onClose(options) {
    this.#stopFitting?.();
    this.#stopFitting = undefined;
    await super._onClose(options);
  }

  async #offerCreationChoice() {
    if (this.#creationChoiceOpen || !this.isEditable || !this.actor.creationChoicePending) return;
    this.#creationChoiceOpen = true;
    const title = "Création du Docteur";
    try {
      const choice = await MacadabreDialog.wait({
        classes: ["macadabre-spirit-roll", "macadabre-actor-creation"],
        window: { title, frame: false, positioned: false },
        modal: true,
        content: `<header class="macadabre-spirit-roll-heading"><h2>${title}</h2></header>`,
        buttons: [
          { action: "assisted", label: "Création assistée", type: "button" },
          { action: "blank", label: "Création libre", type: "button" },
          { action: "cancel", label: "Annuler", type: "button", default: true }
        ],
        render: (_event, { element }) => {
          element.setAttribute("aria-label", title);
          const { left, top, width, height } = this.element.getBoundingClientRect();
          element.style.setProperty("--macadabre-spirit-center-x", `${left + width / 2}px`);
          element.style.setProperty("--macadabre-spirit-center-y", `${top + height / 2}px`);
        }
      });
      if (!this.actor.creationChoicePending) return;
      if (choice !== "assisted" && choice !== "blank") {
        await this.close({ animate: false });
        return;
      }
      if (!this.isEditable) return;
      if (choice === "blank") await grantStandardGear(this.actor);
      await this.actor.setFlag("macadabre", creationChoiceFlag, choice);
      if (choice === "assisted") await openDoctorCreation(this.actor);
    } catch (error) {
      console.error("Macadabre | Choix de création", error);
      ui.notifications.error("Le choix de création n’a pas pu être enregistré.");
    } finally {
      this.#creationChoiceOpen = false;
    }
  }

  _getHeaderControls() {
    return [...this.#macadabreHeaderControls(), ...super._getHeaderControls()];
  }

  *_headerControlContextEntries() {
    const macadabreLabels = new Set(this.#macadabreHeaderControls().map(({ label }) => label));
    for (const entry of super._headerControlContextEntries()) {
      yield macadabreLabels.has(entry.label) ? { ...entry, group: "macadabre" } : entry;
    }
  }

  #macadabreHeaderControls() {
    if (!this.isEditable) return [];
    const controls = [];
    if (canCreateDoctor(this.actor)) {
      controls.push({ action: "createDoctor", icon: "fa-solid fa-dice", label: "Créer le Docteur" });
    }
    controls.push({
      action: "switchMode",
      icon: "fa-solid fa-right-left",
      label: this.actor.system.mode === "ally" ? "Basculer fiche Docteur" : "Basculer fiche Allié"
    });
    if (canResetDoctorCreation(this.actor)) {
      controls.push({ action: "resetDoctorCreation", icon: "fa-solid fa-rotate-left", label: "Réinitialiser la création" });
    }
    return controls;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const system = this.actor.system;
    return {
      ...context,
      system: system.toObject(),
      actorName: this.actor.name,
      portrait: this.actor.img,
      canOpenNotebook: canOpenNotebook(this.actor),
      canRevive: canRevive(this.actor),
      deadDoctor: isDeadDoctor(this.actor),
      epitaph: readEpitaph(this.actor),
      canDeclareDeath: this.isEditable && system.mode === "doctor" && !isDeadDoctor(this.actor),
      ally: system.mode === "ally",
      editable: this.isEditable,
      tableDetailGroup: `${this.id}-table-details`,
      tableFields: [["aspiration", "Aspiration"], ["stressReaction", "Réaction au stress"]].map(([field, label]) => ({
        field, label, value: system[field], detail: describeDoctorCreationResult(field, system[field])
      })),
      groups: ["skill", "ability"].map(type => entryGroup(this.actor, type))
    };
  }

  async saveField(path, value) {
    const bodyField = path === "system.body" || path === "system.bodyMax";
    const wasAboveMax = this.#bodyAboveMax();
    await super.saveField(path, value);
    if (!bodyField || wasAboveMax || !this.#bodyAboveMax() || this.#bodyNoticeOpen || !this.rendered) return;
    this.#bodyNoticeOpen = true;
    void DialogV2.prompt({
      window: { title: "Corps" },
      content: "<p>Le Corps actuel dépasse le Corps max.</p>",
      ok: { label: "Fermer", icon: "" },
      rejectClose: false
    }).finally(() => { this.#bodyNoticeOpen = false; });
  }

  #bodyAboveMax() {
    const { body, bodyMax } = this.actor.system;
    return body !== null && bodyMax !== null && body > bodyMax;
  }

  static async #createDoctor() {
    if (this.isEditable) await openDoctorCreation(this.actor);
  }

  static async #resetDoctorCreation() {
    if (this.#resetCreationOpen || !this.isEditable || !canResetDoctorCreation(this.actor)) return;
    this.#resetCreationOpen = true;
    try {
      const preview = planDoctorCreationReset(this.actor);
      const content = await foundry.applications.handlebars.renderTemplate(`${root}/templates/doctor-creation-reset.hbs`, preview);
      const selections = await MacadabreDialog.confirmOnSheet(this, {
        title: "Réinitialiser la création",
        content,
        label: "Réinitialiser",
        yesCallback: (_event, button) => Object.fromEntries(new FormData(button.form))
      });
      if (!selections) return;
      if (await resetDoctorCreation(this.actor, preview, selections)) {
        ui.notifications.info("La création du Docteur a été réinitialisée.");
      } else {
        ui.notifications.warn("La fiche ou ses droits ont changé. Rouvrez la réinitialisation pour vérifier la sélection.");
      }
    } catch (error) {
      console.error("Macadabre | Réinitialisation de la création", error);
      ui.notifications.error("La réinitialisation a été interrompue. Rouvrez-la pour vérifier ce qui reste à retirer.");
    } finally {
      this.#resetCreationOpen = false;
    }
  }

  static async #switchMode() {
    if (!this.isEditable) return;
    const mode = this.actor.system.mode === "ally" ? "doctor" : "ally";
    await this.actor.update({ "system.mode": mode });
  }

  static async #rollSoul() {
    await this.#chooseRoll("Jet d’Âme", "ame", [
      { action: "infection", label: "Infection", image: "preroll-infection.webp" },
      { action: "stress", label: "Résister au stress", image: "preroll-resistance-stress.webp" }
    ]);
  }

  static async #rollAction() {
    await this.#chooseRoll("Jet d’Esprit", "esprit", [
      { action: "action", label: "Action ordinaire", dice: 1, accessibleLabel: "Action ordinaire, lancer un dé à six faces" },
      { action: "skill", label: "Action avec compétence", dice: 2, accessibleLabel: "Action avec compétence, lancer deux dés à six faces" }
    ]);
  }

  async #chooseRoll(title, icon, choices) {
    if (!this.isEditable) return;
    const kind = await MacadabreDialog.wait({
      classes: ["macadabre-spirit-roll"],
      window: { title, frame: false, positioned: false },
      modal: true,
      content: `<header class="macadabre-spirit-roll-heading">
        <img src="${root}/assets/fiche/${icon}.webp" alt="" width="44" height="44">
        <h2>${title}</h2>
      </header>`,
      buttons: [...choices.map(({ action, label }) => ({ action, label })), { action: "cancel", label: "Annuler" }],
      render: (_event, dialog) => {
        const { element } = dialog;
        element.setAttribute("aria-label", title);
        element.oncancel = event => event.preventDefault();
        // DialogV2 handles Escape on the dialog itself.
        element.addEventListener("keydown", event => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopImmediatePropagation();
        }, { capture: true });

        const isOutside = event => {
          if (event.target !== element) return false;
          const { left, top, right, bottom } = element.getBoundingClientRect();
          return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
        };
        let startedOutside = false;
        element.addEventListener("pointerdown", event => { startedOutside = isOutside(event); });
        element.addEventListener("click", event => {
          if (startedOutside && isOutside(event)) void dialog.close();
          startedOutside = false;
        });

        const doc = element.ownerDocument;
        for (const { action, image, dice: diceCount, accessibleLabel } of choices) {
          const button = element.querySelector(`button[data-action="${action}"]`);
          if (image) {
            appendPrerollIllustration(button, `${root}/assets/fiche/${image}`);
            continue;
          }
          if (!diceCount) continue;
          button.setAttribute("aria-label", accessibleLabel);
          const dice = doc.createElement("span");
          dice.className = "macadabre-spirit-roll-dice";
          dice.setAttribute("aria-hidden", "true");
          for (let i = 0; i < diceCount; i++) {
            const die = doc.createElement("span");
            die.className = "macadabre-chat-die";
            dice.append(die);
          }
          button.append(dice);
        }

        const { left, top, width, height } = this.element.getBoundingClientRect();
        const centerX = left + width / 2;
        const centerY = top + height / 2;
        element.style.setProperty("--macadabre-spirit-center-x", `${centerX}px`);
        element.style.setProperty("--macadabre-spirit-center-y", `${centerY}px`);
      }
    });
    if (choices.some(choice => choice.action === kind) && this.isEditable) await rollCharacterCheck(this.actor, kind, this.token);
  }

  static async #editPortrait() {
    if (!this.isEditable) return;
    const savePortrait = async path => {
      const img = path.trim();
      if (!this.isEditable || !img || img === this.actor.img) return;
      try {
        await this.actor.update({ img });
      } catch (error) {
        ui.notifications.error(`Le portrait n’a pas pu être enregistré. ${error.message}`);
      }
    };
    if (game.user.can("FILES_BROWSE")) {
      const picker = new FilePicker.implementation({ type: "image", current: this.actor.img, callback: savePortrait });
      await picker.render({ force: true });
      return;
    }

    const doc = this.element.ownerDocument;
    const content = doc.createElement("div");
    const label = doc.createElement("label");
    const input = doc.createElement("input");
    label.textContent = "Chemin ou URL de l’image";
    input.name = "portrait";
    input.type = "text";
    input.value = this.actor.img;
    input.required = true;
    label.append(input);
    content.append(label);
    const result = await DialogV2.input({
      window: { title: "Changer le portrait" }, content, modal: true,
      ok: { label: "Enregistrer" }, buttons: [{ action: "cancel", label: "Annuler", callback: () => null }]
    });
    if (result?.portrait) await savePortrait(result.portrait);
  }

  static async #reviveDoctor() {
    const actor = this.actor;
    if (!canRevive(actor)) return;
    const deathId = actor.getFlag("macadabre", "deathId");
    const previous = actor.getFlag("macadabre", "beforeBurial");
    const known = actor.getFlag("macadabre", "notebookOwners")?.length;
    const message = previous
      ? "Sortir le Docteur du cimetière et rétablir son portrait, son dossier et ses droits d’avant le décès ?"
      : "Ce décès est antérieur à la sauvegarde du portrait et du dossier. Le Docteur reviendra à la racine avec un portrait de remplacement. "
        + (known ? "Les anciens propriétaires retrouveront leurs droits." : "Aucun propriétaire connu. La Comtesse devra attribuer les droits.");
    const confirmed = await MacadabreDialog.confirmOnSheet(this, {
      title: "Ramener le Docteur à la vie", message, label: "Ramener à la vie"
    });
    if (confirmed === true) await reviveDoctor(actor, deathId);
  }

  static async #declareDoctorDeath() {
    if (!this.isEditable || this.actor.system.mode !== "doctor" || isDeadDoctor(this.actor)) return;
    let confirmed = false;
    await MacadabreDialog.confirmOnSheet(this, {
      title: "Mort du Docteur",
      message: "Envoyer le Docteur au cimetière ? Tous les joueurs, propriétaire compris, passeront en Observateur. Les carnets resteront privés.",
      label: "Valider",
      submit: result => { confirmed = result === true; },
      close: async () => {
        if (!confirmed || !this.isEditable || this.actor.system.mode !== "doctor" || isDeadDoctor(this.actor)) return;
        const portrait = deathPortrait;
        try {
          await this.actor.update({ img: portrait, "flags.macadabre.deathId": foundry.utils.randomID(),
            "flags.macadabre.livingPortrait": this.actor.img === portrait ? null : this.actor.img });
          if (!game.users.activeGM) ui.notifications.warn("Les droits et le cimetière seront mis à jour à la connexion de la Comtesse.");
          if (this.actor.img !== portrait) throw new Error("Le nouveau portrait n’a pas été enregistré.");
        } catch (error) {
          console.error("Macadabre | Mort du Docteur", error);
          ui.notifications.error("Le portrait du Docteur n’a pas pu être remplacé.");
          return;
        }
      }
    });
  }

  static async #openNotebook() {
    const actor = this.actor;
    if (!canOpenNotebook(actor)) return;
    const key = actor.uuid.replaceAll(".", "_");
    const notebooks = () => game.settings.get("macadabre", "notebooks");
    const read = () => notebooks()[key] ?? "";
    const original = read();
    await DialogV2.prompt({
      window: { title: `Carnet privé — ${actor.name}`, resizable: true },
      position: { width: 480 },
      modal: false, rejectClose: false,
      form: { closeOnSubmit: false },
      content: '<p>Vos notes personnelles pour ce personnage.</p><textarea name="notes" aria-label="Notes du personnage" style="min-height:320px;width:100%"></textarea>',
      render: (_event, { element }) => {
        const field = element.querySelector("textarea");
        field.value = original;
      },
      ok: {
        label: "Enregistrer",
        callback: async (_event, button, dialog) => {
          const value = button.form.elements.notes.value;
          if (value !== original && read() !== original) {
            ui.notifications.warn("Carnet modifié ailleurs. Copiez votre texte avant de rouvrir le carnet.");
            return;
          }
          try {
            if (value !== original) await game.settings.set("macadabre", "notebooks", { ...notebooks(), [key]: value });
            await dialog.close({ submitted: true });
          } catch (error) {
            ui.notifications.error(`Échec de l’enregistrement du carnet. ${error.message}`);
          }
        }
      }
    });
  }

  static async #openInventory() {
    this.#inventory ??= new InventorySheet({ document: this.actor });
    await this.#inventory.render({ force: true });
    this.#inventory.bringToFront();
  }
}

class InventorySheet extends EntryTooltips(HandlebarsApplicationMixin(ActorSheetV2)) {
  static DEFAULT_OPTIONS = {
    classes: ["macadabre-inventory"],
    position: { width: 420, height: 480 },
    window: { resizable: true },
    actions: entryActions
  };

  static PARTS = {
    inventory: { template: `${root}/templates/inventory.hbs`, scrollable: [".macadabre-inventory-items"] }
  };

  get title() {
    return `Inventaire de ${this.actor.name}`;
  }

  _getHeaderControls() {
    return [];
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return { ...context, items: entryGroup(this.actor, "equipment").items, ally: this.actor.system.mode === "ally" };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (!this.isEditable) {
      for (const button of this.element.querySelectorAll('button[data-action="openEntry"]')) button.disabled = false;
    }
  }

  async _onDropDocument(event, document) {
    if (document?.documentName !== "Item" || document.type !== "equipment") return null;
    return super._onDropDocument(event, document);
  }
}

class EntrySheet extends AutoSaveSheet(ItemSheetV2) {
  static DEFAULT_OPTIONS = { classes: ["macadabre-entry"], position: { width: 420, height: "auto" } };
  static PARTS = { entry: { template: `${root}/templates/entry.hbs` } };

  get title() {
    return `${itemTypes[this.item.type].label} : ${this.item.name}`;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return { ...context, item: this.item.toObject() };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.dataset.sheetMode = this.actor?.system.mode === "ally" ? "ally" : "doctor";

    const title = this.window.title;
    const name = title.ownerDocument.createElement("span");
    name.className = "macadabre-entry-title-name";
    name.textContent = this.item.name;
    title.replaceChildren(`${itemTypes[this.item.type].label} : `, name);
  }
}

class CreationEntrySheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["macadabre-entry", "macadabre-compendium-entry"], position: { width: 440, height: "auto" },
    actions: { applyToDoctor: this.#applyToDoctor }
  };
  static PARTS = { main: { template: `${root}/templates/compendium-entry.hbs` } };

  get title() {
    return `${game.i18n.localize(`TYPES.Item.${this.item.type}`)} · ${this.item.name}`;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const { name, type, system } = this.item.toObject();
    const items = await readCreationReferences(this.item).catch(error => {
      console.error("Macadabre | Références du compendium", error);
      return null;
    });
    const references = items?.map(item => ({ name: item.name, uuid: item.uuid, type: game.i18n.localize(`TYPES.Item.${item.type}`) }));
    return { ...context, name, system, profile: type === "profile", references, unresolved: !items };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const apply = this.element.querySelector('[data-action="applyToDoctor"]');
    if (apply) apply.disabled = false;
  }

  static #applyToDoctor() {
    return openCompendiumApplication(this.item);
  }
}

class MacadabreAbout extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "macadabre-about",
    classes: ["macadabre-about"],
    position: { width: 450, height: "auto" },
    window: { title: "MACADABRE.About.Title", icon: "fa-solid fa-circle-info" }
  };

  static PARTS = { main: { template: `${root}/templates/about.hbs` } };

  async _prepareContext(options) {
    const { title, version } = game.system;
    return { ...await super._prepareContext(options), title, version };
  }
}

let aboutWindow;

Hooks.once("init", () => {
  (game.macadabre ??= {}).previewSoulOverlay = previewSoulOverlay;
  game.macadabre.openSoulOverlayPicker = openSoulOverlayPicker;
  game.settings.register("macadabre", animationMacroSetting, { scope: "world", config: false, type: Boolean, default: false });
  CONFIG.queries[soulDetailsQuery] = querySoulDetails;
  game.settings.register("macadabre", "notebooks", { scope: "user", config: false, type: Object, default: {} });
  game.settings.register("macadabre", "doctorPortraits", { scope: "world", config: false, type: Array, default: [] });
  CONFIG.queries["macadabre.animation"] = ({ effect }, { user }) => {
    if (!user.isGM || !soulOverlayChoices.some(choice => choice.action === effect)) return false;
    void previewSoulOverlay(effect);
    return true;
  };
  CONFIG.Actor.documentClass = MacadabreActor;
  CONFIG.Actor.dataModels.character = CharacterData;
  for (const type of Object.keys(itemTypes)) CONFIG.Item.dataModels[type] = EntryData;
  for (const type of creationTypes) CONFIG.Item.dataModels[type] = CreationEntryData;
  DocumentSheetConfig.registerSheet(foundry.documents.Actor, "macadabre", CharacterSheet, {
    types: ["character"], label: "Fiche Macadabre", makeDefault: true
  });
  DocumentSheetConfig.registerSheet(foundry.documents.Item, "macadabre", EntrySheet, {
    types: Object.keys(itemTypes), label: "Entrée Macadabre", makeDefault: true
  });
  DocumentSheetConfig.registerSheet(foundry.documents.Item, "macadabre", CreationEntrySheet, {
    types: creationTypes, label: "Choix de création Macadabre", makeDefault: true
  });
});

Hooks.once("ready", async () => {
  void refreshPortraits().catch(error => console.warn("Macadabre | Actualisation des portraits", error));
  await initializeAnimationMacro().catch(error => console.error("Macadabre | Installation de la macro d’animation", error));
  await initializeD6Macro().catch(error => console.error("Macadabre | Installation de la macro Lancer D6", error));
  await initializeEncounter().catch(error => console.error("Macadabre | Console d’affrontement", error));
});
Hooks.on("preCreateItem", (item, data) => {
  if (data.img && data.img !== foundry.documents.Item.DEFAULT_ICON) return;
  if (!Object.hasOwn(itemTypes, item.type) && !creationTypes.includes(item.type)) return;
  const img = item.type === "equipment" ? `${root}/assets/equipement/objet-generique.webp` : catalogItemImage(item.type);
  item.updateSource({ img });
});
Hooks.on("renderChatMessageHTML", renderMacadabreChat);
Hooks.on("renderRollTableSheet", (sheet, element) => {
  // The pack builder generates this stable ID from the key table:bleeding.
  if (!game.user.isGM || sheet.document.uuid !== "Compendium.macadabre.tables.RollTable.45e648a529d0c5ad") return;
  for (const button of element.querySelectorAll('[data-action="drawSpecificResult"]')) button.disabled = false;
});
Hooks.on("renderSettings", (_app, element) => {
  const panel = element.querySelector(".settings-sidebar") ?? element;
  if (panel.querySelector(".macadabre-about-entry")) return;

  const document = panel.ownerDocument;
  const section = document.createElement("section");
  section.className = "macadabre-about-entry flexcol";
  const button = document.createElement("button");
  button.type = "button";
  const icon = document.createElement("i");
  icon.className = "fa-solid fa-circle-info";
  icon.setAttribute("aria-hidden", "true");
  button.append(icon, game.i18n.localize("MACADABRE.About.Title"));
  button.addEventListener("click", () => {
    aboutWindow ??= new MacadabreAbout();
    void aboutWindow.render({ force: true, focus: true });
  });
  section.append(button);
  panel.append(section);
});
Hooks.on("renderGamePause", (_app, element) => {
  const image = element.querySelector("img");
  const caption = element.querySelector("figcaption");
  if (!image || !caption) return;

  element.classList.add("macadabre-pause");
  image.src = new URL("../assets/pause/pause.webp", import.meta.url).href;
  image.alt = "";
  image.classList.remove("fa-spin");

  const title = element.ownerDocument.createElement("span");
  title.textContent = "La malemort peut attendre…";
  const subtitle = element.ownerDocument.createElement("span");
  subtitle.className = "macadabre-pause-subtitle";
  subtitle.textContent = "Un instant.";
  caption.replaceChildren(title, subtitle);
});
Hooks.on("renderChatMessageHTML", renderSoulWorkflow);
Hooks.on("updateChatMessage", followSoulExpansion);
Hooks.on("updateChatMessage", playSoulOverlay);
Hooks.on("updateActor", (actor, changes) => {
  if (actor.type !== "character" || actor.system.mode !== "doctor" || actor.pack
    || !changes.flags?.macadabre?.deathId || changes.flags.macadabre.deathId !== actor.getFlag("macadabre", "deathId")) return;
  if (!isDeadDoctor(actor)) return;
  void playDoctorDeathOverlay();
  archiveDoctor(actor);
});
Hooks.on("createChatMessage", handleSoulRequest);
