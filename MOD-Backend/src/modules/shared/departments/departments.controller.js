import * as service from './departments.service.js';

export const list = async (req, res) => res.json({ data: await service.list(req.valid.query) });
export const get = async (req, res) => res.json({ data: await service.get(req.valid.params.id) });
export const create = async (req, res) => res.status(201).json({ data: await service.create(req.user, req.valid.body) });
export const update = async (req, res) =>
  res.json({ data: await service.update(req.user, req.valid.params.id, req.valid.body) });
