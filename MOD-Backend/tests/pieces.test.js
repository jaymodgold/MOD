import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { completeItem, sampleWeights, stockWeights } from '../src/modules/bullion/receptions/pieces.js';

describe('piece calculations (unit)', () => {
  test('net = gross when empty; karat gives purity; fine = net x purity', () => {
    const i = completeItem('gold', { item_type: 'bar', declared_gross_weight_g: '1000.5', declared_karat: '22' });
    assert.equal(i.declared_net_weight_g, '1000.5');
    assert.equal(i.declared_purity_pct, '91.667');
    assert.equal(i.declared_fine_weight_g, '917.128'); // 1000.5 x 91.667 / 100 = 917.1283
  });

  test('typed values are never overwritten', () => {
    const i = completeItem('gold', { declared_gross_weight_g: '100', declared_net_weight_g: '99', declared_purity_pct: '99.5', declared_fine_weight_g: '98' });
    assert.equal(i.declared_net_weight_g, '99');
    assert.equal(i.declared_fine_weight_g, '98');
    assert.equal(i.declared_karat, '23.88');
  });

  test('density test: density and an estimated purity (18K gold-silver is about 75%)', () => {
    // 75% gold + 25% silver has density about 15.961; dry 100 g -> 93.735 g in water.
    const i = completeItem('gold', { office_gross_weight_g: '100', office_water_weight_g: '93.735' });
    assert.equal(i.office_density, '15.9617');
    const purity = Number(i.office_purity_pct);
    assert.ok(purity > 74.9 && purity < 75.1, `purity ${purity}`);
    assert.ok(i.office_fine_weight_g);
  });

  test('bad inputs are refused', () => {
    assert.throws(() => completeItem('gold', { office_gross_weight_g: '100', office_water_weight_g: '100' }), { code: 'BAD_WATER_WEIGHT' });
    assert.throws(() => completeItem('gold', { declared_gross_weight_g: '10', declared_net_weight_g: '11' }), { code: 'NET_ABOVE_GROSS' });
    assert.throws(() => completeItem('gold', { sample_weight_g: '2' }), { code: 'SAMPLE_DISPOSITION' });
    assert.throws(
      () => completeItem('gold', { weight_before_sampling_g: '100', weight_after_sampling_g: '99', sample_weight_g: '2', sample_disposition: 'kept' }),
      { code: 'SAMPLING_WEIGHTS' },
    );
  });

  test('net loss = before - after - sample', () => {
    const i = completeItem('gold', { weight_before_sampling_g: '1000', weight_after_sampling_g: '997.5', sample_weight_g: '2.3', sample_disposition: 'kept' });
    assert.equal(i.net_loss_g, '0.2');
  });

  test('stock uses the best known values and is reduced by sampling', () => {
    const item = completeItem('gold', {
      declared_gross_weight_g: '1000',
      declared_purity_pct: '99',
      office_gross_weight_g: '1000',
      office_purity_pct: '98.5',
      weight_before_sampling_g: '1000',
      weight_after_sampling_g: '997.5',
      sample_weight_g: '2.3',
      sample_disposition: 'kept',
    });
    const w = stockWeights(item, null);
    assert.equal(w.source, 'office');
    assert.equal(w.net_weight_g, '997.5');
    assert.equal(w.fine_weight_g, '982.538'); // 997.5 x 98.5%
    const lab = stockWeights(item, { purity_pct: '99.12' });
    assert.equal(lab.source, 'lab');
    assert.equal(lab.purity_pct, '99.12');
    const s = sampleWeights(item, w.purity_pct);
    assert.deepEqual(s, { gross_weight_g: '2.3', net_weight_g: '2.3', purity_pct: '98.5', fine_weight_g: '2.266' });
    assert.equal(sampleWeights({ ...item, sample_disposition: 'returned' }, '98.5'), null);
  });
});
