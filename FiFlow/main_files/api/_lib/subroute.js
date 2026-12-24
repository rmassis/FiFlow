// api/_lib/subroute.js
// Utilitário para extração de sub-rota em Serverless Functions consolidadas

export function getSubroute(req, prefix, validSubroutes = null) {
  let parsed = null;
  try {
    parsed = new URL(req.url || '', 'http://localhost');
    const pathname = parsed.pathname || '';
    const regex = new RegExp(`^/api/${prefix}/([^/?#]+)`);
    const match = pathname.match(regex);
    if (match && match[1]) {
      return match[1].replace(/\.js$/i, '');
    }
  } catch (e) {}

  const keys = ['action', 'resource', 'subpath', 'provider', 'path'];
  const rawValues = [];
  if (req.query) {
    for (const key of keys) {
      if (req.query[key] !== undefined) rawValues.push(req.query[key]);
    }
  }
  if (parsed) {
    for (const key of keys) {
      const all = parsed.searchParams.getAll(key);
      if (all.length) rawValues.push(...all);
    }
  }

  const tokens = rawValues
    .flatMap((v) => (Array.isArray(v) ? v : [v]))
    .flatMap((v) => String(v || '').split(','))
    .map((v) => v.split('/')[0].trim())
    .filter(Boolean);

  if (Array.isArray(validSubroutes) && validSubroutes.length > 0) {
    const matched = tokens.find((t) => validSubroutes.includes(t));
    if (matched) return matched;
  }

  return tokens[0] || '';
}
