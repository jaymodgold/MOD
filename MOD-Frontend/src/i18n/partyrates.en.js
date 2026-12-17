// Currency rates of a bullion supplier/customer (B23).
export default {
  partyRates: {
    tab: 'Currency rates',
    intro: "This party's own exchange rate for a currency (1 unit in {{base}}). A currency with no rate here uses the company rate.",
    add: 'Add rate',
    new: 'New currency rate',
    edit: 'Edit {{code}} rate',
    rate: 'Rate ({{base}})',
    from: 'Applies from',
    fromHint: 'The rate stays in force until a newer one starts.',
    state: 'Now',
    inForce: 'In force',
    upcoming: 'Starts later',
    older: 'Replaced',
    empty: 'No own rates: the company rates are used.',
    companyToday: 'Company rate today: 1 unit = {{rate}} {{base}}.',
    noCompanyToday: 'No company rate today.',
    delete: 'Delete',
    sure: 'Delete this rate?',
    yesDelete: 'Yes, delete',
    deleted: 'Rate deleted.',
  },
};
