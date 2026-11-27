(() => {
  const HEADERS = {
    'X-Requested-By': 'Appsmith',
    'X-Appsmith-EnvironmentId': 'unused_env',
  };

  const DEFAULT_PAGES = {
    my: '69a15ccc4eef3b34a1786dfc',
    create: '69a15ccb4eef3b34a1786dfb',
  };

  const NON_PROJECT_NO = 'MFE260055';
  const TIMESHEET_APP_ID = '69a15ccb4eef3b34a1786de4';
  const STORE_PREFIX = 'APPSMITH_LOCAL_STORE-';

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function parseYmd(dateYmd) {
    const clean = String(dateYmd || '').slice(0, 10);
    const parts = clean.split('-').map(Number);
    return { clean, y: parts[0], m: parts[1], d: parts[2] };
  }

  function periodOf(dateYmd) {
    const { y, m, d } = parseYmd(dateYmd);
    if (d >= 26) {
      return m === 12 ? [y + 1, 1] : [y, m + 1];
    }
    return [y, m];
  }

  function openPeriodStart(serverTodayYmd) {
    const { y, m, d } = parseYmd(serverTodayYmd);
    if (d >= 26) {
      return y + '-' + pad2(m) + '-26';
    }
    if (m === 1) {
      return (y - 1) + '-12-26';
    }
    return y + '-' + pad2(m - 1) + '-26';
  }

  function extractHm(value) {
    const s = String(value || '');
    const match = s.match(/(\d{1,2}):(\d{2})/);
    if (!match) return '';
    return pad2(Number(match[1])) + ':' + match[2];
  }

  function toMinutes(hm) {
    const clean = extractHm(hm);
    if (!clean) return NaN;
    const parts = clean.split(':').map(Number);
    return parts[0] * 60 + parts[1];
  }

  function workedHours(startHm, endHm) {
    const s = toMinutes(startHm);
    const e = toMinutes(endHm);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
    const lunch = Math.max(0, Math.min(e, 13 * 60) - Math.max(s, 12 * 60));
    return (e - s - lunch) / 60;
  }

  function decodeBase64Url(str) {
    const normalized = str.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    if (typeof atob === 'function') {
      return atob(padded);
    }
    return Buffer.from(padded, 'base64').toString('utf8');
  }

  function decodeJwtExp(token) {
    if (typeof token !== 'string' || !token) return null;
    const parts = token.split('.');
    if (parts.length < 2 || !parts[1]) return null;
    try {
      const payload = JSON.parse(decodeBase64Url(parts[1]));
      return typeof payload?.exp === 'number' && Number.isFinite(payload.exp)
        ? payload.exp
        : null;
    } catch {
      return null;
    }
  }

  function isTokenExpired(token, nowMs = Date.now(), skewMs = 30000) {
    const exp = decodeJwtExp(token);
    if (exp === null) return true;
    return exp * 1000 <= nowMs + skewMs;
  }

  function includesToken(field, needle) {
    return String(field || '').toUpperCase().includes(needle);
  }

  function resolveTask(tasks, row) {
    const projNo = String(row?.projectNo || '');
    const active = (Array.isArray(tasks) ? tasks : []).filter(
      (x) => x && x.proj_code === projNo && x.flag === 'y'
    );

    let task = null;
    if (projNo === NON_PROJECT_NO) {
      const want = String(row?.taskName || '').trim();
      if (!want) {
        return { error: 'Missing taskName for Non-Project (' + projNo + ').' };
      }
      task = active.find(
        (x) => String(x.task_des || '').trim() === want || String(x.task_name || '').trim() === want
      ) || null;
      if (!task) {
        return { error: 'Task "' + want + '" not found in active Non-Project tasks (' + projNo + ').' };
      }
    } else {
      if (active.length === 0) {
        return { error: 'No active tasks found for project "' + projNo + '".' };
      }
      task = active.find((x) => includesToken(x.task_des, 'IMP') || includesToken(x.task_name, 'IMP'))
        || active.find((x) => includesToken(x.task_des, 'PRESALE') || includesToken(x.task_name, 'PRESALE'))
        || active[0];
    }

    const rowDate = String(row?.date || '').slice(0, 10);
    const startPeriod = typeof task.start_period === 'string' && task.start_period.trim()
      ? task.start_period.trim().slice(0, 10)
      : null;
    const endPeriod = typeof task.end_period === 'string' && task.end_period.trim()
      ? task.end_period.trim().slice(0, 10)
      : null;

    if (startPeriod && rowDate < startPeriod) {
      return {
        error: 'Date ' + rowDate + ' is before task start period (' + startPeriod + ') for ' + projNo + '.',
      };
    }
    if (endPeriod && rowDate > endPeriod) {
      return {
        error: 'Date ' + rowDate + ' is after task end period (' + endPeriod + ') for ' + projNo + '.',
      };
    }

    return { task };
  }

  function buildCreateRow(row, task, user) {
    const { clean: date, y, m, d } = parseYmd(row.date);
    const [py, pm] = periodOf(date);
    const bop = Date.UTC(py, pm - 2, 26);
    const eop = Date.UTC(py, pm - 1, 25);
    const dayMs = Date.UTC(y, m - 1, d);
    const dow = new Date(dayMs).getUTCDay();
    const sun = dayMs - dow * 86400000;
    const sat = sun + 6 * 86400000;
    const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

    const start = extractHm(row.startTime || '09:00');
    const end = extractHm(row.endTime || '18:00');
    const at = (t) => date + ' ' + t;
    const effort = row.effort != null ? row.effort : workedHours(start, end);

    return {
      working_date: date,
      working_month: pm,
      working_year: m === 12 && d >= 26 ? py : String(y),
      user_code: user.user_code,
      user: user.user_name,
      user_biz_unit_code: user.cost_center,
      project_customer_code: task.cus_nickname,
      project_pm: task.pm,
      project_sale: task.sale,
      project_code: task.proj_code,
      project_erp_code: task.job_type !== 'Internal' ? task.proj_code : null,
      job_task_number: task.task_name,
      task_group: task.task_des,
      task_name: task.task_des,
      proj_type: task.job_type,
      start_time: at(start),
      end_time: at(end),
      input_start_date: at(start),
      input_end_date: at(end),
      input_start_time: at(start),
      input_end_time: at(end),
      presale_flag: 1,
      effort: Number(effort).toFixed(2),
      memo: row.description,
      sr: '',
      approve_status_id: 0,
      created_by: user.user_name,
      date_start_week: iso(sun < bop ? bop : sun),
      date_end_week: iso(sat > eop ? eop : sat),
      timesheet_level: user['Timesheet Level'],
      flag_new_ts: 'appsmith',
    };
  }

  function findOverlap(newRows, existingRows) {
    const normalize = (r) => {
      const date = String(r.working_date || r.date || '').slice(0, 10);
      const start = extractHm(r.start_time || r.startTime);
      const end = extractHm(r.end_time || r.endTime);
      return {
        date,
        start,
        end,
        s: toMinutes(start),
        e: toMinutes(end),
      };
    };

    const incoming = (Array.isArray(newRows) ? newRows : []).map(normalize);
    const existing = (Array.isArray(existingRows) ? existingRows : []).map(normalize);

    for (let i = 0; i < incoming.length; i++) {
      const a = incoming[i];
      if (!a.date || !Number.isFinite(a.s) || !Number.isFinite(a.e)) continue;

      for (const ex of existing) {
        if (ex.date !== a.date || !Number.isFinite(ex.s) || !Number.isFinite(ex.e)) continue;
        if (a.s < ex.e && a.e > ex.s) {
          return {
            date: a.date,
            newSlot: a.start + '-' + a.end,
            existingSlot: ex.start + '-' + ex.end,
            source: 'msync',
          };
        }
      }

      for (let j = i + 1; j < incoming.length; j++) {
        const b = incoming[j];
        if (b.date !== a.date || !Number.isFinite(b.s) || !Number.isFinite(b.e)) continue;
        if (a.s < b.e && a.e > b.s) {
          return {
            date: a.date,
            newSlot: a.start + '-' + a.end,
            existingSlot: b.start + '-' + b.end,
            source: 'batch',
          };
        }
      }
    }

    return null;
  }

  function buildExecutePayload(act, valueFn) {
    const keys = Array.isArray(act?.jsonPathKeys) ? act.jsonPathKeys : [];
    const parameterMap = {};
    const paramProperties = {};
    const parts = [];

    for (let i = 0; i < keys.length; i++) {
      const rawKey = keys[i];
      const v = valueFn(String(rawKey).trim());
      if (v === undefined) {
        return { error: 'action-changed', detail: rawKey };
      }
      const paramKey = 'k' + i;
      parameterMap[rawKey] = paramKey;

      let datatype;
      if (v === null) {
        datatype = 'null';
      } else if (Array.isArray(v)) {
        datatype = { array: ['object'] };
      } else if (typeof v === 'object') {
        datatype = 'object';
      } else if (typeof v === 'number') {
        datatype = 'number';
      } else {
        datatype = 'string';
      }

      paramProperties[paramKey] = { datatype, blobIdentifiers: [] };
      const serialized = v === null
        ? 'null'
        : (typeof v === 'object' ? JSON.stringify(v) : String(v));
      parts.push({ key: paramKey, value: serialized });
    }

    return {
      dto: {
        actionId: act.id,
        viewMode: true,
        paramProperties,
        analyticsProperties: { isUserInitiated: false },
      },
      parameterMap,
      parts,
    };
  }

  function parseExecuteResponse(res) {
    const d = res && res.data;
    if (d && d.isExecutionSuccess === true) {
      return { ok: true, body: d.body };
    }
    const status = String(d?.statusCode || '');
    const code = d?.body?.code;
    const authExpired = status.startsWith('401') || code === 'PGRST301';
    const rawMsg = d?.body?.message
      || (Array.isArray(d?.messages) && d.messages[0])
      || status
      || res?.responseMeta?.error?.message
      || 'Appsmith action execution failed';
    const error = status && !String(rawMsg).includes(status)
      ? status + ': ' + rawMsg
      : String(rawMsg);
    return { ok: false, authExpired, error };
  }

  function resolvePageIds(consolidatedViewJson, fallback = DEFAULT_PAGES) {
    const pagesNode = consolidatedViewJson?.data?.pages?.data;
    const list = Array.isArray(pagesNode?.pages)
      ? pagesNode.pages
      : Array.isArray(pagesNode)
        ? pagesNode
        : [];

    const norm = (s) => String(s || '').toLowerCase().replace(/[_-]+/g, ' ').trim();
    const matchPage = (target) => {
      const hit = list.find((p) => {
        if (!p || !p.id) return false;
        const slug = norm(p.slug);
        const name = norm(p.name);
        return slug === target || slug.includes(target) || name === target || name.includes(target);
      });
      return hit ? hit.id : null;
    };

    return {
      my: matchPage('my timesheet') || fallback.my,
      create: matchPage('create timesheet') || fallback.create,
    };
  }

  function readAppsmithStore(storage, preferredAppId, predicate) {
    if (!storage) return null;

    const tryKey = (key) => {
      if (!key || !key.startsWith(STORE_PREFIX)) return null;
      let raw;
      try {
        raw = typeof storage.getItem === 'function' ? storage.getItem(key) : storage[key];
      } catch {
        return null;
      }
      if (!raw || typeof raw !== 'string') return null;
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        if (typeof predicate === 'function' && !predicate(parsed)) return null;
        return { appId: key.slice(STORE_PREFIX.length), store: parsed };
      } catch {
        return null;
      }
    };

    if (preferredAppId) {
      const preferred = tryKey(STORE_PREFIX + preferredAppId);
      if (preferred) return preferred;
    }

    const keys = [];
    if (typeof storage.length === 'number' && typeof storage.key === 'function') {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k) keys.push(k);
      }
    } else {
      keys.push(...Object.keys(storage));
    }

    for (const k of keys) {
      const hit = tryKey(k);
      if (hit) return hit;
    }

    return null;
  }

  const api = {
    HEADERS,
    DEFAULT_PAGES,
    NON_PROJECT_NO,
    TIMESHEET_APP_ID,
    periodOf,
    openPeriodStart,
    workedHours,
    decodeJwtExp,
    isTokenExpired,
    resolveTask,
    buildCreateRow,
    extractHm,
    findOverlap,
    buildExecutePayload,
    parseExecuteResponse,
    resolvePageIds,
    readAppsmithStore,
  };

  globalThis.__timesh1tMsyncCore = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
