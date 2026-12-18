// "Read certificate" on a sent lab lot (B25).
export default {
  certRead: {
    button: 'Read certificate',
    title: 'Read the lab certificate',
    text: 'Add the lab certificate (a PDF, or photos of its pages). The purity of each bar is read and matched to the bars of this lot for you to check; nothing is saved yet.',
    kinds: 'PDF or photos of the certificate pages (up to 10 files)',
    choose: 'Choose certificate files',
    read: 'Read the certificate',
    reviewTitle: 'Check what was read',
    reviewText: 'Untick any page you do not want. Save attaches the file and records the results, like Import results.',
    table: 'Certificate results',
    use: 'Use',
    useRow: 'Use page {{page}}',
    barOf: 'Bar for page {{page}}',
    purityOf: 'Purity ‰ of page {{page}}',
    chooseBar: 'Choose the bar',
    none: 'No certificate was found in these files.',
    errBar: 'Choose the bar.',
    errTwice: 'This bar is used twice.',
    errPurity: 'Purity must be between 0 and 1000 with at most 2 decimals.',
  },
};
