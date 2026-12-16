const soulIllustrations = {
  transformation: {
    label: "Transformation immédiate",
    imageFile: "visuel_transformation.webp",
    soundFile: "sound_transformation.mp3"
  },
  mort: { label: "Mort", imageFile: "visuel_crise.webp", soundFile: "sound_crise.mp3" },
  folie: { label: "Folie", imageFile: "visuel_folie.webp", soundFile: "sound_folie.mp3" }
};
const illustrations = {
  ...soulIllustrations,
  doctorDeath: { label: "Mort du Docteur", imageFile: "visuel_mort.webp", soundFile: soulIllustrations.mort.soundFile }
};
export const soulOverlayChoices = [
  { action: "doctorDeath", label: "Mort", image: "icone_mort.webp" },
  { action: "mort", label: "Crise cardiaque", image: "icone_crise.webp" },
  { action: "folie", label: "Folie", image: "icone_folie.webp" },
  { action: "transformation", label: "Transformation", image: "icone_transformation.webp" }
];
const stressEffects = { heartAttack: "mort", madness: "folie" };
const assetDirectory = new URL("../assets/animations/", import.meta.url);
const volumeSetting = "soulOverlayVolume";
const shown = new Set();
const queue = [];
let active;

Hooks.once("init", () => {
  game.settings.register("macadabre", volumeSetting, {
    name: "Volume des sons d’animation",
    hint: "Règle le volume des illustrations pour toute la table, y compris les aperçus de la macro. À 0 %, les illustrations restent silencieuses.",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 100, step: 1 },
    default: 15
  });
});

function createOverlaySound(soundFile) {
  const audio = game.audio;
  const src = new URL(soundFile, assetDirectory).href;
  return audio?.environment && audio.create({ src, context: audio.environment, singleton: false });
}

Hooks.once("ready", () => {
  const soundFiles = new Set(Object.values(illustrations).map(({ soundFile }) => soundFile));
  for (const soundFile of soundFiles) {
    void createOverlaySound(soundFile)?.load().catch(() => {});
  }
});

function warnAudio(error) {
  console.warn("Macadabre | Lecture du son de l’illustration", error);
}

function playOverlaySound(soundFile) {
  if (game.settings.get("macadabre", volumeSetting) === 0) return;
  const sound = createOverlaySound(soundFile);
  if (!sound) return;

  let cancelled = false;
  void sound.load().then(() => {
    if (cancelled || game.audio.locked) return;
    const volume = game.settings.get("macadabre", volumeSetting) / 100;
    if (volume > 0) return sound.play({ volume, loop: false });
  }).catch(warnAudio);

  return (fade = 0) => {
    cancelled = true;
    void sound.stop({ fade }).catch(warnAudio);
  };
}

function isPublic(message) {
  return message?.isContentVisible === true && !message.blind && !message.whisper.length;
}

function setVisible(dialog, visible) {
  dialog.classList.toggle("is-visible", visible);
  const transitions = dialog.getAnimations({ subtree: true })
    .filter(animation => animation.transitionProperty === "opacity");
  return Promise.allSettled(transitions.map(animation => animation.finished));
}

async function showOverlay(job) {
  const { id, effect } = job;
  const { label, imageFile, soundFile } = illustrations[effect];
  const image = new Image();
  image.alt = "";
  image.src = new URL(imageFile, assetDirectory).href;
  const loaded = await image.decode().then(() => true, () => false);
  if (job.interrupted) return;
  if (id && !isPublic(game.messages.get(id))) return;

  const dialog = document.createElement("dialog");
  dialog.className = "macadabre-soul-overlay";
  dialog.setAttribute("aria-label", label);
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.setAttribute("aria-label", `${label} — fermer`);
  if (loaded) dismiss.append(image);
  else dismiss.textContent = label;
  dialog.append(dismiss);
  if (game.user.isGM) {
    const change = document.createElement("button");
    change.className = "macadabre-change-animation";
    change.type = "button";
    change.textContent = "Changer d’animation";
    change.onclick = event => {
      event.stopPropagation();
      void game.macadabre.openSoulOverlayPicker();
    };
    dialog.append(change);
  }
  document.body.append(dialog);

  const listeners = new AbortController();
  let stopSound;
  try {
    dialog.showModal();
    await new Promise(resolve => {
      let timer;
      let closing = false;
      const close = async () => {
        if (closing) return;
        closing = true;
        clearTimeout(timer);
        stopSound?.(120);
        await setVisible(dialog, false);
        if (dialog.open) dialog.close();
      };
      job.interrupt = () => {
        dialog.classList.add("is-interrupted");
        void close();
      };
      dialog.addEventListener("click", close);
      dialog.addEventListener("cancel", event => {
        event.preventDefault();
        void close();
      });
      window.addEventListener("keydown", event => {
        if (event.key !== "Escape" || !dialog.contains(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        void close();
      }, { capture: true, signal: listeners.signal });
      dialog.addEventListener("close", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });

      dialog.getBoundingClientRect();
      void setVisible(dialog, true).then(() => {
        if (dialog.open && !closing) timer = setTimeout(close, 10_000);
      });
      try {
        stopSound = playOverlaySound(soundFile);
      } catch (error) {
        warnAudio(error);
      }
    });
  } finally {
    stopSound?.();
    listeners.abort();
    dialog.remove();
  }
}

async function showQueuedOverlays() {
  while (queue.length) {
    const job = active = queue.shift();
    try {
      await showOverlay(job);
    } catch (error) {
      console.warn("Macadabre | Affichage de la surimpression", error);
    } finally {
      job.resolve();
    }
  }
  active = null;
}

function enqueueOverlay(effect, id) {
  return new Promise(resolve => {
    queue.push({ effect, id, resolve });
    if (!active) void showQueuedOverlays();
  });
}

export async function previewSoulOverlay(effect) {
  if (typeof effect !== "string" || !Object.hasOwn(illustrations, effect)) {
    throw new RangeError(`Illustration inconnue. Valeurs possibles : ${Object.keys(illustrations).join(", ")}.`);
  }
  return new Promise(resolve => {
    // Garder les conséquences de jets en attente, remplacer les choix MJ en rafale.
    if (queue[0]?.manual) queue.shift().resolve();
    queue.unshift({ effect, resolve, manual: true });
    if (!active) return void showQueuedOverlays();
    active.interrupted = true;
    active.interrupt?.();
  });
}

export function playDoctorDeathOverlay() {
  return enqueueOverlay("doctorDeath");
}

export function playSoulOverlay(message, changes) {
  if (!isPublic(message) || shown.has(message.id)) return;
  const delta = changes.flags?.macadabre?.soulWorkflow;
  if (!delta) return;
  const workflow = message.getFlag("macadabre", "soulWorkflow");
  let effect;
  if (workflow?.kind === "infection" && delta.issue === 1 && workflow.issue === 1) {
    effect = "transformation";
  } else if (workflow?.kind === "stress" && workflow.stress?.face === 1 && !workflow.stress.needsDecision) {
    const outcome = delta.stress?.outcome;
    if (Object.hasOwn(stressEffects, outcome) && outcome === workflow.stress.outcome) effect = stressEffects[outcome];
  }
  if (!effect) return;
  shown.add(message.id);
  void enqueueOverlay(effect, message.id);
}
