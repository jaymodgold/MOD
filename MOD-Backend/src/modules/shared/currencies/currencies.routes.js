import { Router } from 'express';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import * as c from './currencies.controller.js';
import * as v from './currencies.validation.js';

// Everyone reads; only Admin changes currencies and exchange rates (setup.manage).
const view = requirePermission(PERMISSIONS.SETUP_VIEW);
const manage = requirePermission(PERMISSIONS.SETUP_MANAGE);

export const currenciesRouter = Router();
currenciesRouter.use(signedIn);
currenciesRouter.get('/', view, validate({ query: v.listQuery }), c.list);
currenciesRouter.post('/', manage, validate({ body: v.createBody }), c.create);
currenciesRouter.patch('/:id', manage, validate({ params: v.idParams, body: v.updateBody }), c.update);
currenciesRouter.post('/:id/make-base', manage, validate({ params: v.idParams }), c.makeBase);
// Only a currency nothing has ever used (see service); otherwise it is made inactive.
currenciesRouter.delete('/:id', manage, validate({ params: v.idParams }), c.remove);

export const exchangeRatesRouter = Router();
exchangeRatesRouter.use(signedIn);
exchangeRatesRouter.get('/', view, validate({ query: v.ratesQuery }), c.listRates);
exchangeRatesRouter.get('/lookup', view, validate({ query: v.lookupQuery }), c.lookup);
exchangeRatesRouter.get('/:id', view, validate({ params: v.idParams }), c.getRate);
exchangeRatesRouter.post('/', manage, validate({ body: v.rateCreateBody }), c.createRate);
exchangeRatesRouter.patch('/:id', manage, validate({ params: v.idParams, body: v.rateUpdateBody }), c.updateRate);
exchangeRatesRouter.delete('/:id', manage, validate({ params: v.idParams }), c.deleteRate);
