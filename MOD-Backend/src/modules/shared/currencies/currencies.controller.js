import * as service from './currencies.service.js';

export const list = async (req, res) => res.json({ data: await service.listCurrencies(req.valid.query) });
export const create = async (req, res) => res.status(201).json({ data: await service.createCurrency(req.user, req.valid.body) });
export const update = async (req, res) =>
  res.json({ data: await service.updateCurrency(req.user, req.valid.params.id, req.valid.body) });
export const makeBase = async (req, res) => res.json({ data: await service.makeBase(req.user, req.valid.params.id) });
export async function remove(req, res) {
  await service.deleteCurrency(req.user, req.valid.params.id);
  res.status(204).end();
}

export const listRates = async (req, res) => res.json(await service.listRates(req.valid.query));
export const getRate = async (req, res) => res.json({ data: await service.getRate(req.valid.params.id) });
export const createRate = async (req, res) => res.status(201).json({ data: await service.createRate(req.user, req.valid.body) });
export const updateRate = async (req, res) =>
  res.json({ data: await service.updateRate(req.user, req.valid.params.id, req.valid.body) });
export async function deleteRate(req, res) {
  await service.deleteRate(req.user, req.valid.params.id);
  res.status(204).end();
}
export const lookup = async (req, res) => res.json({ data: await service.lookupRate(req.valid.query) });
