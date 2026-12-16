const format = "application/x-macadabre-item";
const headings = { ability: "CAPACITÉS", skill: "COMPÉTENCE", equipment: "ÉQUIPEMENT" };
let dragged;

export function enableChatSharing(element, actor) {
  if (!actor.isOwner) return;
  for (const button of element.querySelectorAll(".macadabre-item-name")) {
    button.draggable = true;
    button.title = "Glisser dans le chat pour partager publiquement";
    button.ondragstart = event => {
      const item = actor.items.get(button.closest("[data-item-id]").dataset.itemId);
      if (!item) return;
      dragged = { actor, item };
      event.dataTransfer.setData(format, item.uuid);
      event.dataTransfer.setData("text/plain", JSON.stringify(item.toDragData()));
    };
    button.ondragend = () => { dragged = null; };
  }
}

function isChatTarget(event) {
  return dragged && event.dataTransfer.types.includes(format)
    && event.target.closest(".chat-log, .chat-form, .chat-input");
}

document.addEventListener("dragover", event => {
  if (!isChatTarget(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
}, true);

document.addEventListener("drop", event => {
  if (!isChatTarget(event)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const { actor, item } = dragged;
  dragged = null;
  if (!actor.isOwner || actor.items.get(item.id) !== item || event.dataTransfer.getData(format) !== item.uuid) return;
  const card = document.createElement("section");
  const heading = document.createElement("strong");
  heading.className = "macadabre-share-type";
  heading.textContent = headings[item.type];
  const title = document.createElement("strong");
  title.textContent = item.name;
  card.append(heading, document.createElement("br"), title);
  if (item.system.description?.trim()) {
    const description = document.createElement("p");
    description.style.whiteSpace = "pre-wrap";
    description.textContent = item.system.description;
    card.append(description);
  }
  void ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: card.outerHTML, whisper: [] })
    .catch(error => ui.notifications.error(error.message));
}, true);
