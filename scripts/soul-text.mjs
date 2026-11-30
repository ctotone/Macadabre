export function soulQuote(text) {
  const size = text.length > 140 ? "small" : text.length > 88 ? "compact" : "normal";
  return { text, size };
}

const infectionSuccessTexts = [
  "La plaie brûle, mais la pestilence ne trouve pas prise.",
  "Le froid remonte le bras, puis se retire avant d’atteindre le cœur.",
  "Le sang coule encore. La brûlure, elle, commence à passer.",
  "Sous le linge serré, la plaie retrouve le battement régulier du pouls."
];

const infectionFailureTexts = [
  "Sous la plaie, quelque chose s’éveille.",
  "Une chaleur sourde gagne le bras. La plaie bat à contretemps.",
  "Le froid s’enfonce sous la peau. Même près du feu, il demeure.",
  "La blessure a cessé de saigner. C’est alors qu’elle se remet à brûler."
];

const immediateTransformationTexts = [
  "Le regard s’éteint. La beste prend sa place.",
  "Le Docteur ouvre la bouche pour parler. La beste gronde à sa place.",
  "La main se crispe sur le masque. Quand elle le lâche, le regard a changé.",
  "Il y a un dernier souffle humain. Puis la beste se redresse."
];

const infectionCarrierTexts = [
  "Le mal s’est logé dans le sang. Reste à savoir quand il prendra le dessus.",
  "La brûlure se résorbe. Plus loin dans le bras, une veine palpite encore.",
  "Le Docteur tient debout. Sous le bandage, la peau reste froide.",
  "La pestilence a franchi la plaie. Elle se tait à présent."
];

const carrierWithoutTransformationTexts = [
  "La pestilence restera dans ton sang. La beste ne s’éveillera jamais.",
  "La malemort a trouvé refuge dans ton sang. Elle y restera sans te changer.",
  "La plaie laissera une marque. La beste ne viendra pas.",
  "Ton sang gardera la pestilence. Ton visage restera le tien."
];

const delayedTransformationTexts = [
  "Le compte à rebours a commencé. À la dernière étape, la peste réclamera son dû.",
  "Tu peux encore suivre la brigade. À la dernière étape, la beste rompra le silence.",
  "À chaque étape, le froid progresse sous ta peau. Tu sais où il s’arrêtera.",
  "Il reste du chemin avant que ta voix se brise. Au bout, la beste prendra le relais."
];

export function infectionCheckQuote(success) {
  return nextSoulQuote(success ? infectionSuccessTexts : infectionFailureTexts);
}

export function infectionIssue(face, { useFirstQuote = false } = {}) {
  const immediate = face === 1;
  const texts = immediate ? immediateTransformationTexts : infectionCarrierTexts;
  return {
    title: immediate ? "Transformation immédiate" : "Porteur de la pestilence",
    quote: useFirstQuote ? soulQuote(texts[0]) : nextSoulQuote(texts)
  };
}

export function infectionDelay(face) {
  return face === 1
    ? { title: "Porteur sans transformation", quote: nextSoulQuote(carrierWithoutTransformationTexts) }
    : { title: `Transformation dans ${face} hexagones`, quote: nextSoulQuote(delayedTransformationTexts) };
}

const stressSuccessTexts = [
  "La peur serre la gorge. Le souffle revient.",
  "Les mains tremblent, puis retrouvent leur aplomb.",
  "Un frisson remonte le dos. Les jambes tiennent.",
  "Le cœur cogne. Le geste, lui, reste précis.",
  "La panique monte jusqu’aux lèvres. Elle y reste.",
  "Sous le masque, un souffle lent suffit.",
  "Un instant, le monde vacille. Le regard se fixe.",
  "La sueur perle. Les pieds restent ancrés.",
  "Le cri reste au fond de la gorge.",
  "La terreur est là. Pourtant, le prochain pas vient."
];

const stressFailureTexts = [
  "Le souffle se brise. La peur prend le dessus.",
  "Chaque battement résonne trop fort. Quelque chose cède.",
  "Les mains se crispent. Le calme ne revient pas.",
  "Tout se resserre. Il n’y a plus que la peur."
];

const remainingTexts = new WeakMap();

export function stressCheckQuote(success) {
  return nextSoulQuote(success ? stressSuccessTexts : stressFailureTexts);
}

const heartAttackTexts = [
  "Le cœur cogne une dernière fois contre les côtes. Puis vient le silence.",
  "La main se crispe sur la poitrine. Le souffle s’arrête avant que le cri ne sorte.",
  "Le pouls s’emballe, trébuche et s’éteint. La peur a eu raison du cœur.",
  "Le sang bat aux tempes. Un dernier battement, et tout se tait."
];

const madnessTexts = [
  "Les voix familières deviennent étrangères. Quelque chose a cédé derrière le masque.",
  "Le regard s’égare. Le monde garde ses formes, mais perd son sens.",
  "Un rire s’échappe sous le masque. Même cette voix paraît étrangère.",
  "Le vrai et le faux se mêlent. Plus rien ne paraît certain."
];

function nextSoulQuote(texts) {
  let remaining = remainingTexts.get(texts);
  if (!remaining?.length) {
    remaining = [...texts];
    remainingTexts.set(texts, remaining);
  }
  const [text] = remaining.splice(Math.floor(Math.random() * remaining.length), 1);
  return soulQuote(text);
}

export function stressConsequenceQuote(decision) {
  return nextSoulQuote(decision === "heartAttack" ? heartAttackTexts : madnessTexts);
}
