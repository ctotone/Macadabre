export const outcomes = [
  { value: "success", label: "Réussite", mark: "✓" },
  { value: "failure", label: "Échec", mark: "✕" },
  { value: "neutral", label: "Neutre", mark: "−" }
];

export function newEncounter() {
  return { round: 1, rows: [], visibility: "all" };
}

export function addParticipant(state, actor) {
  if (actor?.type !== "character" || !["doctor", "ally"].includes(actor.system.mode)) return false;
  if (state.rows.some(row => row.id === actor.id)) return false;
  state.rows.push({ id: actor.id, name: actor.name, img: actor.img, start: state.round, results: [] });
  return true;
}

function roundComplete(state) {
  return state.rows.length > 0 && state.rows.every(row => row.results[state.round - row.start]);
}

export function advanceRound(state, nextRound) {
  if (nextRound !== state.round + 1 || !roundComplete(state)) return false;
  state.round = nextRound;
  return true;
}

export function removeParticipant(state, id) {
  state.rows = state.rows.filter(row => row.id !== id);
  if (!state.rows.length) state.round = 1;
}

export function recordResult(state, id, round, value) {
  const row = state.rows.find(entry => entry.id === id);
  if (!row || !Number.isInteger(round) || round < row.start || round > state.round) return false;
  if (value === null) {
    if (round !== state.round || !row.results[round - row.start]) return false;
  } else if (!outcomes.some(choice => choice.value === value)) return false;
  row.results[round - row.start] = value;
  return true;
}

// Only this projection may be shared with players.
export function roundView(state) {
  return { round: state.round, portraits: state.rows.map(({ name, img, start, results }) =>
    ({ name, img, result: results[state.round - start] ?? null })) };
}

function scoreDots(count) {
  return Array.from({ length: Math.max(3, count) }, (_, index) => index < count);
}

export function tableView(state, editing) {
  const rounds = Array.from({ length: state.round }, (_, i) => i + 1);
  const rows = state.rows.map(row => {
    const successes = row.results.filter(value => value === "success").length;
    const failures = row.results.filter(value => value === "failure").length;
    const cells = rounds.map(round => {
      const choice = outcomes.find(item => item.value === row.results[round - row.start]);
      return { round, absent: round < row.start, choice, current: round === state.round,
        editing: editing?.id === row.id && editing.round === round };
    });
    return { ...row, cells, successes, failures, successDots: scoreDots(successes), failureDots: scoreDots(failures) };
  });
  return { rows, rounds, outcomes, round: state.round,
    nextRound: roundComplete(state) ? state.round + 1 : null,
    played: rows.filter(row => row.cells.at(-1).choice).length,
    shared: state.visibility === "all", hidden: state.visibility === "off" };
}
