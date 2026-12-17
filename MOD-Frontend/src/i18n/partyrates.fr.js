// Taux de change d'un fournisseur/client lingots (B23).
export default {
  partyRates: {
    tab: 'Taux de change',
    intro: "Le taux de change propre à ce tiers pour une devise (1 unité en {{base}}). Une devise sans taux ici utilise le taux de la société.",
    add: 'Ajouter un taux',
    new: 'Nouveau taux de change',
    edit: 'Modifier le taux {{code}}',
    rate: 'Taux ({{base}})',
    from: "S'applique à partir du",
    fromHint: "Le taux reste en vigueur jusqu'à ce qu'un plus récent commence.",
    state: 'Maintenant',
    inForce: 'En vigueur',
    upcoming: 'Commence plus tard',
    older: 'Remplacé',
    empty: 'Aucun taux propre : les taux de la société sont utilisés.',
    companyToday: "Taux de la société aujourd'hui : 1 unité = {{rate}} {{base}}.",
    noCompanyToday: "Pas de taux de la société aujourd'hui.",
    delete: 'Supprimer',
    sure: 'Supprimer ce taux ?',
    yesDelete: 'Oui, supprimer',
    deleted: 'Taux supprimé.',
  },
};
