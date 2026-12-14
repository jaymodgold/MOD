/** Shows server field errors (VALIDATION) next to the right inputs. */
export function applyServerErrors(err, setError) {
  for (const f of err?.fields ?? []) setError(String(f.path).split('.')[0], { type: 'server', message: f.message });
}
