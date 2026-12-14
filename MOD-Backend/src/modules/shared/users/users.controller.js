import * as service from './users.service.js';

export const list = async (req, res) => res.json({ data: await service.list(req.valid.query) });
export const get = async (req, res) => res.json({ data: await service.get(req.valid.params.id) });
export const roles = async (_req, res) => res.json({ data: await service.listRoles() });

export async function create(req, res) {
  res.status(201).json({ data: await service.create(req.user, req.valid.body) });
}

export async function update(req, res) {
  res.json({ data: await service.update(req.user, req.valid.params.id, req.valid.body) });
}

export async function setRoles(req, res) {
  res.json({ data: await service.setRoles(req.user, req.valid.params.id, req.valid.body.roles) });
}

export async function resetPassword(req, res) {
  await service.resetPassword(req.user, req.valid.params.id, req.valid.body.temporary_password);
  res.status(204).end();
}
