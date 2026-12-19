import * as service from './invoices.service.js';

export const list = async (req, res) => res.json(await service.list(req.user, req.valid.query));
export const get = async (req, res) => res.json({ data: await service.get(req.user, req.valid.params.id) });
export const create = async (req, res) => res.status(201).json({ data: await service.create(req.user, req.valid.body) });
export const createReception = async (req, res) => res.status(201).json({ data: await service.createReception(req.user, req.valid.body) });

export const revalue = async (req, res) => res.json({ data: await service.revalue(req.user, req.valid.params.id, req.valid.body) });
export const valuations = async (req, res) => res.json({ data: await service.valuations(req.user, req.valid.params.id) });

// 202 when the change waits for Finance approval.
const answer = (res, { invoice, pending }) => res.status(pending ? 202 : 200).json({ data: invoice, pending_approval: pending });
export const update = async (req, res) => answer(res, await service.update(req.user, req.valid.params.id, req.valid.body));
export const cancel = async (req, res) => answer(res, await service.cancel(req.user, req.valid.params.id, req.valid.body));
export const settlement = async (req, res) => res.json({ data: await service.settlement(req.user, req.valid.params.id) });
export const settle = async (req, res) => answer(res, await service.settle(req.user, req.valid.params.id));
export const openBars = async (req, res) => res.json({ data: await service.openBars(req.user, req.valid.query) });
export const openStock = async (req, res) => res.json({ data: await service.openStock(req.user, req.valid.query) });
export const reportSent = async (req, res) => res.json({ data: await service.markReportSent(req.user, req.valid.params.id, true) });
export const reportUnsent = async (req, res) => res.json({ data: await service.markReportSent(req.user, req.valid.params.id, false) });
