// « Lire le certificat » sur un lot de laboratoire envoyé (B25).
export default {
  certRead: {
    button: 'Lire le certificat',
    title: 'Lire le certificat du laboratoire',
    text: 'Ajoutez le certificat du laboratoire (un PDF ou des photos de ses pages). La pureté de chaque barre est lue et rapprochée des barres de ce lot pour vérification ; rien n’est enregistré pour l’instant.',
    kinds: 'PDF ou photos des pages du certificat (10 fichiers maximum)',
    choose: 'Choisir les fichiers du certificat',
    read: 'Lire le certificat',
    reviewTitle: 'Vérifier la lecture',
    reviewText: 'Décochez les pages à ignorer. Enregistrer joint le fichier et saisit les résultats, comme Importer les résultats.',
    table: 'Résultats du certificat',
    use: 'Utiliser',
    useRow: 'Utiliser la page {{page}}',
    barOf: 'Barre de la page {{page}}',
    purityOf: 'Pureté ‰ de la page {{page}}',
    chooseBar: 'Choisir la barre',
    none: 'Aucun certificat trouvé dans ces fichiers.',
    errBar: 'Choisissez la barre.',
    errTwice: 'Cette barre est utilisée deux fois.',
    errPurity: 'La pureté doit être comprise entre 0 et 1000 avec 2 décimales au plus.',
  },
};
