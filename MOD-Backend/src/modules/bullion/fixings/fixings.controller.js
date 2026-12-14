import * as service from './fixings.service.js';

export const list = async (req, res) => res.json(await service.list(req.user, req.valid.query));
export const get = async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) });
export const suggestedRate = async (req, res) => res.json({ data: await service.suggestedRate(req.valid.query) });
export const openInvoices = async (req, res) => res.json({ data: await service.openInvoices(req.user, req.valid.query) });
export const create = async (req, res) => res.status(201).json({ data: await service.create(req.user, req.valid.body) });
export const update = async (req, res) => res.json({ data: await service.update(req.user, req.valid.params.id, req.valid.body) });
export const addAllocation = async (req, res) => res.status(201).json({ data: await service.addAllocation(req.user, req.valid.params.id, req.valid.body) });
export const autoAllocate = async (req, res) => res.json({ data: await service.autoAllocate(req.user, req.valid.params.id) });
export const removeAllocation = async (req, res) =>
  res.json({ data: await service.removeAllocation(req.user, req.valid.params.id, req.valid.params.allocId) });

// 202 when the cancel waits for Finance approval.
export const cancel = async (req, res) => {
  const { fixing, pending } = await service.cancel(req.user, req.valid.params.id, req.valid.body);
  res.status(pending ? 202 : 200).json({ data: fixing, pending_approval: pending });
};
