const directory = "systems/macadabre/assets/fiche/portraits";
const fallback = Array.from({ length: 10 }, (_, i) =>
  `${directory}/docteur-${String(i + 1).padStart(2, "0")}.webp`);

export function doctorPortraits(files) {
  return files.filter(path => typeof path === "string" && path.startsWith(directory + "/")
    && /^docteur-(?!mort\.webp$)[^/]+\.webp$/i.test(path.slice(directory.length + 1))).sort();
}

export function randomPortrait() {
  const saved = game.settings?.settings.has("macadabre.doctorPortraits")
    ? game.settings.get("macadabre", "doctorPortraits") : [];
  const pool = saved.length ? saved : fallback;
  return pool[Math.floor(Math.random() * pool.length)];
}

export async function refreshPortraits() {
  if (!game.user.isActiveGM) return;
  const { files } = await foundry.applications.apps.FilePicker.implementation.browse("data", directory);
  const pool = doctorPortraits(files);
  if (!pool.length) throw new Error("Aucun portrait de Docteur trouvé.");
  if (JSON.stringify(pool) !== JSON.stringify(game.settings.get("macadabre", "doctorPortraits"))) {
    await game.settings.set("macadabre", "doctorPortraits", pool);
  }
}
