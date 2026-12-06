// The portable dispatcher runs the same synchronous route handlers as Express.
export function Router() {
  const routes = [];
  for (const method of ['get', 'post', 'put']) {
    routes[method] = (path, handle) => routes.push({ method: method.toUpperCase(), parts: path.split('/'), handle });
  }
  return routes;
}

export function dispatch(routes, method, url, body, user, key) {
  const [path, search = ''] = url.split('?');
  const parts = path.split('/');
  const query = Object.create(null);
  for (const pair of search.split('&').filter(Boolean)) {
    const [name, value = ''] = pair.split('=');
    query[decodeURIComponent(name)] = decodeURIComponent(value.replace(/\+/g, ' '));
  }
  for (const route of routes) {
    if (route.method !== method || route.parts.length !== parts.length) continue;
    const params = {};
    if (!route.parts.every((part, index) => {
      if (part[0] !== ':') return part === parts[index];
      params[part.slice(1)] = parts[index];
      return true;
    })) continue;
    let result;
    const response = { json(value) { result = value; }, send(value) { result = value; }, type() { return this; }, set() { return this; } };
    route.handle({ params, query, body, user, get: () => key }, response);
    return result;
  }
  throw Object.assign(new Error('Operação indisponível.'), { status: 404 });
}
