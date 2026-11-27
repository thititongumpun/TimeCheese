(() => {
  // Duo SSO "Update macOS" nag — auto-click "Skip for now" (same as timesheet filler).
  (function autoSkipDuo() {
    let tries = 60;
    const t = setInterval(() => {
      const el = [...document.querySelectorAll('a, button')]
        .find((n) => n.textContent.trim() === 'Skip for now');
      if (el) { el.click(); clearInterval(t); }
      else if (--tries <= 0) clearInterval(t);
    }, 500);
  })();

  // Reuse path: window already open, Rust evals this in the top frame with fresh values.
  window.__timesh1tSendCard = (card, carType, plate) => {
    try { location.hash = ''; } catch (e) {}
    const msg = { type: 'TIMESH1T_CARD', card, carType, plate };
    window.postMessage(msg, '*');
    [...document.querySelectorAll('iframe')].forEach((f) => {
      try { f.contentWindow.postMessage(msg, '*'); } catch (e) {}
    });
  };

  // Non-appsmith frames only relay the submit-done signal into the top frame's URL hash,
  // which Rust polls (the sandboxed webview has no Tauri IPC).
  if (!location.hostname.includes('appsmith')) {
    window.addEventListener('message', (e) => {
      if (typeof e.data === 'string' && e.data.indexOf('TIMESH1T_PARK_DONE:') === 0 && window.top === window) {
        try { location.hash = 'timesh1t_park_done_' + e.data.split(':')[1]; } catch (err) {}
      }
    });
    return;
  }

  const core = globalThis.__timesh1tMsyncCore;
  const park = globalThis.__timesh1tParkCore;

  let CARD = __CARD__;
  let CAR_TYPE = __CAR_TYPE__;
  let PLATE = __PLATE__;
  let running = false;
  let insertDispatched = false;
  let panel = null;
  let statusEl = null;
  let retryBtn = null;
  const actionsByPage = {};

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function ensurePanel() {
    if (panel) return;
    panel = document.createElement('div');
    Object.assign(panel.style, {
      position: 'fixed', bottom: '20px', left: '20px', zIndex: 999999, maxWidth: '400px',
      padding: '10px 14px', background: '#1f2937', color: '#fff', borderRadius: '8px',
      fontSize: '12px', fontFamily: 'sans-serif', boxShadow: '0 2px 8px rgba(0,0,0,.35)',
      display: 'flex', flexDirection: 'column', gap: '8px',
    });

    statusEl = document.createElement('div');
    statusEl.style.wordBreak = 'break-word';

    retryBtn = document.createElement('button');
    retryBtn.textContent = 'Retry';
    Object.assign(retryBtn.style, {
      display: 'none', alignSelf: 'flex-start', padding: '6px 12px',
      background: '#6419e6', color: '#fff', border: 'none', borderRadius: '6px',
      fontSize: '12px', cursor: 'pointer',
    });
    retryBtn.onclick = () => {
      insertDispatched = false;
      runSubmit();
    };

    panel.appendChild(statusEl);
    panel.appendChild(retryBtn);
    document.body.appendChild(panel);
  }

  function showStatus(msg, { isError = false, showRetry = false } = {}) {
    ensurePanel();
    statusEl.textContent = msg;
    statusEl.style.color = isError ? '#fca5a5' : '#e5e7eb';
    retryBtn.style.display = showRetry ? 'inline-block' : 'none';
  }

  function authError(message) {
    const err = new Error(message);
    err.authExpired = true;
    return err;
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

  async function resolveStampPageId() {
    try {
      const view = await fetchView('defaultPageId=' + encodeURIComponent(park.PARK_DEFAULT_PAGES.main));
      return park.resolveParkPageId(view, park.PARK_DEFAULT_PAGES.stampEmployee);
    } catch (e) {
      if (e && e.authExpired) throw e;
      return park.PARK_DEFAULT_PAGES.stampEmployee;
    }
  }

  async function loadPageActions(pageId) {
    if (actionsByPage[pageId]) return actionsByPage[pageId];
    const view = await fetchView('defaultPageId=' + encodeURIComponent(pageId));
    const list = view && view.data && view.data.publishedActions && view.data.publishedActions.data;
    if (!Array.isArray(list)) {
      throw new Error('Published actions unavailable for Park form');
    }
    actionsByPage[pageId] = list;
    return list;
  }

  async function executeAction(pageId, actionName, valueFn, isInsert) {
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

    if (isInsert) {
      if (insertDispatched) {
        throw new Error('Stamp submit already dispatched for this request.');
      }
      insertDispatched = true;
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

  async function waitForParkStore(maxWaitMs = 20000) {
    const deadline = Date.now() + maxWaitMs;
    const isValid = (s) => !!(s && s.userInfo && s.userInfo.code && s.userCode);
    while (Date.now() < deadline) {
      const hit = core.readAppsmithStore(localStorage, park.PARK_APP_ID, isValid);
      if (hit) return hit;
      await sleep(500);
    }
    return core.readAppsmithStore(localStorage, park.PARK_APP_ID, isValid);
  }

  async function runSubmit() {
    if (!CARD || running || insertDispatched) return;
    if (!core || !park) {
      showStatus('MSYNC Park script failed to initialize.', { isError: true, showRetry: true });
      return;
    }

    running = true;
    try {
      const cardCheck = park.validateCardNo(CARD);
      if (cardCheck.error) {
        showStatus(cardCheck.error, { isError: true, showRetry: true });
        return;
      }
      const validCard = cardCheck.card;

      showStatus('Waiting for MSYNC Park session…');
      const found = await waitForParkStore(20000);
      if (!found || (found.store.access_token && core.isTokenExpired(found.store.access_token))) {
        showStatus('Please sign in to MSYNC Park first, then click Retry.', { isError: true, showRetry: true });
        return;
      }
      const store = found.store;

      showStatus('Loading MSYNC Park form…');
      const pageId = await resolveStampPageId();
      await loadPageActions(pageId);

      showStatus('Checking registered vehicle…');
      const userRows = await executeAction(pageId, 'getUser', (k) => {
        if (k === 'appsmith.store.userInfo?.code || ""') return store.userInfo?.code || '';
        return undefined;
      }, false);

      const userRow = Array.isArray(userRows) ? userRows[0] : null;
      const match = park.matchRegisteredVehicle(userRow, CAR_TYPE, PLATE);
      if (match.error) {
        showStatus(match.error, { isError: true, showRetry: true });
        return;
      }

      showStatus('Looking up barrier entry time…');
      let actualTimeRows = [];
      try {
        actualTimeRows = await executeAction(pageId, 'Get_Actual_Time', (k) => {
          if (k === "moment(DatePicker.selectedDate).format('YYYY-MM-DD')") return park.formatBangkokDate();
          if (k === 'TicketNumber.text') return validCard;
          return undefined;
        }, false);
      } catch (e) {
        if (e && e.authExpired) throw e;
        console.warn('[timesh1t park] Get_Actual_Time fallback:', e && e.message ? e.message : e);
      }

      const parkDatetime = park.resolveParkDatetime(actualTimeRows);
      const nowUs = park.formatBangkokUs();
      const valueFn = park.stampInsertValueResolver({
        cardNo: validCard,
        plate: match.plate,
        typeVal: match.typeVal,
        parkDatetime,
        nowUs,
        store,
      });

      showStatus('Submitting card ' + validCard + ' (' + match.plate + ')…');
      await executeAction(pageId, 'StampInsert1', valueFn, true);

      showStatus('Submitted card ' + validCard + ' (' + match.plate + ')');
      try { window.top.postMessage('TIMESH1T_PARK_DONE:' + validCard, '*'); } catch (e) {}
      if (window.top === window) {
        try { location.hash = 'timesh1t_park_done_' + validCard; } catch (e) {}
      }
    } catch (e) {
      if (e && e.authExpired) {
        for (const k of Object.keys(actionsByPage)) delete actionsByPage[k];
        showStatus('Please sign in to MSYNC Park first, then click Retry.', { isError: true, showRetry: true });
      } else {
        showStatus(e && e.message ? e.message : String(e), { isError: true, showRetry: true });
      }
    } finally {
      running = false;
    }
  }

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'TIMESH1T_CARD' && typeof e.data.card === 'string') {
      CARD = e.data.card;
      if (typeof e.data.carType === 'string') CAR_TYPE = e.data.carType;
      if (typeof e.data.plate === 'string') PLATE = e.data.plate;
      insertDispatched = false;
      runSubmit();
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runSubmit);
  } else {
    runSubmit();
  }
})();
