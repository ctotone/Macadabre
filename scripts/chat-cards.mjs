const fallbackAvatar = "systems/macadabre/assets/fiche/token_docteur.webp";

export function renderMacadabreChat(message, html, context) {
  if (!context || !html.matches(".chat-message")) return;
  const header = html.querySelector(":scope > .message-header");
  const sender = header?.querySelector(":scope > .message-sender, :scope > .macadabre-chat-identity > .message-sender");
  const content = html.querySelector(":scope > .message-content");
  if (!sender || !content) return;

  html.classList.add("macadabre-chat-message");
  const isPrivate = message.blind || message.whisper.length > 0;
  html.classList.toggle("macadabre-chat-private", isPrivate);
  if (context.borderColor) html.style.removeProperty("border-color");
  const isContentVisible = message.isContentVisible;

  if (isContentVisible && !header.querySelector(":scope > .macadabre-chat-avatar")) {
    const avatar = html.ownerDocument.createElement("img");
    avatar.className = "macadabre-chat-avatar";
    avatar.alt = "";
    avatar.src = context.speakerActor?.img || context.author?.avatar || fallbackAvatar;
    header.prepend(avatar);
  }

  if (isPrivate && message.isRoll && (isContentVisible || message.isAuthor) && sender.parentElement === header) {
    const recipients = message.whisper.map(id => game.users.get(id)?.name).filter(Boolean);
    if (recipients.length) {
      const doc = html.ownerDocument;
      const identity = doc.createElement("div");
      identity.className = "macadabre-chat-identity";
      const recipientLine = doc.createElement("span");
      recipientLine.className = "macadabre-chat-recipient";
      recipientLine.textContent = `${game.i18n.localize("CHAT.To")} ${recipients.join(", ")}`;
      sender.before(identity);
      identity.append(sender, recipientLine);
    }
  }
  if (!isContentVisible) return;

  const characterCard = content.querySelector(":scope > .macadabre-roll-card");
  if (characterCard?.querySelector(":scope > .macadabre-chat-roll-heading")) {
    html.classList.add("macadabre-chat-character-roll");
    if (!isPrivate) {
      const verdict = characterCard.querySelector(":scope > .macadabre-chat-verdict")?.textContent.trim();
      if (verdict) {
        const outcome = characterCard.dataset.outcome ?? { "Réussite": "success", "Échec": "failure" }[verdict];
        html.classList.toggle("macadabre-chat-success", outcome === "success");
        html.classList.toggle("macadabre-chat-failure", outcome === "failure");
      }
    }
    // Older ChatMessages store the original die markup and colors in their content.
    const threshold = readThreshold(characterCard);
    for (const die of characterCard.querySelectorAll(".macadabre-chat-die[data-face]")) {
      const face = die.querySelector(":scope > .macadabre-chat-pips");
      if (face) {
        face.textContent = die.dataset.face;
        face.classList.remove("macadabre-chat-pips");
      }
      if (Number.isInteger(threshold)) {
        const success = Number(die.dataset.face) <= threshold;
        die.classList.toggle("macadabre-chat-die--blue", success);
        die.classList.toggle("macadabre-chat-die--red", !success);
      }
    }
  } else if (message.isRoll) {
    decorateStandardRolls(message, content);
  }
}

function readThreshold(card) {
  const block = card.querySelector(".macadabre-chat-threshold");
  const legacyDie = block?.querySelector(".macadabre-chat-die--threshold");
  const legacyLabel = legacyDie?.getAttribute("aria-label");
  const characteristic = legacyLabel?.match(/^Seuil (Âme|Esprit) /)?.[1];
  if (characteristic) {
    block.dataset.characteristic = characteristic === "Âme" ? "soul" : "mind";
    block.setAttribute("role", "img");
    block.setAttribute("aria-label", legacyLabel);
    legacyDie.className = "macadabre-chat-threshold-score";
    legacyDie.removeAttribute("aria-label");
    legacyDie.removeAttribute("role");
  }
  if (block?.dataset.characteristic) block.querySelector(".macadabre-chat-threshold-label")?.remove();
  const score = legacyDie ?? block?.querySelector(".macadabre-chat-threshold-score");
  return Number(score?.textContent);
}

function decorateStandardRolls(message, content) {
  const blocks = content.querySelectorAll(':scope > .dice-roll[data-action="expandRoll"]');
  if (!blocks.length || blocks.length !== message.rolls.length || blocks.length !== content.childElementCount) return;
  for (const [index, block] of blocks.entries()) {
    const result = block.querySelector(":scope > .dice-result");
    if (!result || result.querySelector(":scope > .macadabre-chat-raw-dice")) continue;

    const roll = message.rolls[index];
    const dice = roll.dice.flatMap(die => die.results.filter(face => face.active).map(face => face.result));
    block.classList.add("macadabre-chat-raw-roll");
    block.dataset.tooltipText = roll.formula;
    if (!dice.length) continue;

    const doc = content.ownerDocument;
    const list = doc.createElement("ol");
    list.className = "macadabre-chat-dice macadabre-chat-raw-dice";
    list.setAttribute("aria-label", "Résultats des dés");
    for (const die of dice) list.append(createNeutralDie(doc, die));
    result.prepend(list);
    block.classList.toggle("macadabre-chat-single-die", dice.length === 1 && dice[0] === roll.total);
  }
}

function createNeutralDie(doc, value) {
  const item = doc.createElement("li");
  item.className = "macadabre-chat-die";
  const face = doc.createElement("span");
  face.setAttribute("role", "img");
  face.setAttribute("aria-label", `Dé ${value}`);
  face.textContent = value;
  item.append(face);
  return item;
}
