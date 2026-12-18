window.EcoApi = (() => {
  async function request(url, options = {}) {
    const config = {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    };

    const res = await fetch(url, config);
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      const msg = (data && data.error) || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return data;
  }

  function qs(params) {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') {
        search.set(k, String(v));
      }
    }
    const str = search.toString();
    return str ? `?${str}` : '';
  }

  return {
    getFactors: () => request('/api/factors'),
    getUsers: () => request('/api/users'),
    createUser: (payload) =>
      request('/api/users', { method: 'POST', body: JSON.stringify(payload) }),
    updateUser: (id, payload) =>
      request(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
    getDashboard: (params) => request(`/api/dashboard${qs(params)}`),
    getRecords: (category, params) => request(`/api/records/${category}${qs(params)}`),
    createRecord: (category, payload) =>
      request(`/api/records/${category}`, { method: 'POST', body: JSON.stringify(payload) }),
    updateRecord: (category, id, payload) =>
      request(`/api/records/${category}/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
    deleteRecord: (category, id) =>
      request(`/api/records/${category}/${id}`, { method: 'DELETE' }),
    getCoach: (params) => request(`/api/coach${qs(params)}`),
    getReports: (params) => request(`/api/reports${qs(params)}`),
    getHistory: (params) => request(`/api/history${qs(params)}`)
  };
})();
