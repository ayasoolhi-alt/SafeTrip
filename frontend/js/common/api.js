window.SafeTripApi = (() => {
  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    let body = options.body;

    if (body !== undefined && typeof body !== 'string') {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetch(path, {
        method: options.method || 'GET',
        credentials: 'same-origin',
        headers,
        body,
      });
    } catch {
      const networkErr = new Error('Serveur inaccessible. Vérifiez votre connexion.');
      networkErr.status = 503;
      networkErr.code = 'UNAVAILABLE';
      throw networkErr;
    }

    if (response.status === 204) {
      return null;
    }

    let payload = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      payload = await response.json().catch(() => null);
    }

    if (!response.ok) {
      const errInfo = (payload && payload.error) || {};
      const err = new Error(errInfo.message || `Erreur HTTP ${response.status}`);
      err.status = response.status;
      err.code = errInfo.code || 'ERROR';
      throw err;
    }

    return payload;
  }

  return {
    request,
    get: (path) => request(path, { method: 'GET' }),
    post: (path, body, headers) => request(path, { method: 'POST', body, headers }),
    put: (path, body) => request(path, { method: 'PUT', body }),
    del: (path, body) => request(path, { method: 'DELETE', body }),
  };
})();
