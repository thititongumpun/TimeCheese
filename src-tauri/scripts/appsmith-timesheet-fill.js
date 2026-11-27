(() => {
  // Duo SSO interjects an "Update macOS" nag page — auto-click "Skip for now" when it shows.
  (function autoSkipDuo() {
    let tries = 60;
    const t = setInterval(() => {
      const el = [...document.querySelectorAll('a, button')]
        .find((n) => n.textContent.trim() === 'Skip for now');
      if (el) { el.click(); clearInterval(t); }
      else if (--tries <= 0) clearInterval(t);
    }, 500);
  })();

  // Reuse path: when the window already exists (user stays logged in), Rust evals this in
  // the top frame with fresh rows instead of rebuilding the window (which would force a
  // full SSO re-login). Relays the rows to every frame; the Appsmith one picks them up.
  window.__timesh1tSendRows = (rows) => {
    try { location.hash = ''; } catch (e) {}
    const msg = { type: 'TIMESH1T_ROWS', rows };
    window.postMessage(msg, '*');
    [...document.querySelectorAll('iframe')].forEach((f) => {
      try { f.contentWindow.postMessage(msg, '*'); } catch (e) {}
    });
  };

  // msync embeds the real Appsmith app in a cross-origin iframe; this script is injected
  // into every frame and only activates inside the Appsmith one. Non-appsmith frames just
  // relay the fill-done signal into the top frame's URL hash, which Rust polls.
  if (!location.hostname.includes('appsmith')) {
    window.addEventListener('message', (e) => {
      if (typeof e.data === 'string' && e.data.indexOf('TIMESH1T_FILL_DONE:') === 0 && window.top === window) {
        try { location.hash = 'timesh1t_done_' + e.data.split(':')[1]; } catch (err) {}
      }
    });
    return;
  }

  const core = globalThis.__timesh1tMsyncCore;
  const ROWS = __ROWS__;
  let sendBtn = null;
  let statusEl = null;
  let running = false;
  const actionsByPage = {};

  function setStatus(msg, isError) {
    if (!statusEl) return;
    statusEl.textContent = msg || '';
    statusEl.style.color = isError ? '#fca5a5' : '#e5e7eb';
    statusEl.style.display = msg ? 'block' : 'none';
  }

  // Fresh rows arriving from a reused window (see __timesh1tSendRows above).
  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'TIMESH1T_ROWS' && Array.isArray(e.data.rows)) {
      ROWS.length = 0;
      ROWS.push(...e.data.rows);
      if (sendBtn && !running) {
        sendBtn.textContent = 'Send ' + ROWS.length + ' entries';
        sendBtn.disabled = false;
      }
      setStatus('', false);
    }
  });

  function authError(message) {
    const err = new Error(message);
    err.authExpired = true;
    return err;
  }

  function localTodayYmd() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  async function fetchView(query) {
    const resp = await fetch('/api/v1/consolidated-api/view?' + query, {
      method: 'GET',
      headers: core.HEADERS,
      credentials: 'include',
    });
    if (resp.status === 401) throw authError('MSYNC session expired (401)');
    if (!resp.ok) throw new Error('Failed to load Appsmith view (HTTP ' + resp.status + ')');
    return resp.json();
  }

  async function resolvePages(appId) {
    if (!appId) return { ...core.DEFAULT_PAGES };
    try {
      const view = await fetchView('applicationId=' + encodeURIComponent(appId));
      return core.resolvePageIds(view, core.DEFAULT_PAGES);
    } catch (e) {
      if (e && e.authExpired) throw e;
      return { ...core.DEFAULT_PAGES };
    }
  }

  async function loadPageActions(pageId) {
    if (actionsByPage[pageId]) return actionsByPage[pageId];
    const view = await fetchView('defaultPageId=' + encodeURIComponent(pageId));
    const list = view && view.data && view.data.publishedActions && view.data.publishedActions.data;
    if (!Array.isArray(list)) {
      throw new Error('Published actions unavailable for page ' + pageId);
    }
    actionsByPage[pageId] = list;
    return list;
  }

  async function executeAction(pageId, actionName, valueFn) {
    const actions = await loadPageActions(pageId);
    const act = actions.find((a) => a && a.name === actionName);
    if (!act) throw new Error('Appsmith action "' + actionName + '" not found');

    const payload = core.buildExecutePayload(act, valueFn);
    if (payload.error) {
      throw new Error(payload.error + ': ' + payload.detail);
    }

    const fd = new FormData();
    fd.append('executeActionDTO', JSON.stringify(payload.dto));
    fd.append('parameterMap', JSON.stringify(payload.parameterMap));
    for (const part of payload.parts) {
      fd.append(part.key, new Blob([part.value], { type: 'text/plain' }), part.key);
    }

    const resp = await fetch('/api/v1/actions/execute', {
      method: 'POST',
      headers: core.HEADERS,
      credentials: 'include',
      body: fd,
    });
    if (resp.status === 401) throw authError('MSYNC session expired (401)');
    if (!resp.ok) throw new Error('HTTP ' + resp.status + ' executing ' + actionName);

    const parsed = core.parseExecuteResponse(await resp.json());
    if (!parsed.ok) {
      if (parsed.authExpired) throw authError(parsed.error);
      throw new Error(parsed.error);
    }
    return parsed.body;
  }

  async function runSend() {
    if (running) return;
    if (!core) {
      setStatus('MSYNC core script not loaded.', true);
      return;
    }
    if (ROWS.length === 0) {
      setStatus('No entries to send.', true);
      return;
    }

    running = true;
    sendBtn.disabled = true;

    try {
      setStatus('Checking session…', false);
      const found = core.readAppsmithStore(
        localStorage,
        core.TIMESHEET_APP_ID,
        (s) => !!(s && s.access_token && s.users_map && s.users_map.user_code && s.users_map.user_name)
      );
      if (!found || core.isTokenExpired(found.store.access_token)) {
        setStatus('Please sign in / click Re-login in MSYNC first.', true);
        return;
      }

      const { appId, store } = found;
      const user = store.users_map;
      const token = store.access_token;

      setStatus('Loading MSYNC pages…', false);
      const pages = await resolvePages(appId);
      await loadPageActions(pages.create);
      await loadPageActions(pages.my);

      setStatus('Checking cutoff period…', false);
      let serverToday = localTodayYmd();
      try {
        const dateRows = await executeAction(pages.create, 'get_server_date', () => undefined);
        if (Array.isArray(dateRows) && dateRows[0] && dateRows[0].server_today) {
          serverToday = String(dateRows[0].server_today).slice(0, 10);
        }
      } catch (e) {
        if (e && e.authExpired) throw e;
      }

      const cutoff = core.openPeriodStart(serverToday);
      const closedDates = [...new Set(
        ROWS.map((r) => String(r.date || '').slice(0, 10)).filter((d) => d < cutoff)
      )];
      if (closedDates.length > 0) {
        throw new Error('Closed period: ' + closedDates.join(', ') + ' before open cutoff ' + cutoff);
      }

      setStatus('Resolving tasks…', false);
      const tasks = await executeAction(pages.create, 'get_project_task_create', (k) => {
        if (k === 'appsmith.store.access_token') return token;
        if (k === 'this.params.data') return { p_user_code: user.user_code };
        return undefined;
      });

      const builtRows = [];
      for (const row of ROWS) {
        const res = core.resolveTask(tasks, row);
        if (res.error) throw new Error(res.error);
        builtRows.push(core.buildCreateRow(row, res.task, user));
      }

      setStatus('Checking existing entries…', false);
      const periods = new Map();
      for (const r of builtRows) {
        const key = r.working_year + '|' + r.working_month;
        if (!periods.has(key)) {
          periods.set(key, { year: r.working_year, month: r.working_month });
        }
      }

      const existingRows = [];
      for (const p of periods.values()) {
        const rows = await executeAction(pages.my, 'get_timesheets', (k) => {
          if (k === 'appsmith.store.access_token') return token;
          if (k === 'appsmith.store.users_map.user_code') return user.user_code;
          if (k.startsWith('Select_Year_v')) return String(p.year);
          if (k.startsWith('Select_Month_v')) return String(p.month);
          return undefined;
        });
        if (Array.isArray(rows)) existingRows.push(...rows);
      }

      const overlap = core.findOverlap(builtRows, existingRows);
      if (overlap) {
        throw new Error(
          'Overlap on ' + overlap.date + ': ' + overlap.newSlot + ' conflicts with ' + overlap.existingSlot + ' (' + overlap.source + ')'
        );
      }

      setStatus('Checking project budget…', false);
      const effortTotals = new Map();
      for (const r of builtRows) {
        const key = r.project_code + '|' + r.job_task_number;
        const prev = effortTotals.get(key) || { proj: r.project_code, task: r.job_task_number, total: 0 };
        prev.total += Number(r.effort);
        effortTotals.set(key, prev);
      }

      for (const item of effortTotals.values()) {
        const ok = await executeAction(pages.create, 'get_ts_check_effort', (k) => {
          if (k === 'appsmith.store.access_token') return token;
          if (k === 'this.params.data') {
            return {
              user_code_: user.user_code,
              proj_code_: item.proj,
              task_name_: item.task,
              effort_: item.total.toFixed(2),
            };
          }
          return undefined;
        });
        const allowed = Array.isArray(ok) ? ok[0] !== false : ok !== false;
        if (!allowed) {
          throw new Error('Cost exceeds limit for ' + item.proj + ' — please remind your PM.');
        }
      }

      setStatus('Submitting ' + builtRows.length + ' entries…', false);
      await executeAction(pages.create, 'create_ts', (k) => {
        if (k === 'appsmith.store.access_token') return token;
        if (k === 'this.params.body') return builtRows;
        return undefined;
      });

      sendBtn.textContent = 'Done — ' + builtRows.length + ' sent';
      setStatus('Submitted ' + builtRows.length + ' entries.', false);

      try { window.top.postMessage('TIMESH1T_FILL_DONE:' + builtRows.length, '*'); } catch (e) {}
      if (window.top === window) {
        try { location.hash = 'timesh1t_done_' + builtRows.length; } catch (e) {}
      }
      setTimeout(() => { try { location.reload(); } catch (e) {} }, 800);
    } catch (e) {
      if (e && e.authExpired) {
        for (const k of Object.keys(actionsByPage)) delete actionsByPage[k];
        setStatus('MSYNC session expired (401) — click Re-login, then click Send again.', true);
      } else {
        setStatus(e && e.message ? e.message : String(e), true);
      }
      sendBtn.textContent = 'Send ' + ROWS.length + ' entries';
    } finally {
      running = false;
      sendBtn.disabled = false;
    }
  }

  function addControlBox() {
    const box = document.createElement('div');
    Object.assign(box.style, {
      position: 'fixed', bottom: '20px', left: '20px', zIndex: 999999,
      display: 'flex', flexDirection: 'column', gap: '6px', maxWidth: '360px',
    });

    const btn = document.createElement('button');
    sendBtn = btn;
    btn.textContent = 'Send ' + ROWS.length + ' entries';
    Object.assign(btn.style, {
      padding: '12px 18px', background: '#6419e6', color: '#fff', border: 'none',
      borderRadius: '8px', fontSize: '14px', cursor: 'pointer', alignSelf: 'flex-start',
      boxShadow: '0 2px 8px rgba(0,0,0,.35)',
    });
    btn.onclick = runSend;

    const status = document.createElement('div');
    statusEl = status;
    Object.assign(status.style, {
      display: 'none', padding: '8px 12px', background: '#1f2937', color: '#e5e7eb',
      borderRadius: '6px', fontSize: '12px', lineHeight: '1.4',
      boxShadow: '0 2px 8px rgba(0,0,0,.35)', wordBreak: 'break-word',
    });

    box.appendChild(btn);
    box.appendChild(status);
    document.body.appendChild(box);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', addControlBox);
  } else {
    addControlBox();
  }
})();
