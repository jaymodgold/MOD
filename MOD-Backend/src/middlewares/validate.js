// Validates request parts with Zod and stores the clean values in req.valid.
// (Express 5 makes req.query read-only, so parsed values are not written back.)
export const validate = (schemas) => (req, _res, next) => {
  req.valid = {};
  for (const part of ['params', 'query', 'body']) {
    if (schemas[part]) req.valid[part] = schemas[part].parse(req[part] ?? {});
  }
  next();
};
