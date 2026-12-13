import { infectionDelay, infectionIssue, soulQuote, stressConsequenceQuote } from "./soul-text.mjs";

const scope = "macadabre";
export const soulDetailsQuery = "macadabre.soulDetails";
const busy = new Set();
const detailCache = new Map();
const actions = {
  infection: "Résoudre l’infection",
  stress: "Lancer le contrecoup"
};
const decisions = {
  heartAttack: "Crise cardiaque mortelle",
  madness: "Folie"
};
const reactions = new Map([
  ["crohn", "Le personnage se défèque dessus et utilise le Corps à la place de l’Esprit pour le reste de la scène."],
  ["tremblotant", "Le personnage tremble et relance une fois chaque jet réussi pour le reste de la scène."],
  ["lâche", "Le personnage fuit immédiatement et se cache pour le reste de la scène."],
  ["charlatan", "Le personnage ne peut utiliser aucune des compétences de sa fiche pour le reste de la scène."],
  ["hystérique", "Le personnage ne distingue plus alliés et ennemis. Après chaque action de la scène, un jet d’Esprit raté lui fait cibler la mauvaise personne."],
  ["masochiste", "Le personnage se mutile et perd immédiatement 1 point de Corps. Il meurt si son Corps tombe à zéro."]
]);

async function rollFace(label) {
  const roll = await new foundry.dice.Roll("1d6").evaluate({ allowInteractive: false });
  return { label, value: roll.total };
}

async function planInfection() {
  const issue = await rollFace("Issue");
  if (issue.value === 1) {
    return { title: "Issue de l’infection", dice: [issue], announcement: { title: "Transformation immédiate" } };
  }
  const delay = await rollFace("Délai");
  if (delay.value === 1) {
    return { title: "Porteur sans transformation", dice: [issue, delay] };
  }
  return { title: `Transformation dans ${delay.value} hexagones`, dice: [issue, delay] };
}

async function planStress(actor) {
  const die = await rollFace("Contrecoup");
  const details = { title: "Contrecoup du stress", dice: [die] };
  if (die.value !== 1) {
    const reaction = describeStressReaction(actor);
    if (!reaction) return { ...details, text: "La MJ doit déterminer la réaction au stress.", announcement: { title: "Réaction au stress" } };
    return { ...details, announcement: { title: "Réaction au stress", text: reaction } };
  }
  const { decision, explanation } = compareStress(actor);
  return decision
    ? { ...details, announcement: { title: decisions[decision] } }
    : { ...details, text: `${explanation} La MJ choisit la conséquence.`, needsDecision: true };
}

function describeStressReaction(actor) {
  const reaction = actor.system.stressReaction?.trim();
  if (!reaction) return "";
  const effect = reactions.get(reaction.toLocaleLowerCase("fr"));
  return effect ? `${reaction} — ${effect}` : reaction;
}

function compareStress(actor) {
  const { body, mind } = actor.system;
  if (!Number.isInteger(body) || !Number.isInteger(mind)) {
    return { explanation: "Le Corps actuel ou l’Esprit est absent." };
  }
  if (body === mind) return { explanation: `Le Corps actuel et l’Esprit sont égaux (${body}).` };
  const lower = body < mind;
  return {
    decision: lower ? "heartAttack" : "madness",
    explanation: `Le Corps actuel (${body}) est ${lower ? "inférieur" : "supérieur"} à l’Esprit (${mind}).`
  };
}

function stressOutcome(decision) {
  return {
    outcome: decision,
    title: decisions[decision],
    quote: stressConsequenceQuote(decision),
    needsDecision: false
  };
}

function renderCard(card) {
  return foundry.applications.handlebars.renderTemplate(
    "systems/macadabre/templates/soul-consequence.hbs", card
  );
}

async function postCard(id, speaker, card) {
  const content = await renderCard(card);
  return foundry.documents.ChatMessage.create({ _id: id, speaker, content }, { keepId: true });
}

const encodeBytes = bytes => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
const decodeBytes = base64 => Uint8Array.from(atob(base64), character => character.charCodeAt(0));

async function privateKey(create) {
  if (!crypto.subtle) throw new Error("Les jets d’Âme privés nécessitent un accès Foundry sécurisé (HTTPS ou localhost).");
  const storageKey = `${scope}.soulKey.${game.world.id}.${game.user.id}`;
  let value = localStorage.getItem(storageKey);
  if (!value && create) {
    value = encodeBytes(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(storageKey, value);
  }
  if (!value) throw new Error("La clé des jets d’Âme privés manque dans ce profil navigateur.");
  return crypto.subtle.importKey("raw", decodeBytes(value), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function sealResolution(id, resolution) {
  const key = await privateKey(true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(id) },
    key, encoder.encode(JSON.stringify(resolution)));
  return { ownerId: game.user.id, iv: encodeBytes(iv), cipher: encodeBytes(new Uint8Array(cipher)) };
}

async function openResolution(message, allowRemote = true) {
  const sealed = message?.getFlag(scope, "soulResolution");
  if (!sealed) return null;
  if (sealed.ownerId !== game.user.id) {
    const owner = game.users.get(sealed.ownerId);
    return allowRemote && owner?.active ? owner.query(soulDetailsQuery, { messageId: message.id }, { timeout: 5000 }) : null;
  }
  const key = await privateKey(false);
  const data = await crypto.subtle.decrypt({
    name: "AES-GCM", iv: decodeBytes(sealed.iv), additionalData: new TextEncoder().encode(message.id)
  }, key, decodeBytes(sealed.cipher));
  return JSON.parse(new TextDecoder().decode(data));
}

export async function querySoulDetails({ messageId }, { user }) {
  if (!game.user.isGM) return null;
  const message = game.messages.get(messageId);
  if (!message?.getFlag(scope, "soulResolution") || !message.whisper.includes(user.id)) return null;
  const resolution = await openResolution(message, false);
  if (user.isGM) return resolution;
  // Older whispers also included the player, sometimes with both dice on one card.
  return isInfectionDelay(resolution?.card) ? null : resolution?.card ?? null;
}

function isInfectionDelay(card) {
  return card?.infection || card?.dice?.some(die => die.label === "Délai");
}

function usesStagedWorkflow(workflow) {
  return Object.hasOwn(actions, workflow?.kind) && (workflow.version === 2 || (!workflow.detailId && !workflow.complete));
}

function workflowPlayer(source, actor) {
  if (!source.author?.isGM) return source.author;
  if (!actor) return null;
  const owners = game.users.filter(user => !user.isGM && actor.testUserPermission(user, "OWNER"));
  const assigned = owners.filter(user => user.character?.id === actor.id);
  return assigned.length === 1 ? assigned[0] : owners.length === 1 ? owners[0] : null;
}

function gmRecipients() {
  return game.users.filter(member => member.isGM).map(member => member.id);
}

async function sendDelayReceipt(source, user) {
  const content = await renderCard({
    title: "Résultat transmis à la Comtesse",
    quote: soulQuote("La Comtesse connaît votre sort. Son silence ne vous en dit rien.")
  });
  await foundry.documents.ChatMessage.create({
    speaker: source.speaker, content, whisper: [user.id],
    flags: { [scope]: { delayReceipt: true } }
  });
}

async function resolveInfection(source, workflow, action, user) {
  if (action === "reveal") {
    const detail = game.messages.get(workflow.detailId);
    if (!detail?.whisper.length) return;
    const resolution = await openResolution(detail);
    if (resolution?.sourceId !== source.id || !resolution.card?.infection) return;
    const content = await renderCard(resolution.card);
    await detail.update({
      content,
      whisper: [],
      "flags.macadabre.soulResolution": new foundry.data.operators.ForcedDeletion()
    });
    return;
  }

  if (workflow.complete) return;
  if (!action && !Number.isInteger(workflow.issue)) {
    const { value: issue } = await rollFace("Issue");
    const infection = infectionIssue(issue);
    await source.setFlag(scope, "soulWorkflow", { ...workflow, version: 2, issue, infection, complete: issue === 1 });
    return;
  }
  if (action !== "delay" || !Number.isInteger(workflow.issue) || workflow.issue < 2 || workflow.issue > 6) return;

  if (!workflow.detailId) {
    workflow = { ...workflow, detailId: foundry.utils.randomID() };
    await source.setFlag(scope, "soulWorkflow", workflow);
  }
  if (!game.messages.has(workflow.detailId)) {
    const delay = await rollFace("Délai");
    const card = { ...infectionDelay(delay.value), infection: true, dice: [delay] };
    const sealed = await sealResolution(workflow.detailId, { sourceId: source.id, card });
    const whisper = gmRecipients();
    const content = await renderCard({ title: "Délai de l’infection" });
    const detail = await foundry.documents.ChatMessage.create({
      _id: workflow.detailId, speaker: source.speaker, content, whisper,
      flags: { [scope]: { soulResolution: sealed } }
    }, { keepId: true });
    if (!detail) return;
  }
  await source.update({ "flags.macadabre.soulWorkflow.complete": true });
  if (!user.isGM) {
    try { await sendDelayReceipt(source, user); }
    catch (error) { console.error("Macadabre | Confirmation du délai non envoyée", error); }
  }
}

async function resolveStress(source, workflow, actor, request) {
  if (request.action !== undefined) return;
  if (request.decision !== undefined) {
    if (!workflow.stress?.needsDecision) return;
    const stress = { ...workflow.stress, ...stressOutcome(request.decision) };
    await source.setFlag(scope, "soulWorkflow", { ...workflow, stress });
    return;
  }
  if (workflow.complete) return;

  const { value: face } = await rollFace("Contrecoup");
  const stress = { face };
  if (face === 1) {
    const { decision, explanation } = compareStress(actor);
    stress.explanation = explanation;
    Object.assign(stress, decision ? stressOutcome(decision) : { title: "Contrecoup à trancher", needsDecision: true });
  } else {
    const reaction = describeStressReaction(actor);
    stress.title = "Réaction au stress";
    if (reaction) stress.quote = soulQuote(reaction);
    else stress.explanation = "La MJ doit déterminer la réaction au stress.";
  }
  await source.setFlag(scope, "soulWorkflow", { ...workflow, version: 2, stress, complete: true });
}

async function resolve(request, user) {
  const source = game.messages.get(request.sourceId);
  let workflow = source?.getFlag(scope, "soulWorkflow");
  if (!source?.isRoll || source.blind || source.whisper.length || !Object.hasOwn(actions, workflow?.kind)) return;
  const staged = usesStagedWorkflow(workflow);
  if (!user.isGM && !staged && source.author?.id !== user.id) return;
  if (request.action === "reveal" && !user.isGM) return;
  if (request.decision !== undefined && (!user.isGM || !Object.hasOwn(decisions, request.decision))) return;
  if (busy.has(source.id)) return;

  busy.add(source.id);
  try {
    const actor = await fromUuid(workflow.actorUuid);
    if (actor?.documentName !== "Actor" || (!user.isGM && !actor.testUserPermission(user, "OWNER"))) return;

    if (staged) {
      const player = workflowPlayer(source, actor);
      if (!user.isGM && player?.id !== user.id) return;
      if (workflow.kind === "infection") {
        if (request.decision === undefined) await resolveInfection(source, workflow, request.action, user);
      } else await resolveStress(source, workflow, actor, request);
      return;
    }
    if (request.action !== undefined) return;

    if (request.decision !== undefined) {
      const detail = game.messages.get(workflow.detailId);
      const resolution = await openResolution(detail);
      if (resolution?.sourceId !== source.id || !resolution.needsDecision) return;
      if (!game.messages.has(workflow.announcementId)) {
        await postCard(workflow.announcementId, source.speaker, { title: decisions[request.decision] });
      }
      const sealed = await sealResolution(detail.id, { ...resolution, needsDecision: false });
      await detail.setFlag(scope, "soulResolution", sealed);
      return;
    }

    if (workflow.complete) return;
    // Only identifiers and completion status belong on the public message.
    if (!workflow.detailId) {
      workflow = { ...workflow, detailId: foundry.utils.randomID(), announcementId: foundry.utils.randomID() };
      await source.setFlag(scope, "soulWorkflow", workflow);
    }

    const detail = game.messages.get(workflow.detailId);
    let resolution = await openResolution(detail);
    if (detail && !resolution) throw new Error("La MJ qui détient les dés de suivi doit être connectée.");
    if (!detail) {
      const { announcement, needsDecision = false, ...card } = workflow.kind === "infection"
        ? await planInfection() : await planStress(actor);
      resolution = { sourceId: source.id, card, announcement: announcement ?? null, needsDecision };
      const sealed = await sealResolution(workflow.detailId, resolution);
      const whisper = workflow.kind === "infection"
        ? gmRecipients()
        : [...new Set([source.author?.id, ...gmRecipients()].filter(Boolean))];
      const content = await renderCard({ title: "Détails du jet d’Âme" });
      await foundry.documents.ChatMessage.create({
        _id: workflow.detailId, speaker: source.speaker, content, whisper,
        flags: { [scope]: { soulResolution: sealed } }
      }, { keepId: true });
    }
    const { announcement } = resolution;
    if (announcement && !isInfectionDelay(resolution.card) && !game.messages.has(workflow.announcementId)) {
      await postCard(workflow.announcementId, source.speaker, announcement);
    }
    await source.update({ "flags.macadabre.soulWorkflow.complete": true });
  } finally {
    busy.delete(source.id);
  }
}

async function reportErrors(operation) {
  try {
    await operation();
  } catch (error) {
    console.error("Macadabre | Résolution du jet d’Âme", error);
    ui.notifications.error("La résolution a été interrompue. Réessayez depuis la carte du jet.");
  }
}

async function submit(request) {
  const gm = game.users.activeGM;
  if (!gm) {
    ui.notifications.warn("La MJ doit être connectée pour résoudre le jet d’Âme.");
    return;
  }
  if (gm.id === game.user.id) {
    await resolve(request, game.user);
    return;
  }
  // A whispered document supplies a server-attributed initiating user to the creation hook.
  await foundry.documents.ChatMessage.create({
    content: "", whisper: [gm.id], flags: { [scope]: { soulRequest: request } }
  });
}

export function handleSoulRequest(message, _options, userId) {
  if (game.users.activeGM?.id !== game.user.id) return;
  const request = message.getFlag(scope, "soulRequest");
  if (!request || message.author?.id !== userId || !message.whisper.includes(game.user.id)) return;
  const user = game.users.get(userId);
  if (!user) return;
  void reportErrors(async () => {
    try { await resolve(request, user); }
    finally { await message.delete(); }
  });
}

function addButtons(card, buttons, gold = false) {
  if (card.querySelector(":scope > .macadabre-soul-actions")) return;
  const doc = card.ownerDocument;
  const footer = doc.createElement("footer");
  footer.className = "macadabre-soul-actions";
  if (gold) footer.classList.add("macadabre-soul-actions--gold");
  for (const { label, request } of buttons) {
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = !request;
    if (request) button.addEventListener("click", () => {
      button.disabled = true;
      void reportErrors(() => submit(request)).finally(() => { button.disabled = false; });
    });
    footer.append(button);
  }
  card.append(footer);
}

function appendSoulExpansion(card, { face, title, quote, explanation, needsDecision }, kind) {
  if (card.querySelector(":scope > .macadabre-soul-expansion")) return null;
  const doc = card.ownerDocument;
  const section = doc.createElement("section");
  section.className = `macadabre-soul-expansion macadabre-${kind}-issue`;
  const die = doc.createElement("span");
  die.className = "macadabre-chat-die macadabre-chat-die--red";
  if (kind === "infection") die.classList.add("macadabre-infection-die");
  die.setAttribute("role", "img");
  die.setAttribute("aria-label", `${kind === "infection" ? "Dé d’issue" : "Dé de contrecoup"} ${face}`);
  die.textContent = face;
  const heading = doc.createElement("h4");
  heading.className = "macadabre-soul-expansion-title";
  heading.textContent = title;
  section.append(die, heading);
  if (quote) {
    const text = doc.createElement("p");
    text.className = `macadabre-soul-quote is-${quote.size}`;
    text.textContent = `« ${quote.text} »`;
    section.append(text);
  }
  if (explanation) {
    const text = doc.createElement("p");
    text.className = "macadabre-soul-expansion-explanation";
    if (kind === "stress" && face === 1 && !needsDecision) {
      text.classList.add("macadabre-soul-expansion-explanation--rule");
    }
    text.textContent = needsDecision ? `${explanation} La MJ choisit la conséquence.` : explanation;
    section.append(text);
  }
  card.append(section);
  return section;
}

function renderInfectionIssue(card, message, workflow, canAct) {
  if (!Number.isInteger(workflow.issue)) {
    if (canAct) addButtons(card, [{ label: actions.infection, request: { sourceId: message.id } }], true);
    return;
  }
  const infection = workflow.infection ?? infectionIssue(workflow.issue, { useFirstQuote: true });
  const issue = appendSoulExpansion(card, { face: workflow.issue, ...infection }, "infection");
  if (!issue) return;
  if (workflow.issue > 1 && !workflow.complete && canAct) {
    addButtons(issue, [{ label: "Déterminer le délai", request: { sourceId: message.id, action: "delay" } }], true);
  }
}

function renderStressIssue(card, message, workflow, canAct) {
  if (!workflow.stress) {
    if (canAct) addButtons(card, [{ label: actions.stress, request: { sourceId: message.id } }], true);
    return;
  }
  const section = appendSoulExpansion(card, workflow.stress, "stress");
  if (section && workflow.stress.needsDecision && game.user.isGM) {
    addButtons(section, Object.entries(decisions).map(([decision, label]) => ({
      label, request: { sourceId: message.id, decision }
    })), true);
  }
}

function scrollToExpansion(log, messageId) {
  const scroll = log?.element?.querySelector(".chat-scroll");
  if (!scroll?.clientHeight) return;
  const row = `.chat-message[data-message-id="${messageId}"]`;
  const previous = scroll.querySelector(row);
  if (!previous || previous.querySelector(".macadabre-soul-expansion")) return;

  const view = scroll.ownerDocument.defaultView;
  const reveal = () => {
    const issue = scroll.querySelector(`${row} .macadabre-soul-expansion`);
    if (!issue) return;
    observer.disconnect();
    view.clearTimeout(timeout);
    view.requestAnimationFrame(() => {
      if (!issue.isConnected || !scroll.clientHeight) return;
      const bounds = scroll.getBoundingClientRect();
      const top = bounds.top + scroll.clientTop;
      const bottom = top + scroll.clientHeight;
      const section = issue.getBoundingClientRect();
      const offset = section.top < top || section.height >= scroll.clientHeight
        ? section.top - top : Math.max(0, section.bottom - bottom);
      if (offset) {
        const behavior = view.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
        scroll.scrollBy({ top: offset, behavior });
      }
    });
  };
  // The document hook runs before Foundry inserts the replacement card.
  const observer = new view.MutationObserver(reveal);
  observer.observe(scroll, { childList: true, subtree: true });
  const timeout = view.setTimeout(() => observer.disconnect(), 3000);
  reveal();
}

export function followSoulExpansion(message, changes) {
  const workflow = changes.flags?.[scope]?.soulWorkflow;
  if (!message.isContentVisible || (!Number.isInteger(workflow?.issue) && !Number.isInteger(workflow?.stress?.face))) return;
  scrollToExpansion(ui.chat, message.id);
  scrollToExpansion(ui.chat.popout, message.id);
}

export function renderSoulWorkflow(message, html) {
  if (message.getFlag(scope, "soulRequest")
    || (message.getFlag(scope, "delayReceipt") && !message.whisper.includes(game.user.id))) {
    html.style.display = "none";
    return;
  }
  if (!message.isContentVisible) return;

  const workflow = message.getFlag(scope, "soulWorkflow");
  const rollCard = html.querySelector(":scope > .message-content > .macadabre-roll-card");
  if (rollCard && usesStagedWorkflow(workflow)) {
    const canAct = game.user.isGM || workflowPlayer(message, message.speakerActor)?.id === game.user.id;
    if (workflow.kind === "infection") renderInfectionIssue(rollCard, message, workflow, canAct);
    else renderStressIssue(rollCard, message, workflow, canAct);
  } else if (rollCard && Object.hasOwn(actions, workflow?.kind) && (game.user.isGM || message.isAuthor)) {
    addButtons(rollCard, [{
      label: workflow.complete ? "Suivi effectué" : actions[workflow.kind],
      request: workflow.complete ? null : { sourceId: message.id }
    }]);
  }

  const consequence = html.querySelector(":scope > .message-content > .macadabre-soul-consequence");
  if (!consequence) return;
  html.classList.add("macadabre-chat-character-roll");
  if (message.getFlag(scope, "soulResolution")) void renderPrivateCard(message, consequence);
}

async function renderPrivateCard(message, placeholder) {
  try {
    const resolution = game.user.isGM ? await openResolution(message) : null;
    let card = resolution?.card;
    if (!game.user.isGM) {
      const gm = game.users.get(message.getFlag(scope, "soulResolution").ownerId);
      if (!detailCache.has(message.id) && gm?.active && game.user.hasPermission("QUERY_USER")) {
        detailCache.set(message.id, gm.query(soulDetailsQuery, { messageId: message.id }, { timeout: 5000 })
          .then(detail => {
            if (!detail) detailCache.delete(message.id);
            return detail;
          }).catch(error => {
            detailCache.delete(message.id);
            throw error;
          }));
      }
      card = await detailCache.get(message.id);
    }
    if (card) {
      const content = await renderCard(card);
      const fragment = placeholder.ownerDocument.createElement("template");
      fragment.innerHTML = content.trim();
      const replacement = fragment.content.firstElementChild;
      if (resolution?.needsDecision) {
        addButtons(replacement, Object.entries(decisions).map(([decision, label]) => ({
          label, request: { sourceId: resolution.sourceId, decision }
        })));
      }
      if (game.user.isGM && resolution?.card.infection) {
        addButtons(replacement, [{
          label: "Révéler le résultat",
          request: { sourceId: resolution.sourceId, action: "reveal" }
        }], true);
      }
      placeholder.replaceWith(replacement);
      return;
    }
  } catch (error) {
    console.error("Macadabre | Détails privés du jet d’Âme", error);
  }
  const text = placeholder.ownerDocument.createElement("p");
  text.className = "macadabre-soul-text";
  text.textContent = "Détails indisponibles. La MJ peut les consulter.";
  placeholder.append(text);
}
