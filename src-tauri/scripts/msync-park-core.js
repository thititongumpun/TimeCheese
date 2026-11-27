(() => {
  const PARK_APP_ID = '6879ec5adb118046b8ddd8a0';
  const PARK_DEFAULT_PAGES = {
    main: '6879ec5bdb118046b8ddd8ba',
    stampEmployee: '6879ec5bdb118046b8ddd8bc',
  };

  function normalizeVehicleType(carType) {
    const clean = String(carType ?? '').trim();
    const lower = clean.toLowerCase();
    if (clean === 'รถยนต์' || lower === 'car') {
      return { typeVal: 1, dbLabel: 'รถยนต์' };
    }
    if (clean === 'รถจักรยานยนต์' || clean === 'มอเตอร์ไซต์' || lower === 'motorcycle') {
      return { typeVal: 2, dbLabel: 'รถจักรยานยนต์' };
    }
    return { error: 'Unsupported vehicle type: "' + clean + '"' };
  }

  function validateCardNo(card) {
    const clean = String(card ?? '').trim();
    if (!clean || !/^\d+$/.test(clean)) {
      return { error: 'Invalid parking card number: "' + String(card ?? '') + '"' };
    }
    return { card: clean };
  }

  function matchRegisteredVehicle(userRow, carType, plate) {
    const normType = normalizeVehicleType(carType);
    if (normType.error) return normType;
    if (!userRow || typeof userRow !== 'object') {
      return { error: 'Employee vehicle profile not found in MSYNC.' };
    }

    const want = String(plate ?? '').trim();
    if (!want) {
      return { error: 'License plate is required.' };
    }

    const rawList = normType.typeVal === 1
      ? userRow.car_license_plate
      : userRow.motorbike_license_plate;

    const candidates = String(rawList || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const wantCompact = want.replace(/\s+/g, '');
    const matched = candidates.find((p) => p === want)
      || candidates.find((p) => p.replace(/\s+/g, '') === wantCompact)
      || null;

    if (!matched) {
      return { error: 'Vehicle "' + want + '" not found in MSYNC registered vehicles' };
    }

    return { typeVal: normType.typeVal, plate: matched };
  }

  function bkkParts(date = new Date()) {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      hourCycle: 'h23',
    });
    const parts = {};
    for (const part of fmt.formatToParts(date)) {
      if (part.type !== 'literal') parts[part.type] = part.value;
    }
    if (parts.hour === '24') parts.hour = '00';
    return parts;
  }

  function formatBangkokDate(date = new Date()) {
    const p = bkkParts(date);
    return p.year + '-' + p.month + '-' + p.day;
  }

  function formatBangkokDateTime(date = new Date()) {
    const p = bkkParts(date);
    return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second;
  }

  function formatBangkokUs(date = new Date()) {
    return date.toLocaleString('en-US', { timeZone: 'Asia/Bangkok' });
  }

  function resolveParkDatetime(actualTimeRows, now = new Date()) {
    if (Array.isArray(actualTimeRows) && actualTimeRows.length > 0 && actualTimeRows[0] && actualTimeRows[0].time_in) {
      return String(actualTimeRows[0].time_in);
    }
    return formatBangkokDateTime(now);
  }

  function resolveParkPageId(consolidatedViewJson, fallback = PARK_DEFAULT_PAGES.stampEmployee) {
    const pagesNode = consolidatedViewJson?.data?.pages?.data;
    const list = Array.isArray(pagesNode?.pages)
      ? pagesNode.pages
      : Array.isArray(pagesNode)
        ? pagesNode
        : [];
    const hit = list.find((p) => {
      if (!p || !p.id) return false;
      const slug = String(p.slug || '').toLowerCase();
      const name = String(p.name || '').toLowerCase();
      return slug === 'stampform-sj-employee' || name === 'stampform_sj_employee';
    });
    return hit ? hit.id : fallback;
  }

  function stampInsertValueResolver({ cardNo, plate, typeVal, parkDatetime, nowUs, store }) {
    return (trimmedKey) => {
      switch (trimmedKey) {
        case 'this.params.created_at':
          return nowUs;
        case 'appsmith?.store?.userAccount || null':
        case 'appsmith?.store?.userAccount||null':
          return store?.userAccount || null;
        case 'appsmith.store.rateId || null':
          return store?.rateId || null;
        case 'this.params.updated_at':
          return nowUs;
        case 'LicensePlate.selectedOptionValue || License.text':
          return plate;
        case 'Type.selectedOptionValue || TypeCopy1.selectedOptionValue':
          return typeVal;
        case 'this.params.park_datetime':
          return parkDatetime;
        case 'TicketNumber.text || TicketNumberCopy.text':
          return cardNo;
        case 'appsmith.store.userCode? String(appsmith.store.userCode) :null':
          return store?.userCode ? String(store.userCode) : null;
        default:
          return undefined;
      }
    };
  }

  const api = {
    PARK_APP_ID,
    PARK_DEFAULT_PAGES,
    normalizeVehicleType,
    validateCardNo,
    matchRegisteredVehicle,
    formatBangkokDate,
    formatBangkokDateTime,
    formatBangkokUs,
    resolveParkDatetime,
    resolveParkPageId,
    stampInsertValueResolver,
  };

  globalThis.__timesh1tParkCore = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
