import * as service from './approvals.service.js';

export const list = async (req, res) => res.json(await service.list(req.user, req.valid.query));
export const counts = async (req, res) => res.json({ data: await service.counts(req.user) });
export const get = async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) });

export const decide = async (req, res) =>
  res.json({ data: await service.decide(req.user, req.valid.params.id, req.valid.body) });

export const bulkApprove = async (req, res) => res.json({ data: await service.bulkApprove(req.user, req.valid.body) });

export const resubmit = async (req, res) =>
  res.json({ data: await service.resubmit(req.user, req.valid.params.id, req.valid.body) });

export const cancel = async (req, res) =>
  res.json({ data: await service.cancel(req.user, req.valid.params.id, req.valid.body) });

export const reopen = async (req, res) =>
  res.json({ data: await service.reopen(req.user, req.valid.params.id, req.valid.body) });
