import * as service from './receptions.service.js';

export const list = async (req, res) => res.json(await service.list(req.user, req.valid.query));
export const get = async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) });
export const create = async (req, res) => res.status(201).json({ data: await service.create(req.user, req.valid.body) });
export const update = async (req, res) => res.json({ data: await service.update(req.user, req.valid.params.id, req.valid.body) });
export const cancel = async (req, res) => res.json({ data: await service.cancel(req.user, req.valid.params.id, req.valid.body) });

export const sendToLab = async (req, res) =>
  res.json({ data: await service.sendToLab(req.user, req.valid.params.id, req.valid.body.item_ids) });
export const addItem = async (req, res) =>
  res.status(201).json({ data: await service.addItem(req.user, req.valid.params.id, req.valid.body) });
export const updateItem = async (req, res) =>
  res.json({ data: await service.updateItem(req.user, req.valid.params.id, req.valid.params.itemId, req.valid.body) });
export const removeItem = async (req, res) =>
  res.json({ data: await service.removeItem(req.user, req.valid.params.id, req.valid.params.itemId) });
export const setCountingReport = async (req, res) =>
  res.json({ data: await service.setCountingReport(req.user, req.valid.params.id, req.valid.params.itemId, req.valid.body) });
