import * as service from './rates.service.js';

export const list = async (req, res) => res.json(await service.list(req.valid.query));
export const current = async (req, res) => res.json({ data: await service.current(req.valid.query) });
export const lookup = async (req, res) => res.json({ data: await service.lookup(req.valid.query) });

export async function create(req, res) {
  const [row] = await service.createMany(req.user, [req.valid.body]);
  res.status(201).json({ data: row });
}

export async function createBatch(req, res) {
  res.status(201).json({ data: await service.createMany(req.user, req.valid.body.rates) });
}
