const creationIconNames = {
  ability: "capacite", skill: "competence", profile: "profil", specialization: "specialisation",
  aspiration: "aspiration", stressReaction: "reaction-au-stress"
};

export function catalogItemImage(type, name) {
  if (type !== "equipment") return `systems/macadabre/assets/compendium/icone/${creationIconNames[type]}.webp`;
  const filename = name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `systems/macadabre/assets/equipement/${filename}.webp`;
}

const profiles = {
  cobaye: {
    name: "Cobaye", soul: 3, body: 6, mind: 3,
    ability: ["Résistance du Cobaye", "Une fois par partie, le Cobaye peut survivre à 0 Corps. À −1, il meurt."],
    skills: ["Survie"],
    equipment: []
  },
  student: {
    name: "Étudiant", soul: 5, body: 4, mind: 3,
    ability: ["Questions à la Comtesse", "Par partie, le Docteur dispose de 1d6 questions auxquelles la Comtesse répond par oui ou non."],
    skills: ["Lire & écrire", "Observation", "Connaissances théoriques médicales"],
    equipment: ["Grimoires vierges", "Plume et encrier"]
  },
  professor: {
    name: "Professeur", soul: 4, body: 4, mind: 4,
    ability: ["Réussite au prix du Corps", "Une fois par partie, dépenser 1 point de Corps pour réussir une action."],
    skills: ["Lire & écrire", "Baratinage", "Connaissances pratiques médicales"],
    equipment: ["Carnet de notes", "Plume et encrier"]
  },
  expert: {
    name: "Expert", soul: 3, body: 4, mind: 5,
    ability: ["Sang-froid de l’Expert", "Une fois par partie, ignorer une réaction au stress."],
    skills: ["Lire & écrire", "Sait tout ou presque", "Connaissances pratiques médicales"],
    equipment: ["Encyclopédies"]
  },
  independent: {
    name: "Indépendant", soul: 4, body: 4, mind: 4,
    ability: ["Renverser l’issue d’un combat", "Une fois par partie, changer l’issue d’un combat que la Comtesse vient de décrire, sauf celle du combat final."],
    skills: ["Débrouillardise", "Connaissances médicales"],
    equipment: ["Rapière"]
  }
};

export const specializations = {
  pious: {
    name: "Pieu",
    ability: ["Rétablissement complet", "Une fois par partie, rendre tous ses points de Corps à une personne, y compris soi-même."],
    skills: ["Connaissances religieuses", "Prières"],
    equipment: ["Chapelet", "Bible de Solaria", "Fouet épineux"]
  },
  hypnotist: {
    name: "Hypnotiseur",
    ability: ["Permutation des caractéristiques", "Une fois par partie, permuter définitivement les niveaux actuels de caractéristiques d’une personne, y compris soi-même."],
    skills: ["Résistance à la domination mentale", "Psychologie"],
    equipment: ["Pendule"]
  },
  animalHandler: {
    name: "Maître-animal",
    ability: ["Appel des animaux dressés", "Les animaux dressés peuvent venir en aide au Docteur pendant une scène. Le groupe partage 4 points entre Corps et Esprit."],
    skills: ["Connaissances des animaux", "Dressage"],
    equipment: ["Nourriture pour animaux", ["Sifflet", "Sert à appeler les animaux dressés du Maître-animal."]]
  },
  practitioner: {
    name: "Praticien",
    ability: ["Amputation d’urgence", "Une fois par partie, amputer une personne tout juste contaminée. Elle perd définitivement 1 point de Corps et écarte le risque d’infection lié à cette contamination."],
    skills: ["Chirurgie médiévale", "Gestes précis"],
    equipment: ["Outils propres", "Bandages", "Désinfectants"]
  },
  chemist: {
    name: "Chimiste",
    ability: ["Préparation de secours", "Une fois par partie, éviter une blessure pour le tour grâce à une préparation inflammable, fumigène ou paralysante."],
    skills: ["Habile", "Connaissances chimiques"],
    equipment: [
      ["Potions prêtes à jeter", "Après chaque lancer, jeter 1d6. Au-dessus de l’Esprit du Docteur, il ne lui reste plus de potion préparée."],
      "Outils de chimie", "Tubes à essai", "Alambiques"
    ]
  },
  drugUser: {
    name: "Drogué",
    ability: ["Détachement", "Une fois par partie, ignorer entièrement une réaction au stress."],
    skills: ["Résistance aux drogues", "Connaissances des herbacées"],
    equipment: ["Pharmacopée", "Mandragore", "Matériel pour décoctions"]
  }
};

export const tables = [
  { field: "sex", label: "Genre", faces: ["Intersexe", "Femme", "Femme", "Homme", "Homme", "Au choix de la Comtesse"] },
  { field: "profile", label: "Profil", faces: ["cobaye", "student", "professor", "professor", "expert", "independent"], entries: profiles },
  {
    field: "specialization", label: "Spécialisation", entries: specializations,
    faces: ["pious", "hypnotist", "animalHandler", "practitioner", "chemist", "drugUser"]
  },
  {
    field: "aspiration", label: "Aspiration", faces: [
      { name: "Ego", description: "Le Docteur veut effacer une humiliation en prouvant sa valeur au sein de la brigade." },
      { name: "Désir de mort", description: "Éprouvé par un drame ou las de vivre, le Docteur affronte le danger sans se soucier de sa survie." },
      { name: "Sapience", description: "Le Docteur cherche à enrichir son savoir et à percer des secrets encore inconnus." },
      { name: "Challenge", description: "Le Docteur veut se mesurer au danger, surmonter ses peurs et affronter des adversaires." },
      { name: "Humanité", description: "Le Docteur veut porter secours aux civils, venir en aide aux plus démunis et rétablir la paix." },
      { name: "Dette", description: "Le Docteur doit survivre pour honorer une dette, rembourser des frais ou mettre ses proches à l’abri du besoin." }
    ]
  },
  {
    field: "stressReaction", label: "Réaction au stress", faces: [
      { name: "Crohn", description: "Le Docteur se souille et utilise le Corps à la place de l’Esprit jusqu’à la fin de la scène." },
      { name: "Tremblotant", description: "Le Docteur tremble. Jusqu’à la fin de la scène, il doit relancer une fois chaque jet réussi." },
      { name: "Lâche", description: "Le Docteur quitte aussitôt la scène et reste caché jusqu’à ce qu’elle se termine." },
      { name: "Charlatan", description: "Jusqu’à la fin de la scène, le Docteur ne peut utiliser aucune des compétences inscrites sur sa fiche." },
      { name: "Hystérique", description: "Le Docteur hallucine et confond alliés et ennemis jusqu’à la fin de la scène. Après chaque action, il fait un jet d’Esprit. Un échec change l’action voulue, par exemple en visant la mauvaise personne." },
      { name: "Masochiste", description: "Le Docteur se mutile et perd immédiatement 1 point de Corps. Il meurt si cette perte ramène son Corps à 0." }
    ]
  }
];

export const standardGear = [
  "Chapeau", "Bec de médecin", ["Lunettes protectrices", "Lunettes de protection en verre."],
  "Tunique de toile cirée", ["Manteau de cuir", "Long manteau de cuir."], "Épée courte",
  ["Besace de médecin", "Contient les outils de médecine de la brigade, notamment une baguette, un clystère et une lame pour les saignées."],
  ["Fioles et décoctions", "Comprend de la thériaque, un contrepoison romain."]
];
