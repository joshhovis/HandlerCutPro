(function () {
  'use strict';
  const MAX_W = 72;
  const STORAGE_KEY = 'hc_state_v1';
  let uid = 20;
  let viewingJobId = null;
  let viewingRollId = null;
  let invLowOnly = false;

  const S = {
    defaultRolls: [
      { w: 72, on: true, cust: false },
      { w: 60, on: true, cust: false },
      { w: 48, on: false, cust: false },
      { w: 36, on: true, cust: false }
    ],
    rollsByFilm: {},
    activeFilm: '',
    bleed: 0,
    trim: 4,
    tail: 4,
    wins: [],
    selByFilm: {},
    stratByFilm: {},
    checked: {},
    assignedRollByFilm: {},
    deductedPulls: {},
    shop: '',
    themePreset: 'dark',
    activeView: 'optimizer',
    activeJobId: null,
    jobs: [],
    inventory: [],
    drops: []
  };

  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const round1 = n => Math.round((Number(n) || 0) * 10) / 10;
  const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

  let tTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(tTimer);
    tTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  /* =========================================================================
     STATE PERSISTENCE LAYER (Isolated so storage can swap to cloud/DB later)
     ========================================================================= */
  function saveState() {
    try {
      const payload = {
        version: 1,
        savedAt: Date.now(),
        rollsByFilm: S.rollsByFilm,
        activeFilm: S.activeFilm,
        bleed: S.bleed,
        trim: S.trim,
        tail: S.tail,
        wins: S.wins,
        selByFilm: S.selByFilm,
        stratByFilm: S.stratByFilm,
        checked: S.checked,
        assignedRollsByFilm: S.assignedRollsByFilm,
        deductedPulls: S.deductedPulls,
        shop: S.shop,
        themePreset: S.themePreset,
        activeJobId: S.activeJobId,
        jobs: S.jobs,
        inventory: S.inventory,
        drops: S.drops,
        uid
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) { }
  }

  function loadState() {
    try {
      const legacyShop = localStorage.getItem('hc_shop') || '';
      const legacyTheme = localStorage.getItem('hc_theme') || 'dark';
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        S.shop = legacyShop;
        S.themePreset = legacyTheme;
        return;
      }
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (data.rollsByFilm && typeof data.rollsByFilm === 'object') S.rollsByFilm = data.rollsByFilm;
      if (typeof data.activeFilm === 'string') S.activeFilm = data.activeFilm;
      if (data.bleed === 0 || data.bleed === 1) S.bleed = data.bleed;
      if (typeof data.trim === 'number' && data.trim > 0) S.trim = data.trim;
      if (typeof data.tail === 'number' && data.tail > 0) S.tail = data.tail;
      if (Array.isArray(data.wins)) {
        S.wins = data.wins.filter(w => w && typeof w === 'object' && w.w > 0 && w.h > 0).map(w => ({
          id: Number(w.id) || uid++,
          film: String(w.film || 'Standard Film'),
          room: String(w.room || 'Window'),
          qty: Math.max(1, parseInt(w.qty, 10) || 1),
          w: Math.max(1, parseFloat(w.w) || 1),
          h: Math.max(1, parseFloat(w.h) || 1)
        }));
      }
      if (data.selByFilm && typeof data.selByFilm === 'object') S.selByFilm = data.selByFilm;
      if (data.stratByFilm && typeof data.stratByFilm === 'object') S.stratByFilm = data.stratByFilm;
      if (data.checked && typeof data.checked === 'object') S.checked = data.checked;
      if (data.assignedRollsByFilm && typeof data.assignedRollsByFilm === 'object') {
        S.assignedRollsByFilm = data.assignedRollsByFilm;
      } else if (data.assignedRollByFilm && typeof data.assignedRollByFilm === 'object') {
        Object.entries(data.assignedRollByFilm).forEach(([fn, rId]) => {
          if (rId) S.assignedRollsByFilm[fn] = [rId];
        });
      }
      if (data.deductedPulls && typeof data.deductedPulls === 'object') S.deductedPulls = data.deductedPulls;
      S.shop = typeof data.shop === 'string' ? data.shop : legacyShop;
      S.themePreset = typeof data.themePreset === 'string' ? data.themePreset : legacyTheme;
      S.activeJobId = typeof data.activeJobId === 'string' ? data.activeJobId : null;
      if (Array.isArray(data.jobs)) S.jobs = data.jobs;
      if (Array.isArray(data.inventory)) S.inventory = data.inventory;
      if (Array.isArray(data.drops)) S.drops = data.drops;
      const maxId = S.wins.reduce((m, w) => Math.max(m, w.id), 19);
      uid = Math.max(uid, Number(data.uid) || 20, maxId + 1);
    } catch (_) { }
  }

  function computeJobSummary() {
    const filmOrder = getFilmOrder();
    let paneCount = 0, netSqIn = 0, totalPullIn = 0, totalFilmSqIn = 0;
    const filmBreakdown = [];

    filmOrder.forEach(fName => {
      const rows = S.wins.filter(w => ((w.film || 'Standard Film').trim() || 'Standard Film') === fName);
      const panes = [];
      rows.forEach(w => {
        const ew = Math.round((w.w + S.bleed) * 100) / 100, eh = Math.round((w.h + S.bleed) * 100) / 100;
        paneCount += w.qty;
        netSqIn += ew * eh * w.qty;
        for (let i = 0; i < w.qty; i++) panes.push({ id: `${w.id}-${i}`, film: fName, room: w.room || 'Window', w: ew, h: eh, area: ew * eh });
      });

      const activeRolls = getRollsForFilm(fName).filter(r => r.on).map(r => r.w);
      let rollLabel = activeRolls.length ? activeRolls.map(w => `${w}"`).join(', ') : 'None';
      let pullFt = 0, filmSqFt = 0, wastePct = 0;

      if (activeRolls.length && panes.length) {
        const singlePlans = activeRolls.map(rw => {
          const r = solveRoll(rw, panes);
          if (!r.ok) return { id: `single-${rw}`, rws: [rw], label: `${rw}" Roll`, ok: false };
          return { id: `single-${rw}`, rws: [rw], label: `${rw}" Roll`, ok: true, lw: aggAllocs([r.lw]), fs: r.fs ? aggAllocs([r.fs]) : null };
        });
        const bestSingleSq = singlePlans.filter(p => p.ok).reduce((m, p) => Math.min(m, p.lw.filmSqIn), Infinity);
        const multiPlans = findMultiPlans(activeRolls, panes).filter(mp => !isFinite(bestSingleSq) || mp.lw.filmSqIn < bestSingleSq - 36);
        const plans = [...multiPlans, ...singlePlans].sort((a, b) => {
          if (a.ok !== b.ok) return a.ok ? -1 : 1;
          if (!a.ok && !b.ok) return b.rws[0] - a.rws[0];
          const wd = a.lw.wastePct - b.lw.wastePct;
          if (Math.abs(wd) > 0.25) return wd;
          return a.rws.length - b.rws.length;
        });
        const cur = plans.find(p => p.id === S.selByFilm[fName]) || plans[0];
        if (cur && cur.ok) {
          const strat = (S.stratByFilm[fName] === 'fs' && cur.fs) ? 'fs' : 'lw';
          const agg = strat === 'fs' ? cur.fs : cur.lw;
          rollLabel = cur.label;
          pullFt = Number(agg.ft.toFixed(1));
          filmSqFt = Number(agg.filmSf.toFixed(1));
          wastePct = Number(agg.wastePct.toFixed(1));
          totalPullIn += agg.pullIn;
          totalFilmSqIn += agg.filmSqIn;
        }
      }

      const fNetSqFt = Number((panes.reduce((s, p) => s + p.area, 0) / 144).toFixed(1));
      filmBreakdown.push({
        film: fName,
        panes: panes.length,
        netSqFt: fNetSqFt,
        rollPlan: rollLabel,
        pullFt,
        filmSqFt,
        wastePct
      });
    });

    const overallWaste = totalFilmSqIn > 0 ? Math.max(0, ((totalFilmSqIn - netSqIn) / totalFilmSqIn) * 100) : 0;
    return {
      filmTypes: filmOrder,
      paneCount,
      netSqFt: Number((netSqIn / 144).toFixed(1)),
      estimatedPullFt: Number((totalPullIn / 12).toFixed(1)),
      totalFilmSqFt: Number((totalFilmSqIn / 144).toFixed(1)),
      wastePct: Number(overallWaste.toFixed(1)),
      filmBreakdown
    };
  }

  function parseJobTimestamp(jobDateStr, jobTimeStr, fallbackTs) {
    if (jobDateStr) {
      const parts = jobDateStr.split('-').map(Number);
      if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
        let hr = 9, mn = 0;
        if (jobTimeStr && jobTimeStr.includes(':')) {
          const tp = jobTimeStr.split(':').map(Number);
          if (!isNaN(tp[0])) hr = tp[0];
          if (!isNaN(tp[1])) mn = tp[1];
        }
        const dt = new Date(parts[0], parts[1] - 1, parts[2], hr, mn, 0, 0);
        if (!isNaN(dt.getTime())) return dt.getTime();
      }
    }
    return fallbackTs || Date.now();
  }

  function formatTime12(timeStr) {
    if (!timeStr || !timeStr.includes(':')) return '';
    const [hRaw, mRaw] = timeStr.split(':').map(Number);
    if (isNaN(hRaw) || isNaN(mRaw)) return '';
    const ampm = hRaw >= 12 ? 'PM' : 'AM';
    const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
    const mPad = String(mRaw).padStart(2, '0');
    return `${h12}:${mPad} ${ampm}`;
  }

  function createSavedJob(name, location = '', status = 'in_progress', notes = '', existingId = null, client = '', jobDate = '', jobTime = '09:00') {
    const now = Date.now();
    const prev = existingId ? S.jobs.find(j => j.id === existingId) : null;
    const chosenDate = (jobDate || '').trim() || (prev && prev.jobDate) || toDayKey(now);
    const chosenTime = (jobTime || '').trim() || (prev && prev.jobTime) || '09:00';
    const scheduledTs = parseJobTimestamp(chosenDate, chosenTime, prev ? prev.updatedAt : now);
    return {
      id: existingId || ('job_' + now),
      userId: null,
      name: (name || '').trim() || 'Untitled Job',
      client: (client || '').trim(),
      jobDate: chosenDate,
      jobTime: chosenTime,
      location: (location || '').trim(),
      status: ['draft', 'in_progress', 'completed'].includes(status) ? status : 'in_progress',
      createdAt: prev ? prev.createdAt : now,
      updatedAt: scheduledTs,
      notes: (notes || '').trim(),
      bleed: S.bleed,
      trim: S.trim,
      tail: S.tail,
      wins: JSON.parse(JSON.stringify(S.wins)),
      rollsByFilm: JSON.parse(JSON.stringify(S.rollsByFilm)),
      selByFilm: { ...S.selByFilm },
      stratByFilm: { ...S.stratByFilm },
      checked: { ...S.checked },
      summary: computeJobSummary()
    };
  }

  function createInventoryRoll({ film, series = '', width, boxLot = '', startFt = 100, remainingFt = null, location = 'Shop Rack', receivedDate = '' }) {
    const now = Date.now();
    const start = Math.max(1, round1(parseFloat(startFt) || 100));
    const rem = remainingFt === null || remainingFt === '' ? start : Math.max(0, round1(parseFloat(remainingFt) || 0));
    const todayIso = new Date().toISOString().slice(0, 10);
    return {
      id: 'inv_' + now + '_' + Math.floor(Math.random() * 1000),
      userId: null,
      film: (film || 'Standard Film').trim() || 'Standard Film',
      series: (series || '').trim(),
      width: Math.max(10, Math.min(72, parseFloat(width) || 60)),
      boxLot: (boxLot || '').trim() || ('ROLL-' + String(now).slice(-4)),
      startFt: start,
      remainingFt: rem,
      receivedDate: (receivedDate || '').trim() || todayIso,
      tareWeightLb: null,
      grossWeightLb: null,
      location: location || 'Shop Rack',
      active: rem > 0,
      updatedAt: now,
      logs: []
    };
  }

  function isRollLow(roll) {
    if (!roll || !roll.startFt) return false;
    return (roll.remainingFt / roll.startFt) <= 0.20;
  }

  function adjustRollFootage(rollId, deltaFt, jobLabel = '', note = '', pullKey = null) {
    const roll = S.inventory.find(r => r.id === rollId);
    if (!roll) return null;
    const prevRem = Number(roll.remainingFt) || 0;
    const nextRem = Math.max(0, round2(prevRem + deltaFt));
    const actualUsed = round2(prevRem - nextRem);
    roll.remainingFt = nextRem;
    roll.active = nextRem > 0;
    roll.updatedAt = Date.now();

    if (pullKey && deltaFt > 0) {
      roll.logs = (roll.logs || []).filter(l => l.pullKey !== pullKey);
    } else if (Math.abs(actualUsed) > 0.001) {
      const activeJob = S.activeJobId ? S.jobs.find(j => j.id === S.activeJobId) : null;
      const label = (jobLabel || (activeJob ? `${activeJob.name}${activeJob.location ? ' (' + activeJob.location + ')' : ''}` : '') || 'Cut Queue').trim();
      roll.logs = roll.logs || [];
      roll.logs.unshift({
        id: 'log_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        date: new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
        jobId: activeJob ? activeJob.id : null,
        jobName: label,
        cutFt: actualUsed,
        remainingFt: nextRem,
        note: (note || '').trim(),
        pullKey: pullKey || null
      });
    }
    saveState();
    syncNavBadges();
    return roll;
  }

  function getFilmOrder() {
    const order = [];
    S.wins.forEach(w => {
      const f = (w.film || 'Standard Film').trim() || 'Standard Film';
      if (!order.includes(f)) order.push(f);
    });
    return order;
  }

  function getCurrentFilm() {
    const order = getFilmOrder();
    if (!order.length) return '';
    if (!S.activeFilm || !order.includes(S.activeFilm)) S.activeFilm = order[0];
    return S.activeFilm;
  }

  function getAssignedRollsForFilm(film) {
    const key = (film || 'Standard Film').trim() || 'Standard Film';
    if (!S.assignedRollsByFilm || typeof S.assignedRollsByFilm !== 'object') {
      S.assignedRollsByFilm = {};
    }
    const invArr = Array.isArray(S.inventory) ? S.inventory : [];
    const rawIds = S.assignedRollsByFilm[key];
    const ids = Array.isArray(rawIds) ? rawIds : (typeof rawIds === 'string' && rawIds ? [rawIds] : []);
    const valid = ids
      .map(id => invArr.find(r => r && r.id === id && String(r.film || '').toLowerCase() === key.toLowerCase() && (Number(r.remainingFt) || 0) > 0))
      .filter(Boolean);
    if (valid.length !== ids.length) {
      if (valid.length) S.assignedRollsByFilm[key] = valid.map(r => r.id);
      else delete S.assignedRollsByFilm[key];
    }
    return valid;
  }

  function getRollsForFilm(film) {
    const key = (film || 'Standard Film').trim() || 'Standard Film';
    if (!S.rollsByFilm[key]) {
      S.rollsByFilm[key] = S.defaultRolls.map(r => ({ ...r }));
    }
    return S.rollsByFilm[key];
  }

  /* =========================================================================
     VIEW NAVIGATION, JOBS PAGE & INVENTORY PAGE
     ========================================================================= */
  function setView(view) {
    S.activeView = ['jobs', 'inventory'].includes(view) ? view : 'optimizer';
    $('view-optimizer').classList.toggle('hidden', S.activeView !== 'optimizer');
    $('view-jobs').classList.toggle('hidden', S.activeView !== 'jobs');
    $('view-inventory').classList.toggle('hidden', S.activeView !== 'inventory');
    document.querySelectorAll('[data-view]').forEach(btn => {
      btn.classList.toggle('act', btn.dataset.view === S.activeView);
    });
    if (S.activeView === 'jobs') renderJobsPage();
    if (S.activeView === 'inventory') renderInventoryPage();
  }

  function syncNavBadges() {
    const jobsArr = Array.isArray(S.jobs) ? S.jobs : [];
    const jEl = $('jobs-badge');
    if (jEl) jEl.textContent = jobsArr.length;
    const iEl = $('inv-badge');
    if (iEl) iEl.textContent = Array.isArray(S.inventory) ? S.inventory.length : 0;
    const pill = $('active-job-pill');
    if (!pill) return;
    const activeJob = S.activeJobId ? jobsArr.find(j => j && j.id === S.activeJobId) : null;
    if (activeJob) {
      pill.textContent = `Editing: ${activeJob.name}`;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  }

  /* Inventory Page Rendering & Actions */
  function renderInventoryPage() {
    syncNavBadges();
    const lowRolls = S.inventory.filter(r => r.remainingFt > 0 && isRollLow(r));
    const banner = $('inv-low-banner');
    if (lowRolls.length) {
      banner.innerHTML = `
      <span>⚠️ <strong>${lowRolls.length} roll${lowRolls.length > 1 ? 's' : ''}</strong> at or below 20% remaining: ${lowRolls.map(r => `${esc(r.film)} ${r.width}" (#${esc(r.boxLot)} — ${r.remainingFt} ft)`).join(', ')}</span>
      <button type="button" id="btn-banner-low" class="btn-sec" style="padding:5px 9px;font-size:11px">${invLowOnly ? 'Show All Rolls' : 'Filter Low Only'}</button>
    `;
      banner.classList.remove('hidden');
      $('btn-banner-low').onclick = () => { invLowOnly = !invLowOnly; renderInventoryPage(); };
    } else {
      banner.classList.add('hidden');
    }

    $('btn-inv-low-tog').classList.toggle('on', invLowOnly);

    const filmSelect = $('inv-film-filter');
    const prevFilmFilter = filmSelect.value;
    const distinctFilms = [...new Set(S.inventory.map(r => r.film))].sort((a, b) => a.localeCompare(b));
    filmSelect.innerHTML = `<option value="all">All Film Types (${distinctFilms.length})</option>` +
      distinctFilms.map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('');
    if (distinctFilms.includes(prevFilmFilter)) filmSelect.value = prevFilmFilter;

    const q = ($('inv-search').value || '').trim().toLowerCase();
    const fFilter = filmSelect.value;
    const wFilter = $('inv-width-filter').value;

    const filtered = S.inventory.filter(r => {
      if (invLowOnly && !isRollLow(r)) return false;
      if (fFilter !== 'all' && r.film !== fFilter) return false;
      if (wFilter !== 'all') {
        if (wFilter === 'other') {
          if ([72, 60, 48, 36].includes(Number(r.width))) return false;
        } else if (Number(r.width) !== Number(wFilter)) return false;
      }
      if (!q) return true;
      const hay = [r.film, r.series, r.boxLot, r.location, `${r.width}"`].join(' ').toLowerCase();
      return hay.includes(q);
    });

    const groupsEl = $('inv-groups');
    if (!S.inventory.length) {
      groupsEl.innerHTML = `<div style="text-align:center;padding:24px;border-radius:12px;background:var(--inner);border:1px solid var(--bdr);color:var(--dim);font-size:13px">No rolls in inventory yet. Tap <strong>+ Add Roll / Box</strong> to log your film rolls and track remaining footage automatically.</div>`;
      return;
    }
    if (!filtered.length) {
      groupsEl.innerHTML = `<div style="text-align:center;padding:20px;border-radius:12px;background:var(--inner);border:1px solid var(--bdr);color:var(--dim);font-size:13px">No rolls match your current filter.</div>`;
      return;
    }

    const byFilm = new Map();
    filtered.forEach(r => {
      const key = r.film || 'Standard Film';
      if (!byFilm.has(key)) byFilm.set(key, []);
      byFilm.get(key).push(r);
    });

    const sortedFilmNames = [...byFilm.keys()].sort((a, b) => a.localeCompare(b));
    groupsEl.innerHTML = sortedFilmNames.map(filmName => {
      const rolls = byFilm.get(filmName).sort((a, b) => {
        if (b.width !== a.width) return b.width - a.width;
        return b.remainingFt - a.remainingFt;
      });
      const totalFt = round1(rolls.reduce((s, r) => s + (Number(r.remainingFt) || 0), 0));
      const cardsHtml = rolls.map(r => {
        const pct = r.startFt > 0 ? Math.max(0, Math.min(100, Math.round((r.remainingFt / r.startFt) * 100))) : 0;
        const low = isRollLow(r);
        const empty = r.remainingFt <= 0;
        const barCls = low ? 'low' : (pct <= 45 ? 'mid' : '');
        const statusBadge = empty
          ? `<span class="inv-low-bdg mono">Empty (0%)</span>`
          : (low ? `<span class="inv-low-bdg mono">⚠️ Low (${pct}%)</span>` : `<span class="inv-ok-bdg mono">${pct}% Left</span>`);
        return `
        <div class="inv-card ${low ? 'low' : ''} ${empty ? 'empty' : ''}" data-open-roll="${esc(r.id)}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <div style="display:flex;align-items:center;gap:7px">
              <span class="inv-w-pill mono">${r.width}"</span>
              <div>
                <div class="mono" style="font-size:12.5px;font-weight:800">#${esc(r.boxLot)}</div>
                <div style="font-size:11px;color:var(--mut)">${esc(r.location || 'Shop Rack')}${r.receivedDate ? ` • Added ${esc(r.receivedDate)}` : ''}${r.series ? ` • ${esc(r.series)}` : ''}</div>
              </div>
            </div>
            ${statusBadge}
          </div>
          <div class="prog-track"><div class="prog-fill ${barCls}" style="width:${pct}%"></div></div>
          <div class="mono" style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--mut)">
            <span>Rem: <strong style="color:var(--txt);font-size:13px">${r.remainingFt} ft</strong> / ${r.startFt} ft</span>
            <span style="color:var(--cy2);font-weight:700">Adjust / Log →</span>
          </div>
        </div>`;
      }).join('');

      return `
      <div class="inv-film-sec">
        <div class="inv-film-hdr">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="film-bdg mono">${esc(filmName)}</span>
            <span class="mono" style="font-size:11px;color:var(--mut)">${rolls.length} roll${rolls.length > 1 ? 's' : ''} • Sorted by width</span>
          </div>
          <span class="mono" style="font-size:11.5px;color:var(--em2);font-weight:800">${totalFt} ft total</span>
        </div>
        <div class="inv-grid">${cardsHtml}</div>
      </div>`;
    }).join('');
  }

  function openRollModal(rollId) {
    const r = S.inventory.find(x => x.id === rollId);
    if (!r) return;
    viewingRollId = r.id;
    const pct = r.startFt > 0 ? Math.max(0, Math.min(100, Math.round((r.remainingFt / r.startFt) * 100))) : 0;
    $('im-title').textContent = `${r.film} — ${r.width}" Roll (#${r.boxLot})`;
    $('im-meta').textContent = `${r.location || 'Shop Rack'}${r.receivedDate ? ' • Added ' + r.receivedDate : ''}${r.series ? ' • ' + r.series : ''} • Original: ${r.startFt} ft`;

    const logs = r.logs || [];
    const logsHtml = logs.length ? `
    <div class="cs-group">
      <div class="sec-ttl mono">Job &amp; Cut Usage History (${logs.length})</div>
      <table class="cs-tbl">
        <thead><tr><th>Date</th><th>Job / Address</th><th class="mono">Used</th><th class="mono">Left</th></tr></thead>
        <tbody>
          ${logs.map(l => `
            <tr>
              <td class="mono" style="font-size:11px;color:var(--mut)">${esc(l.date || '')}</td>
              <td><strong>${esc(l.jobName || 'Cut')}</strong>${l.note ? `<div style="font-size:11px;color:var(--mut)">${esc(l.note)}</div>` : ''}</td>
              <td class="mono" style="color:${l.cutFt >= 0 ? 'var(--amb2)' : 'var(--em2)'}">${l.cutFt >= 0 ? '-' + l.cutFt : '+' + Math.abs(l.cutFt)} ft</td>
              <td class="mono"><strong>${l.remainingFt} ft</strong></td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` : `<div style="text-align:center;padding:12px;border-radius:10px;background:var(--inner);border:1px solid var(--bdr);color:var(--dim);font-size:12px">No cuts logged on this roll yet.</div>`;

    $('im-body').innerHTML = `
    <div class="kpi-grid mono" style="margin-top:0">
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">WIDTH</span><strong style="font-size:14px">${r.width}"</strong></div>
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">REMAINING</span><strong style="font-size:14px;color:${isRollLow(r) ? 'var(--ros2)' : 'var(--em2)'}">${r.remainingFt} ft</strong></div>
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">ORIGINAL</span><strong style="font-size:14px">${r.startFt} ft</strong></div>
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">LEVEL</span><strong style="font-size:14px;color:${isRollLow(r) ? 'var(--ros2)' : 'var(--cy2)'}">${pct}%</strong></div>
    </div>

    <div class="cs-group">
      <div class="sec-ttl mono">Log Cut / Job Usage (Deducts from Roll)</div>
      <div class="save-grid">
        <div>
          <span class="m-lbl mono" style="text-align:left">Length Used (ft)</span>
          <input type="number" id="im-use-ft" placeholder="e.g. 14.5" min="0.1" max="500" step="0.1">
        </div>
        <div>
          <span class="m-lbl mono" style="text-align:left">Job Name or Address</span>
          <input type="text" id="im-use-job" placeholder="e.g. 412 Oak St / Smith Job" maxlength="80">
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <input type="text" id="im-use-note" placeholder="Optional note (e.g. Hand-cut extra door)" maxlength="100">
        <button type="button" id="btn-im-log-cut" class="btn-pem" style="white-space:nowrap">Log Cut</button>
      </div>
    </div>

    <div class="cs-group">
      <div class="sec-ttl mono">Manual Roll Details &amp; Location Override</div>
      <div class="save-grid">
        <div>
          <span class="m-lbl mono" style="text-align:left">Set Exact Remaining (ft)</span>
          <input type="number" id="im-set-rem" value="${r.remainingFt}" min="0" max="500" step="0.1">
        </div>
        <div>
          <span class="m-lbl mono" style="text-align:left">Storage Location</span>
          <select id="im-set-loc">
            <option value="Shop Rack" ${r.location === 'Shop Rack' ? 'selected' : ''}>Shop Rack</option>
            <option value="Van" ${r.location === 'Van' ? 'selected' : ''}>Van</option>
            <option value="Handler" ${r.location === 'Handler' ? 'selected' : ''}>On Film Handler</option>
            <option value="Job Site" ${r.location === 'Job Site' ? 'selected' : ''}>Job Site</option>
          </select>
        </div>
        <div>
          <span class="m-lbl mono" style="text-align:left">Date Added / Received</span>
          <input type="date" id="im-set-date" value="${esc(r.receivedDate || '')}">
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end">
        <button type="button" id="btn-im-save-override" class="btn-sec">Update Roll</button>
      </div>
    </div>

    ${logsHtml}
  `;

    $('btn-im-log-cut').onclick = () => {
      const used = parseFloat($('im-use-ft').value);
      if (isNaN(used) || used <= 0) return toast('Enter footage used (> 0)');
      const jobTxt = $('im-use-job').value.trim() || 'Manual Job Cut';
      const noteTxt = $('im-use-note').value.trim();
      adjustRollFootage(r.id, -used, jobTxt, noteTxt);
      renderInventoryPage();
      openRollModal(r.id);
      toast(`Deducted ${used} ft from #${r.boxLot}`);
    };

    $('btn-im-save-override').onclick = () => {
      const newRem = parseFloat($('im-set-rem').value);
      if (isNaN(newRem) || newRem < 0) return toast('Enter valid remaining feet');
      const diff = round2(newRem - r.remainingFt);
      r.location = $('im-set-loc').value;
      if ($('im-set-date') && $('im-set-date').value) {
        r.receivedDate = $('im-set-date').value;
      }
      if (Math.abs(diff) > 0.001) {
        adjustRollFootage(r.id, diff, 'Manual Adjustment', `Adjusted remaining to ${round2(newRem)} ft`);
      } else {
        r.updatedAt = Date.now();
        saveState();
      }
      renderInventoryPage();
      openRollModal(r.id);
      toast(`Updated #${r.boxLot}`);
    };

    $('inv-modal').classList.remove('hidden');
  }

  function closeRollModal() {
    viewingRollId = null;
    $('inv-modal').classList.add('hidden');
  }

  /* Jobs Page & Save Drawer */
  function openSaveDrawer() {
    if (!S.wins.length) return toast('Add at least one window measurement before saving');
    const box = $('save-box');
    box.classList.remove('hidden');
    const existing = S.activeJobId ? S.jobs.find(j => j.id === S.activeJobId) : null;
    const sum = computeJobSummary();
    const defaultTitle = sum.filmTypes && sum.filmTypes.length ? sum.filmTypes.join(' + ') : '';
    $('save-box-ttl').textContent = existing ? `Update Saved Job: ${existing.name}` : 'Save Current Cut List to Jobs';
    $('job-name-in').value = existing ? existing.name : defaultTitle;
    if ($('job-client-in')) $('job-client-in').value = existing ? (existing.client || '') : '';
    if ($('job-date-in')) $('job-date-in').value = existing ? (existing.jobDate || toDayKey(existing.updatedAt)) : toDayKey(Date.now());
    if ($('job-time-in')) $('job-time-in').value = existing ? (existing.jobTime || '09:00') : '09:00';
    $('job-loc-in').value = existing ? (existing.location || '') : '';
    $('job-status-in').value = existing ? (existing.status || 'completed') : 'completed';
    $('job-notes-in').value = existing ? (existing.notes || '') : '';
    $('btn-save-new').classList.toggle('hidden', !existing);
    $('job-name-in').focus();
  }

  function commitSaveJob(asNewCopy = false) {
    if (!S.wins.length) return toast('Add measurements first');
    const name = $('job-name-in').value.trim();
    if (!name) return toast('Enter a job name or film summary');
    const client = $('job-client-in') ? $('job-client-in').value.trim() : '';
    const jobDate = $('job-date-in') ? $('job-date-in').value : toDayKey(Date.now());
    const jobTime = $('job-time-in') ? $('job-time-in').value : '09:00';
    const loc = $('job-loc-in').value.trim();
    const status = $('job-status-in').value;
    const notes = $('job-notes-in').value.trim();
    const targetId = (!asNewCopy && S.activeJobId) ? S.activeJobId : null;
    const job = createSavedJob(name, loc, status, notes, targetId, client, jobDate, jobTime);

    if (targetId) {
      const idx = S.jobs.findIndex(j => j.id === targetId);
      if (idx !== -1) S.jobs[idx] = job;
      else S.jobs.unshift(job);
    } else {
      S.jobs.unshift(job);
    }
    S.activeJobId = job.id;
    $('save-box').classList.add('hidden');
    saveState();
    syncNavBadges();
    renderAll();
    toast(targetId ? `Updated "${job.name}"` : `Saved "${job.name}"`);
  }

  function loadJobIntoOptimizer(jobId) {
    const job = S.jobs.find(j => j.id === jobId);
    if (!job) return;
    S.wins = JSON.parse(JSON.stringify(job.wins || []));
    S.rollsByFilm = JSON.parse(JSON.stringify(job.rollsByFilm || {}));
    S.selByFilm = { ...(job.selByFilm || {}) };
    S.stratByFilm = { ...(job.stratByFilm || {}) };
    S.checked = { ...(job.checked || {}) };
    S.bleed = job.bleed === 1 ? 1 : 0;
    S.trim = Number(job.trim) || 4;
    S.tail = Number(job.tail) || 4;
    S.activeFilm = getFilmOrder()[0] || '';
    S.activeJobId = job.id;

    const maxId = S.wins.reduce((m, w) => Math.max(m, Number(w.id) || 0), 19);
    uid = Math.max(uid, maxId + 1);

    syncTrim();
    syncTail();
    setBleed(S.bleed, false);
    renderWins();
    renderAll();
    syncNavBadges();
    closeJobModal();
    setView('optimizer');
    toast(`Loaded "${job.name}"`);
  }

  function formatDateShort(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (_) { return ''; }
  }

  function statusLabel(st) {
    if (st === 'completed') return 'Completed';
    if (st === 'draft') return 'Draft';
    return 'In Progress';
  }

  let jobsViewMode = 'calendar';
  let calYear = new Date().getFullYear();
  let calMonth = new Date().getMonth();
  let selectedCalDayKey = null;
  let weekAnchorTs = Date.now();

  function toDayKey(ts) {
    const d = new Date(ts || Date.now());
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getJobDayKey(j) {
    if (j && typeof j.jobDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.jobDate)) {
      return j.jobDate;
    }
    return toDayKey(j.updatedAt || j.createdAt);
  }

  function formatDayHeading(dk) {
    const [y, m, d] = dk.split('-').map(Number);
    if (!y || !m || !d) return dk;
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function getFilteredChronologicalJobs() {
    const jobsArr = Array.isArray(S.jobs) ? S.jobs : [];
    const q = ($('jobs-search').value || '').trim().toLowerCase();
    const stFilter = $('jobs-status-filter').value;

    const filtered = jobsArr.filter(j => {
      if (!j) return false;
      if (stFilter !== 'all' && j.status !== stFilter) return false;
      if (!q) return true;
      const dk = getJobDayKey(j);
      const hay = [j.name, j.client, j.location, j.notes, dk, ...(j.summary?.filmTypes || [])].join(' ').toLowerCase();
      return hay.includes(q);
    });

    return [...filtered].sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  }

  function renderScheduleRowHtml(j) {
    const sum = j.summary || {};
    const timeLbl = formatTime12(j.jobTime) || '9:00 AM';
    const sfLbl = sum.netSqFt ? `${sum.netSqFt} sf` : `${sum.paneCount || 0}p`;
    return `
    <div class="sched-row" data-open-job="${esc(j.id)}">
      <div class="sched-time mono">
        <div>${esc(timeLbl)}</div>
        <span>${esc(sfLbl)}</span>
      </div>
      <div class="sched-main">
        <div class="sched-title">${esc(j.name)}</div>
        ${j.client ? `<div class="sched-sub">${esc(j.client)}</div>` : ''}
        ${j.location ? `<div class="sched-sub">${esc(j.location)}</div>` : `<div class="sched-sub" style="opacity:.65">No address entered</div>`}
      </div>
      <span class="st-badge st-${esc(j.status || 'in_progress')} mono">${statusLabel(j.status)}</span>
    </div>`;
  }

  function renderFullMonthCalendar(byDay) {
    const wrap = $('jobs-cal-wrap');
    if (!wrap) return;

    const firstDay = new Date(calYear, calMonth, 1);
    const startDow = firstDay.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const monthLabel = firstDay.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const todayKey = toDayKey(Date.now());

    if (!selectedCalDayKey) {
      selectedCalDayKey = byDay.has(todayKey) ? todayKey : ([...byDay.keys()][0] || todayKey);
    }

    let cells = '';
    for (let i = 0; i < startDow; i++) {
      cells += `<div class="cal-cell empty"></div>`;
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dk = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayJobs = byDay.get(dk) || [];
      const isSel = dk === selectedCalDayKey;
      const isTod = dk === todayKey;
      const dots = dayJobs.length ? `<div class="cal-dots">${dayJobs.slice(0, 4).map(jj => `<span class="cal-dot st-${esc(jj.status || 'in_progress')}"></span>`).join('')}</div>` : '';
      cells += `
      <button type="button" data-cal-day="${dk}" class="cal-cell ${dayJobs.length ? 'has-jobs' : ''} ${isSel ? 'sel' : ''} ${isTod ? 'today' : ''}">
        <span class="cal-num mono">${d}</span>
        ${dots}
      </button>`;
    }

    const dayOnlyJobs = byDay.get(selectedCalDayKey) || [];
    const dayPanelHtml = `
    <div class="cal-day-panel">
      <div class="sec-hdr" style="margin-bottom:8px">
        <div class="sec-ttl mono">Jobs on ${esc(formatDayHeading(selectedCalDayKey))} (${dayOnlyJobs.length})</div>
      </div>
      ${dayOnlyJobs.length
        ? `<div class="jobs-list">${dayOnlyJobs.map(renderScheduleRowHtml).join('')}</div>`
        : `<div style="text-align:center;padding:16px;border-radius:10px;background:var(--card);border:1px solid var(--bdr);color:var(--dim);font-size:12.5px">No jobs on this day.</div>`}
    </div>`;

    wrap.innerHTML = `
    <div class="cal-box">
      <div class="cal-hdr">
        <button type="button" id="btn-cal-prev" class="btn-sec">← Prev</button>
        <div class="cal-title mono">${esc(monthLabel)}</div>
        <button type="button" id="btn-cal-next" class="btn-sec">Next →</button>
      </div>
      <div class="cal-dow mono">
        <div>S</div><div>M</div><div>T</div><div>W</div><div>T</div><div>F</div><div>S</div>
      </div>
      <div class="cal-grid">${cells}</div>
    </div>
    ${dayPanelHtml}
  `;

    $('btn-cal-prev').onclick = () => {
      calMonth--;
      if (calMonth < 0) { calMonth = 11; calYear--; }
      renderJobsPage();
    };
    $('btn-cal-next').onclick = () => {
      calMonth++;
      if (calMonth > 11) { calMonth = 0; calYear++; }
      renderJobsPage();
    };
    wrap.querySelectorAll('[data-cal-day]').forEach(btn => {
      btn.onclick = () => {
        selectedCalDayKey = btn.dataset.calDay;
        renderJobsPage();
      };
    });
  }

  function renderTwoWeekList(jobs, byDay) {
    const listEl = $('jobs-list');
    if (!listEl) return;

    const anchor = new Date(weekAnchorTs);
    anchor.setHours(0, 0, 0, 0);
    const weekStart = new Date(anchor);
    weekStart.setDate(anchor.getDate() - anchor.getDay());
    const todayKey = toDayKey(Date.now());
    const rangeEnd = new Date(weekStart);
    rangeEnd.setDate(weekStart.getDate() + 13);
    const rangeLabel = `${weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${rangeEnd.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;

    let twoWeekCells = '';
    for (let i = 0; i < 14; i++) {
      const dt = new Date(weekStart);
      dt.setDate(weekStart.getDate() + i);
      const dk = toDayKey(dt.getTime());
      const dayJobs = byDay.get(dk) || [];
      const isTod = dk === todayKey;
      const isFirstOfMonth = dt.getDate() === 1;
      const dayNumText = isFirstOfMonth ? `${dt.getDate()}<span class="cal-mo-sub">${dt.toLocaleDateString(undefined, { month: 'short' }).toUpperCase()}</span>` : `${dt.getDate()}`;
      const dots = dayJobs.length ? `<div class="cal-dots">${dayJobs.slice(0, 3).map(() => `<span class="cal-dot"></span>`).join('')}</div>` : '';
      twoWeekCells += `
      <button type="button" data-wk-day="${dk}" class="cal-cell ${dayJobs.length ? 'has-jobs' : ''} ${isTod ? 'today' : ''}">
        <span class="cal-num mono">${dayNumText}</span>
        ${dots}
      </button>`;
    }

    const sortedDays = [...byDay.keys()].sort((a, b) => a.localeCompare(b));
    const timelineHtml = sortedDays.length
      ? sortedDays.map(dk => `
      <div class="sched-day-grp" data-day-group="${esc(dk)}">
        <div class="sched-day-hdr mono">${esc(formatDayHeading(dk))}</div>
        <div class="sched-day-rows">${byDay.get(dk).map(renderScheduleRowHtml).join('')}</div>
      </div>`).join('')
      : `<div style="text-align:center;padding:18px;border-radius:12px;background:var(--inner);border:1px solid var(--bdr);color:var(--dim);font-size:13px">No saved jobs yet.</div>`;

    listEl.innerHTML = `
    <div class="cal-box">
      <div class="cal-hdr">
        <button type="button" id="btn-wk-prev" class="btn-sec">← 2 Wks</button>
        <div class="cal-title mono">${esc(rangeLabel)}</div>
        <button type="button" id="btn-wk-next" class="btn-sec">2 Wks →</button>
      </div>
      <div class="cal-dow mono">
        <div>S</div><div>M</div><div>T</div><div>W</div><div>T</div><div>F</div><div>S</div>
      </div>
      <div class="cal-grid">${twoWeekCells}</div>
    </div>
    <div class="sched-scroll-box">
      <div class="sched-dir-note mono">↑ Scroll up for older/past jobs • Scroll down for newer/future jobs ↓</div>
      ${timelineHtml}
    </div>
  `;

    $('btn-wk-prev').onclick = () => {
      weekAnchorTs -= 14 * 86400000;
      renderJobsPage();
    };
    $('btn-wk-next').onclick = () => {
      weekAnchorTs += 14 * 86400000;
      renderJobsPage();
    };
    listEl.querySelectorAll('[data-wk-day]').forEach(btn => {
      btn.onclick = () => {
        const dk = btn.dataset.wkDay;
        const targetGroup = listEl.querySelector(`[data-day-group="${dk}"]`);
        if (targetGroup) {
          targetGroup.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          toast(`No jobs logged on ${formatDayHeading(dk)}`);
        }
      };
    });
  }

  function renderJobsPage() {
    syncNavBadges();
    const listEl = $('jobs-list');
    const calWrap = $('jobs-cal-wrap');
    const isCal = jobsViewMode === 'calendar';

    if ($('btn-jobs-cal')) $('btn-jobs-cal').className = 'pill mono' + (isCal ? ' on-cy' : '');
    if ($('btn-jobs-list')) $('btn-jobs-list').className = 'pill mono' + (!isCal ? ' on-cy' : '');
    if (calWrap) calWrap.classList.toggle('hidden', !isCal);
    if (listEl) listEl.classList.toggle('hidden', isCal);

    const jobs = getFilteredChronologicalJobs();
    const byDay = new Map();
    jobs.forEach(j => {
      const dk = getJobDayKey(j);
      if (!byDay.has(dk)) byDay.set(dk, []);
      byDay.get(dk).push(j);
    });

    if (isCal) {
      renderFullMonthCalendar(byDay);
    } else {
      renderTwoWeekList(jobs, byDay);
    }
  }

  function openJobModal(jobId) {
    const job = S.jobs.find(j => j.id === jobId);
    if (!job) return;
    viewingJobId = job.id;
    const sum = job.summary || {};
    $('jm-title').textContent = job.name;
    $('jm-meta').textContent = `${statusLabel(job.status)} • ${job.location || 'No location'} • Updated ${formatDateShort(job.updatedAt)}`;

    const breakdown = sum.filmBreakdown || [];
    const breakdownHtml = breakdown.length ? `
    <div class="cs-group">
      <div class="sec-ttl mono" style="margin-bottom:2px">Film &amp; Roll Usage Summary</div>
      <table class="cs-tbl mono">
        <thead><tr><th>Film Type</th><th>Roll Plan</th><th>Panes</th><th>Glass</th><th>Pull / Film</th></tr></thead>
        <tbody>
          ${breakdown.map(b => `
            <tr>
              <td style="font-weight:700;color:var(--pur2)">${esc(b.film)}</td>
              <td>${esc(b.rollPlan)}</td>
              <td>${b.panes}</td>
              <td>${b.netSqFt} sf</td>
              <td>${b.pullFt ? `${b.pullFt} ft (${b.filmSqFt} sf)` : '—'}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` : '';

    const groupedWins = new Map();
    (job.wins || []).forEach(w => {
      const fn = (w.film || 'Standard Film').trim() || 'Standard Film';
      if (!groupedWins.has(fn)) groupedWins.set(fn, []);
      groupedWins.get(fn).push(w);
    });

    const cutSheetHtml = [...groupedWins.entries()].map(([fn, rows]) => `
    <div class="cs-group">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="film-bdg mono">${esc(fn)}</span>
        <span class="mono" style="font-size:11px;color:var(--mut)">${rows.reduce((s, r) => s + r.qty, 0)} pane(s)</span>
      </div>
      <table class="cs-tbl">
        <thead><tr><th>Room / Label</th><th class="mono">Qty</th><th class="mono">Width"</th><th class="mono">Height"</th><th class="mono">Sq Ft</th></tr></thead>
        <tbody>
          ${rows.map(r => {
      const sf = (((r.w + (job.bleed || 0)) * (r.h + (job.bleed || 0)) * r.qty) / 144).toFixed(1);
      return `<tr><td><strong>${esc(r.room || 'Window')}</strong></td><td class="mono">${r.qty}</td><td class="mono">${r.w}"</td><td class="mono">${r.h}"</td><td class="mono">${sf}</td></tr>`;
    }).join('')}
        </tbody>
      </table>
    </div>`).join('');

    const curJobDate = getJobDayKey(job);
    const curJobTime = job.jobTime || '09:00';

    $('jm-body').innerHTML = `
    <div class="cs-group">
      <div class="sec-ttl mono">Schedule Date, Time &amp; Status</div>
      <div class="save-grid">
        <div>
          <span class="m-lbl mono" style="text-align:left">Job Date</span>
          <input type="date" id="jm-edit-date" value="${esc(curJobDate)}">
        </div>
        <div>
          <span class="m-lbl mono" style="text-align:left">Start Time</span>
          <input type="time" id="jm-edit-time" value="${esc(curJobTime)}">
        </div>
        <div>
          <span class="m-lbl mono" style="text-align:left">Customer / Client</span>
          <input type="text" id="jm-edit-client" value="${esc(job.client || '')}" placeholder="Optional customer name">
        </div>
        <div>
          <span class="m-lbl mono" style="text-align:left">Status</span>
          <select id="jm-edit-status">
            <option value="completed" ${job.status === 'completed' ? 'selected' : ''}>Completed</option>
            <option value="in_progress" ${job.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
            <option value="draft" ${job.status === 'draft' ? 'selected' : ''}>Scheduled / Draft</option>
          </select>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:6px">
        <button type="button" id="btn-jm-save-meta" class="btn-sec">Save Schedule Changes</button>
      </div>
    </div>

    <div class="kpi-grid mono" style="margin-top:0">
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">PANES</span><strong style="font-size:14px">${sum.paneCount || 0}</strong></div>
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">NET GLASS</span><strong style="font-size:14px;color:var(--cy2)">${sum.netSqFt || 0} sf</strong></div>
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">EST. PULL</span><strong style="font-size:14px;color:var(--amb2)">${sum.estimatedPullFt || 0} ft</strong></div>
      <div class="kpi"><span style="font-size:9px;color:var(--dim)">EST. WASTE</span><strong style="font-size:14px;color:var(--em2)">${sum.wastePct ?? 0}%</strong></div>
    </div>
    ${job.notes ? `<div style="padding:9px 11px;border-radius:10px;background:var(--inner);border:1px solid var(--bdr);font-size:12px"><strong>Job Notes:</strong> ${esc(job.notes)}</div>` : ''}
    <div class="mono" style="font-size:11px;color:var(--mut)">Settings: +${job.bleed || 0}" margin • ${job.trim || 4}" max side-trim • ${job.tail || 4}" max tail</div>
    ${breakdownHtml}
    ${cutSheetHtml}
  `;

    $('btn-jm-save-meta').onclick = () => {
      const edDate = $('jm-edit-date').value || curJobDate;
      const edTime = $('jm-edit-time').value || curJobTime;
      const edClient = $('jm-edit-client').value.trim();
      const edStatus = $('jm-edit-status').value;
      job.jobDate = edDate;
      job.jobTime = edTime;
      job.client = edClient;
      job.status = edStatus;
      job.updatedAt = parseJobTimestamp(edDate, edTime, job.updatedAt);
      saveState();
      renderJobsPage();
      openJobModal(job.id);
      toast(`Updated schedule for "${job.name}"`);
    };

    $('job-modal').classList.remove('hidden');
  }

  function closeJobModal() {
    viewingJobId = null;
    $('job-modal').classList.add('hidden');
  }

  /* Theme & Optional Shop Name */
  function applyThemePreset(preset, persist = true) {
    const valid = ['dark', 'light', 'solar', 'high-contrast'];
    const chosen = valid.includes(preset) ? preset : 'dark';
    S.themePreset = chosen;
    const isLightMode = chosen === 'light' || chosen === 'high-contrast';
    document.body.classList.toggle('light', chosen === 'light');
    if (chosen === 'dark' || chosen === 'light') {
      document.body.removeAttribute('data-theme');
    } else {
      document.body.setAttribute('data-theme', chosen);
    }
    $('btn-theme').textContent = isLightMode ? '🌙' : '☀️';
    $('meta-theme').setAttribute('content', isLightMode ? '#eef2f7' : '#0b0f19');
    try { localStorage.setItem('hc_theme', chosen); } catch (_) { }
    syncThemeButtons();
    if (persist) saveState();
  }

  function syncThemeButtons() {
    document.querySelectorAll('[data-preset]').forEach(btn => {
      btn.classList.toggle('act', btn.dataset.preset === S.themePreset);
    });
  }

  function renderShop() {
    const slot = $('shop-slot');
    const v = (S.shop || '').trim();
    slot.innerHTML = v
      ? `<button type="button" id="b-shop-ed" class="shop-btn mono">${esc(v)} ✎</button>`
      : `<button type="button" id="b-shop-ed" class="shop-add mono">+ Add Shop Name</button>`;
    $('b-shop-ed').onclick = () => {
      const bar = $('shop-bar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) { $('shop-in').value = S.shop; $('shop-in').focus(); }
    };
  }

  function saveShop(val) {
    S.shop = (val || '').trim().slice(0, 40);
    try { S.shop ? localStorage.setItem('hc_shop', S.shop) : localStorage.removeItem('hc_shop'); } catch (_) { }
    saveState();
    renderShop();
    $('shop-bar').classList.add('hidden');
    toast(S.shop ? `Shop set: ${S.shop}` : 'Shop name hidden');
  }

  /* Section 2: Rolls & Inventory Roll Assignment */
  function renderRolls() {
    const curFilm = getCurrentFilm();
    const titleEl = $('rolls-title');
    if (titleEl) {
      titleEl.innerHTML = curFilm
        ? `<span class="dot" style="background:var(--amb)"></span>2. Rolls On Hand — <span style="color:var(--pur2)">${esc(curFilm)}</span>`
        : `<span class="dot" style="background:var(--amb)"></span>2. Rolls On Hand`;
    }

    const assignBar = $('inv-assign-bar');
    if (assignBar && curFilm) {
      const matchingRolls = S.inventory
        .filter(r => r.film.toLowerCase() === curFilm.toLowerCase() && r.remainingFt > 0)
        .sort((a, b) => b.width - a.width || b.remainingFt - a.remainingFt);
      const assignedRolls = getAssignedRollsForFilm(curFilm);
      const assignedIds = new Set(assignedRolls.map(r => r.id));

      if (matchingRolls.length) {
        const unassignedOptions = matchingRolls.filter(r => !assignedIds.has(r.id));
        const selectedChips = assignedRolls.map(r => {
          const lowTag = isRollLow(r) ? ' • LOW' : '';
          return `<span class="inv-sel-tag mono">
          <strong>${r.width}" • #${esc(r.boxLot)}</strong> (${r.remainingFt} ft${lowTag})
          <button type="button" data-unpick-inv="${esc(r.id)}" title="Remove box">✕</button>
        </span>`;
        }).join('');

        const dedMsg = assignedRolls.length
          ? `<div class="mono" style="font-size:11px;color:var(--em2)">✓ Auto-deduct active for ${assignedRolls.length} selected box${assignedRolls.length > 1 ? 'es' : ''}. Toggle widths below anytime to compare waste.</div>`
          : `<div class="mono" style="font-size:11px;color:var(--mut)">Pick boxes from the dropdown to auto-deduct footage when checking off pulls.</div>`;

        assignBar.innerHTML = `
        <div class="inv-assign-row">
          <span class="mono" style="font-size:11px;font-weight:800;color:var(--cy2)">📦 Inventory Boxes (${esc(curFilm)}):</span>
          <div style="display:flex;gap:6px;align-items:center;flex:1;max-width:440px">
            <select id="sel-inv-add-box" ${unassignedOptions.length ? '' : 'disabled'}>
              <option value="">${unassignedOptions.length ? '+ Add a box to compare / track...' : 'All available boxes added'}</option>
              ${unassignedOptions.map(r => `<option value="${esc(r.id)}">${r.width}" — #${esc(r.boxLot)} (${r.remainingFt} ft left${r.receivedDate ? ' • ' + esc(r.receivedDate) : ''}${isRollLow(r) ? ' • LOW' : ''})</option>`).join('')}
            </select>
            ${assignedRolls.length ? `<button type="button" id="btn-clr-inv-picks" class="btn-del" style="padding:4px 8px;font-size:11px;white-space:nowrap">Clear All</button>` : ''}
          </div>
        </div>
        ${selectedChips ? `<div class="inv-sel-list">${selectedChips}</div>` : ''}
        ${dedMsg}
      `;
        assignBar.classList.remove('hidden');

        const addSel = $('sel-inv-add-box');
        if (addSel) {
          addSel.onchange = e => {
            const id = e.target.value;
            if (!id) return;
            const picked = matchingRolls.find(r => r.id === id);
            if (!picked) return;
            const curIds = Array.isArray(S.assignedRollsByFilm[curFilm]) ? [...S.assignedRollsByFilm[curFilm]] : [];
            if (!curIds.includes(id)) curIds.push(id);
            S.assignedRollsByFilm[curFilm] = curIds;

            const rList = getRollsForFilm(curFilm);
            const targetWidthRow = rList.find(item => Number(item.w) === Number(picked.width));
            if (targetWidthRow) targetWidthRow.on = true;
            else rList.push({ w: Number(picked.width), on: true, cust: true });

            delete S.selByFilm[curFilm];
            renderAll();
            toast(`Added #${picked.boxLot} (${picked.width}")`);
          };
        }

        assignBar.querySelectorAll('[data-unpick-inv]').forEach(btn => {
          btn.onclick = () => {
            const id = btn.dataset.unpickInv;
            const curIds = Array.isArray(S.assignedRollsByFilm[curFilm]) ? S.assignedRollsByFilm[curFilm].filter(x => x !== id) : [];
            if (curIds.length) S.assignedRollsByFilm[curFilm] = curIds;
            else delete S.assignedRollsByFilm[curFilm];
            delete S.selByFilm[curFilm];
            renderAll();
          };
        });

        const clrBtn = $('btn-clr-inv-picks');
        if (clrBtn) {
          clrBtn.onclick = () => {
            delete S.assignedRollsByFilm[curFilm];
            delete S.selByFilm[curFilm];
            renderAll();
            toast('Cleared box selection');
          };
        }
      } else {
        assignBar.classList.add('hidden');
      }
    } else if (assignBar) {
      assignBar.classList.add('hidden');
    }

    const list = curFilm ? getRollsForFilm(curFilm) : S.defaultRolls;
    const sorted = [...list].sort((a, b) => b.w - a.w);
    $('roll-grid').innerHTML = sorted.map(r => `
    <button type="button" data-tog="${r.w}" class="r-tog ${r.on ? 'on' : ''}">
      <span class="r-w mono">${r.w}"</span>
      <span class="r-st mono">${r.on ? 'On Hand' : 'Off'}</span>
      ${r.cust ? `<span data-rm="${r.w}" class="r-rm">✕</span>` : ''}
    </button>
  `).join('');
  }

  function setBleed(v, notify = true) {
    S.bleed = v;
    $('b-0').className = 'pill mono' + (v === 0 ? ' on-amb' : '');
    $('b-1').className = 'pill mono' + (v === 1 ? ' on-amb' : '');
    updateSum();
    renderAll();
    if (notify) toast(v === 0 ? 'Exact sizes (+0")' : 'Added +1" margin to W & H');
  }

  function syncTrim() {
    document.querySelectorAll('[data-trim]').forEach(b => {
      b.className = 'pill mono' + (+b.dataset.trim === S.trim ? ' on-cy' : '');
    });
  }

  function syncTail() {
    document.querySelectorAll('[data-tail]').forEach(b => {
      b.className = 'pill mono' + (+b.dataset.tail === S.tail ? ' on-amb' : '');
    });
  }

  /* Section 1: Window Cut List & Context-Aware Multi-Film Parser */
  function renderWins() {
    const el = $('w-list');
    if (!S.wins.length) {
      el.innerHTML = `<div style="text-align:center;padding:20px;border-radius:11px;background:var(--inner);border:1px solid var(--bdr);color:var(--dim);font-size:13px">No measurements yet. Tap "+ Add Window Measurement", "+ Add Film Group", or "Quick Paste Note".</div>`;
      updateSum();
      return;
    }
    el.innerHTML = S.wins.map(w => `
    <div class="w-row" data-id="${w.id}">
      <div class="w-film"><span class="m-lbl mono">Film</span><input type="text" list="film-presets" data-f="film" value="${esc(w.film || 'Standard Film')}" placeholder="Film Type"></div>
      <div class="w-room"><span class="m-lbl mono">Room</span><input type="text" data-f="room" value="${esc(w.room)}" placeholder="Room / Label"></div>
      <div><span class="m-lbl mono">Qty</span><input type="number" style="color:var(--amb2)" data-f="qty" value="${w.qty}" min="1" max="200"></div>
      <div><span class="m-lbl mono">Width"</span><input type="number" data-f="w" value="${w.w}" min="1" max="144" step="0.25"></div>
      <div><span class="m-lbl mono">Height"</span><input type="number" data-f="h" value="${w.h}" min="1" max="240" step="0.25"></div>
      <div style="display:flex;justify-content:center"><button type="button" class="btn-del" data-del="${w.id}">✕</button></div>
    </div>
  `).join('');
    updateSum();
  }

  function updateSum() {
    let cnt = 0, area = 0;
    const films = new Set();
    S.wins.forEach(w => {
      cnt += w.qty;
      area += (w.w + S.bleed) * (w.h + S.bleed) * w.qty;
      films.add((w.film || 'Standard Film').trim() || 'Standard Film');
    });
    $('in-sum').innerHTML = `<span>Film Queue: <strong style="color:var(--pur2)">${films.size}</strong> • Panes: <strong style="color:var(--txt)">${cnt}</strong></span><span>Net Glass: <strong style="color:var(--cy2)">${(area / 144).toFixed(1)} sq ft</strong></span>`;
  }

  function normalizeFilmName(raw) {
    let t = (raw || '').replace(/^[-–—:*#\s]+|[-–—:*#\s]+$/g, '').trim();
    if (/^\[(.+)\]$/.test(t)) t = t.replace(/^\[|\]$/g, '').trim();
    t = t.replace(/^film\s*[:\-]\s*/i, '').trim();
    if (!t) return '';
    const low = t.toLowerCase();
    if (/^(dual\s*reflective|dr)(\s*\d+)?$/i.test(low)) return t.toUpperCase().startsWith('DR') ? t.toUpperCase() : `Dual Reflective (${t})`;
    if (/^(evening\s*view|ev)(\s*\d+)?$/i.test(low)) return t.toUpperCase().startsWith('EV') ? t.toUpperCase() : `Evening View (${t})`;
    if (/^white\s*frost$/i.test(low)) return 'White Frost';
    if (/^frost(ed)?(\s+.*)?$/i.test(low)) return /frost/i.test(t) ? t : 'Frost';
    if (/^black\s*out$/i.test(low)) return 'Blackout';
    return t;
  }

  function extractInlineFilmAndRoom(labelText, activeFilm) {
    const txt = (labelText || '').replace(/^[-–—:]+|[-–—:]+$/g, '').trim();
    if (!txt) return { film: activeFilm, room: 'Window' };
    const bracket = txt.match(/\[([^\]]+)\]/);
    if (bracket) {
      const film = normalizeFilmName(bracket[1]) || activeFilm;
      const room = txt.replace(bracket[0], '').replace(/^[-–—:\s]+|[-–—:\s]+$/g, '').trim() || 'Window';
      return { film, room };
    }
    const known = txt.match(/\b(ceramic\s*\d*|blackout|white\s*frost|dual\s*reflective(?:\s*\d+)?|\bdr\s*\d*\b|evening\s*view(?:\s*\d+)?|\bev\s*\d*\b|frost(?:ed)?|security)\b/i);
    if (known) {
      const film = normalizeFilmName(known[0]) || activeFilm;
      const room = txt.replace(known[0], '').replace(/^[-–—:\s]+|[-–—:\s]+$/g, '').trim() || 'Window';
      return { film, room };
    }
    return { film: activeFilm, room: txt };
  }

  function parsePaste(replace) {
    const raw = $('paste-txt').value.trim();
    if (!raw) return toast('Paste your notes first');
    let activeFilm = 'Standard Film';
    let lastRoom = 'Window';
    const out = [];
    const rx = /(?:^|[\s\-–—:]+)(?:\((\d+)\)\s*)?(\d+(?:\.\d+)?)\s*[xX*×]\s*(\d+(?:\.\d+)?)(?:\s*\((\d+)\))?(?:\s*[-–—]\s*\d+(?:\.\d+)?)?/;

    for (const ln of raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
      const cl = ln
        .replace(/\s*[-–—]\s*~?\d+(?:\.\d+)?\s*(?:sq\s*ft|sf)?$/i, '')
        .replace(/~?\d+(?:\.\d+)?\s*sq\s*ft/i, '')
        .trim();
      const m = cl.match(rx);
      if (m) {
        const qty = parseInt(m[1] || m[4] || '1', 10);
        const w = parseFloat(m[2]);
        const h = parseFloat(m[3]);
        const before = cl.slice(0, m.index).trim();
        const after = cl.slice(m.index + m[0].length).trim();
        const rest = [before, after].filter(Boolean).join(' ').trim();
        if (qty > 0 && w > 0 && h > 0) {
          if (rest) {
            const ex = extractInlineFilmAndRoom(rest, activeFilm);
            lastRoom = ex.room;
            out.push({ id: uid++, film: ex.film, room: ex.room, qty, w, h });
          } else {
            out.push({ id: uid++, film: activeFilm, room: lastRoom, qty, w, h });
          }
        }
      } else {
        const isFilmHeader = /^(film\s*:|\[.+\]|[\-–—]{2,}|black\s*film|white\s*frost|ceramic|blackout|dual\s*reflective|\bdr\b|evening\s*view|\bev\b|frost|security|decorative)/i.test(cl);
        if (isFilmHeader || !out.length) {
          const norm = normalizeFilmName(cl);
          if (norm) {
            activeFilm = norm;
            lastRoom = 'Window';
          }
        } else {
          const ex = extractInlineFilmAndRoom(cl, activeFilm);
          if (ex.film !== activeFilm) {
            activeFilm = ex.film;
          }
          lastRoom = ex.room.replace(/[:\-]+$/, '').trim() || lastRoom;
        }
      }
    }
    if (!out.length) return toast('No "W x H" measurements detected');
    S.wins = replace ? out : [...S.wins, ...out];
    if (replace) { S.activeFilm = out[0].film; S.activeJobId = null; }
    $('paste-txt').value = '';
    $('paste-box').classList.add('hidden');
    S.checked = {};
    syncNavBadges();
    renderWins(); renderAll();
    toast(`Imported ${out.length} measurement(s)`);
  }

  /* =========================================================================
     OPTIMIZER ENGINE: 2-Blade Left-Aligned + Tail Allowance + Multi-Stage + Multi-Roll
     ========================================================================= */
  function getBlades(lanes, rw) {
    const act = lanes.reduce((a, b) => a + b, 0);
    let b1 = null, b2 = null;
    if (lanes.length === 1 && lanes[0] < rw) b1 = lanes[0];
    else if (lanes.length === 2) { b1 = lanes[0]; if (lanes[0] + lanes[1] < rw) b2 = lanes[0] + lanes[1]; }
    else if (lanes.length === 3) { b1 = lanes[0]; b2 = lanes[0] + lanes[1]; }
    return { b1, b2, act, sideWaste: Math.max(0, Math.round((rw - act) * 100) / 100) };
  }

  function fitStrip(p, sw, maxTrim) {
    const opts = [];
    if (p.w <= sw + 1e-6 && sw - p.w <= maxTrim + 1e-6) opts.push({ sw: p.w, ph: p.h, rot: false, slk: Math.max(0, sw - p.w) });
    if (p.h <= sw + 1e-6 && sw - p.h <= maxTrim + 1e-6) opts.push({ sw: p.h, ph: p.w, rot: true, slk: Math.max(0, sw - p.h) });
    if (!opts.length) return null;
    opts.sort((a, b) => Math.abs(a.ph - b.ph) > 1e-6 ? a.ph - b.ph : a.slk - b.slk);
    return opts[0];
  }

  function fitCfg(p, lanes, maxTrim) {
    let best = null;
    for (let i = 0; i < lanes.length; i++) {
      const f = fitStrip(p, lanes[i], maxTrim);
      if (!f) continue;
      const sc = f.ph * 1000 + f.slk;
      if (!best || sc < best.sc) best = { ...f, lIdx: i, sc };
    }
    return best;
  }

  function packCfg(panes, lanes, rw, maxTrim, maxTail = S.tail) {
    const items = [];
    for (const p of panes) {
      const best = fitCfg(p, lanes, maxTrim);
      if (!best) return null;
      const valid = [];
      lanes.forEach((lw, i) => { const f = fitStrip(p, lw, maxTrim); if (f) valid.push({ ...f, lIdx: i }); });
      items.push({ p, best, valid });
    }
    const rem = [...items].sort((a, b) => Math.abs(b.best.ph - a.best.ph) > 1e-6 ? b.best.ph - a.best.ph : b.best.sw - a.best.sw);
    const pulls = [];
    while (rem.length) {
      const anc = rem.shift();
      const slots = new Array(lanes.length).fill(null);
      slots[anc.best.lIdx] = { p: anc.p, f: anc.best };
      for (let l = 0; l < lanes.length; l++) {
        if (slots[l]) continue;
        let bi = -1, bo = null, bp = Infinity;
        for (let i = 0; i < rem.length; i++) {
          const opt = rem[i].valid.find(v => v.lIdx === l);
          if (!opt) continue;
          const diff = Math.abs(opt.ph - anc.best.ph);
          const overTail = Math.max(0, diff - maxTail);
          const pen = diff * 10 + overTail * 250 + (opt.ph > anc.best.ph ? (opt.ph - anc.best.ph) * 50 : 0) + opt.slk;
          if (pen < bp) { bp = pen; bi = i; bo = opt; }
        }
        if (bi !== -1) { const ch = rem.splice(bi, 1)[0]; slots[l] = { p: ch.p, f: bo }; }
      }
      const len = Math.max(...slots.map(s => s ? s.f.ph : 0));
      pulls.push({ len, slots });
    }
    let tailIn = 0, overTailIn = 0;
    for (const pl of pulls) {
      for (let l = 0; l < lanes.length; l++) {
        const t = pl.slots[l] ? Math.max(0, pl.len - pl.slots[l].f.ph) : pl.len;
        tailIn += t;
        if (t > maxTail + 1e-6) overTailIn += (t - maxTail);
      }
    }
    const pullIn = pulls.reduce((s, x) => s + x.len, 0);
    return { lanes, blades: getBlades(lanes, rw), pulls, pullIn, tailIn, overTailIn, filmSqIn: pullIn * rw };
  }

  function genConfigs(rw, panes) {
    const ws = new Set();
    panes.forEach(p => { if (p.w <= rw) ws.add(p.w); if (p.h <= rw) ws.add(p.h); });
    [rw / 2, rw / 3].forEach(v => { const r = Math.round(v * 100) / 100; if (r > 0 && r <= rw) ws.add(r); });
    const arr = [...ws].sort((a, b) => b - a), cfgs = [];
    for (let i = 0; i < arr.length; i++) {
      cfgs.push([arr[i]]);
      for (let j = i; j < arr.length; j++) {
        if (arr[i] + arr[j] <= rw + 1e-6) {
          cfgs.push([arr[i], arr[j]]);
          for (let k = j; k < arr.length; k++) if (arr[i] + arr[j] + arr[k] <= rw + 1e-6) cfgs.push([arr[i], arr[j], arr[k]]);
        }
      }
    }
    return cfgs;
  }

  function solveStages(panes, cfgs, rw, maxTrim) {
    let best1 = null;
    for (const lim of [maxTrim, Infinity]) {
      for (const c of cfgs) {
        const pk = packCfg(panes, c, rw, lim, S.tail);
        if (!pk) continue;
        const bc = (pk.blades.b1 !== null ? 1 : 0) + (pk.blades.b2 !== null ? 1 : 0);
        const sc = pk.filmSqIn * 100 + pk.overTailIn * 4000 + pk.pulls.length * 10 + bc;
        if (!best1 || sc < best1.sc) best1 = { ...pk, sc };
      }
      if (best1) break;
    }

    let unp = [...panes], stages = [], guard = 0;
    while (unp.length && guard++ < 10) {
      let bestB = null;
      for (const c of cfgs) {
        const fit = unp.filter(p => fitCfg(p, c, maxTrim));
        if (!fit.length) continue;
        const ex = unp.filter(p => { const f = fitCfg(p, c, maxTrim); return f && f.slk === 0; });
        for (const sub of (ex.length ? [ex, fit] : [fit])) {
          const pk = packCfg(sub, c, rw, maxTrim, S.tail);
          if (!pk) continue;
          const net = sub.reduce((s, p) => s + p.area, 0);
          const sc = (net / pk.filmSqIn) * 1000 + sub.length * 25 - (pk.filmSqIn - net) * 0.02 - pk.overTailIn * 35;
          if (!bestB || sc > bestB.sc) bestB = { pk, sub, sc };
        }
      }
      if (!bestB) break;
      stages.push(bestB.pk);
      const used = new Set(bestB.sub.map(p => p.id));
      unp = unp.filter(p => !used.has(p.id));
    }

    if (!unp.length && stages.length > 1 && best1) {
      const mSq = stages.reduce((s, x) => s + x.filmSqIn, 0);
      const mOver = stages.reduce((s, x) => s + x.overTailIn, 0);
      if (best1.filmSqIn - mSq > 144 || best1.overTailIn - mOver > S.tail) return stages;
    }
    return best1 ? [best1] : null;
  }

  function finalizeRoll(setups, rw, panes) {
    const netSqIn = panes.reduce((s, p) => s + p.area, 0);
    const pullIn = setups.reduce((s, x) => s + x.pullIn, 0);
    const filmSqIn = setups.reduce((s, x) => s + x.filmSqIn, 0);
    const pullCnt = setups.reduce((s, x) => s + x.pulls.length, 0);
    const wasteSqIn = Math.max(0, filmSqIn - netSqIn);
    return {
      rw, setups: setups.map((x, i) => ({ ...x, num: i + 1 })),
      pullIn, ft: pullIn / 12, filmSf: filmSqIn / 144, netSf: netSqIn / 144,
      wasteSf: wasteSqIn / 144, wastePct: filmSqIn > 0 ? (wasteSqIn / filmSqIn) * 100 : 0,
      pullCnt, filmSqIn, netSqIn
    };
  }

  function solveRoll(rw, panes) {
    const over = panes.filter(p => Math.min(p.w, p.h) > rw);
    if (over.length) return { rw, ok: false, reason: `${over.length} pane(s) exceed ${rw}" roll width.` };
    const cfgs = genConfigs(rw, panes);
    const lw = finalizeRoll(solveStages(panes, cfgs, rw, S.trim), rw, panes);

    const oneB = cfgs.filter(c => { const b = getBlades(c, rw); return (b.b1 !== null ? 1 : 0) + (b.b2 !== null ? 1 : 0) <= 1; });
    let bestFs = null, bestSc = Infinity;
    for (const c of oneB) {
      const s1 = panes.filter(p => fitCfg(p, c, S.trim));
      if (!s1.length) continue;
      const pk1 = packCfg(s1, c, rw, S.trim, S.tail);
      if (!pk1) continue;
      const u1 = new Set(s1.map(p => p.id));
      const rem = panes.filter(p => !u1.has(p.id));
      let all = [pk1];
      if (rem.length) {
        const s2 = solveStages(rem, cfgs, rw, S.trim);
        if (!s2) continue;
        all = [pk1, ...s2];
      }
      const fSq = all.reduce((s, x) => s + x.filmSqIn, 0);
      const pCnt = all.reduce((s, x) => s + x.pulls.length, 0);
      const oTail = all.reduce((s, x) => s + x.overTailIn, 0);
      const sc = fSq * 100 + oTail * 4000 + pCnt * 10 - s1.length * 40 + (c.length === 2 ? Math.abs(c[0] - c[1]) * 0.05 : 0);
      if (sc < bestSc) { bestSc = sc; bestFs = all; }
    }
    let fs = null;
    if (bestFs) {
      const cand = finalizeRoll(bestFs, rw, panes);
      const same = cand.setups.length === lw.setups.length && cand.setups.every((x, i) => x.blades.b1 === lw.setups[i].blades.b1 && x.blades.b2 === lw.setups[i].blades.b2);
      if (!same) fs = cand;
    }
    return { rw, ok: true, lw, fs };
  }

  function aggAllocs(allocs) {
    const pullIn = allocs.reduce((s, a) => s + a.pullIn, 0);
    const filmSqIn = allocs.reduce((s, a) => s + a.filmSqIn, 0);
    const netSqIn = allocs.reduce((s, a) => s + a.netSqIn, 0);
    const pullCnt = allocs.reduce((s, a) => s + a.pullCnt, 0);
    const wasteSqIn = Math.max(0, filmSqIn - netSqIn);
    return {
      allocs, pullIn, ft: pullIn / 12, filmSf: filmSqIn / 144, netSf: netSqIn / 144,
      wasteSf: wasteSqIn / 144, wastePct: filmSqIn > 0 ? (wasteSqIn / filmSqIn) * 100 : 0,
      pullCnt, filmSqIn
    };
  }

  function findMultiPlans(activeRolls, panes) {
    if (activeRolls.length < 2 || panes.length < 2) return [];
    const gMap = new Map();
    panes.forEach(p => {
      const k = `${Math.min(p.w, p.h)}x${Math.max(p.w, p.h)}`;
      if (!gMap.has(k)) gMap.set(k, []);
      gMap.get(k).push(p);
    });
    let grps = [...gMap.values()];
    if (grps.length < 2) return [];
    if (grps.length > 7) {
      grps.sort((a, b) => Math.min(b[0].w, b[0].h) - Math.min(a[0].w, a[0].h));
      while (grps.length > 7) { const t = grps.pop(); grps[grps.length - 1].push(...t); }
    }
    const rws = [...activeRolls].sort((a, b) => b - a);
    const total = Math.pow(rws.length, grps.length);
    const bestByCombo = new Map();

    for (let m = 0; m < total; m++) {
      let tmp = m, bkts = new Map(), ok = true;
      for (let g = 0; g < grps.length; g++) {
        const rw = rws[tmp % rws.length];
        tmp = Math.floor(tmp / rws.length);
        if (Math.min(grps[g][0].w, grps[g][0].h) > rw) { ok = false; break; }
        if (!bkts.has(rw)) bkts.set(rw, []);
        bkts.get(rw).push(...grps[g]);
      }
      if (!ok || bkts.size < 2 || bkts.size > 3) continue;
      const usedRws = [...bkts.keys()].sort((a, b) => b - a);
      const lwA = [], fsA = [];
      let hasFs = false, bOk = true;
      for (const rw of usedRws) {
        const res = solveRoll(rw, bkts.get(rw));
        if (!res.ok) { bOk = false; break; }
        lwA.push(res.lw);
        if (res.fs) { fsA.push(res.fs); hasFs = true; } else fsA.push(res.lw);
      }
      if (!bOk) continue;
      const key = usedRws.join('+');
      const lwAgg = aggAllocs(lwA);
      const prev = bestByCombo.get(key);
      if (!prev || lwAgg.filmSqIn < prev.lw.filmSqIn - 1e-3) {
        const desc = lwA.map(a => `${a.rw}" (${a.setups.reduce((s, st) => s + st.pulls.reduce((ps, p) => ps + p.slots.filter(Boolean).length, 0), 0)}p)`).join(', ');
        bestByCombo.set(key, {
          id: `multi-${key}`, multi: true, rws: usedRws,
          label: usedRws.map(w => `${w}"`).join(' + ') + ' Rolls',
          sub: `Split across ${usedRws.length} rolls: ${desc}`,
          ok: true, lw: lwAgg, fs: hasFs ? aggAllocs(fsA) : null
        });
      }
    }
    return [...bestByCombo.values()];
  }

  /* =========================================================================
     SINGLE-FILM CUT QUEUE RENDERING
     ========================================================================= */
  function renderAll() {
    const rollsSec = $('rolls-sec');
    if (rollsSec) rollsSec.classList.toggle('hidden', !S.wins.length);
    renderRolls();
    syncNavBadges();
    saveState();

    const resEl = $('results');
    if (!S.wins.length) {
      resEl.innerHTML = '';
      return;
    }

    const filmOrder = getFilmOrder();
    const curFilm = getCurrentFilm();
    const fIdx = filmOrder.indexOf(curFilm);

    const filmBuckets = new Map();
    filmOrder.forEach(f => filmBuckets.set(f, []));
    S.wins.forEach(w => {
      const fName = (w.film || 'Standard Film').trim() || 'Standard Film';
      const ew = Math.round((w.w + S.bleed) * 100) / 100, eh = Math.round((w.h + S.bleed) * 100) / 100;
      for (let i = 0; i < w.qty; i++) filmBuckets.get(fName).push({ id: `${w.id}-${i}`, film: fName, room: w.room || 'Window', w: ew, h: eh, area: ew * eh });
    });

    const activeRolls = getRollsForFilm(curFilm).filter(r => r.on).map(r => r.w);
    const panes = filmBuckets.get(curFilm) || [];

    const qTabs = filmOrder.map((f, idx) => {
      const isAct = f === curFilm;
      const pCount = filmBuckets.get(f).length;
      return `<button type="button" data-qfilm="${esc(f)}" class="q-tab ${isAct ? 'act' : ''}">
      <span class="mono">${idx + 1}.</span>
      <span>${esc(f)}</span>
      <span class="mono" style="font-size:10px;opacity:.75">(${pCount}p)</span>
    </button>`;
    }).join('');

    const prevFilm = fIdx > 0 ? filmOrder[fIdx - 1] : null;
    const nextFilm = fIdx < filmOrder.length - 1 ? filmOrder[fIdx + 1] : null;

    const queueBar = `
    <div class="q-bar">
      <div class="sec-hdr" style="margin-bottom:0">
        <div class="sec-ttl mono"><span class="dot" style="background:var(--pur)"></span>3. Cut Queue (${fIdx + 1} of ${filmOrder.length})</div>
        <span class="mono" style="font-size:10.5px;color:var(--mut)">Showing 1 film at a time</span>
      </div>
      <div class="q-pills">${qTabs}</div>
      ${filmOrder.length > 1 ? `
        <div class="q-nav">
          ${prevFilm ? `<button type="button" data-qfilm="${esc(prevFilm)}" class="btn-sec">← ${esc(prevFilm)}</button>` : `<span></span>`}
          ${nextFilm ? `<button type="button" data-qfilm="${esc(nextFilm)}" class="btn-next">Done w/ ${esc(curFilm)} → Next: ${esc(nextFilm)}</button>` : `<span class="mono" style="font-size:11px;color:var(--em2);font-weight:800">✓ Final Film in Queue</span>`}
        </div>` : ''}
    </div>`;

    if (!activeRolls.length) {
      resEl.innerHTML = queueBar + `<div class="card" style="text-align:center;color:var(--amb2);font-weight:700">Select at least one roll width above for <span style="color:var(--pur2)">${esc(curFilm)}</span>.</div>`;
      return;
    }

    const built = buildFilmSection(curFilm, fIdx, filmOrder.length, panes, activeRolls);
    resEl.innerHTML = queueBar + built.html;
    saveState();
  }

  function buildFilmSection(fName, fIdx, totalFilms, panes, activeRolls) {
    const singlePlans = activeRolls.map(rw => {
      const r = solveRoll(rw, panes);
      if (!r.ok) return { id: `single-${rw}`, multi: false, rws: [rw], label: `${rw}" Roll Only`, sub: r.reason, ok: false, reason: r.reason };
      return {
        id: `single-${rw}`, multi: false, rws: [rw], label: `${rw}" Roll Only`,
        sub: `${r.lw.setups.length} setup${r.lw.setups.length > 1 ? 's' : ''} • ${r.lw.pullCnt} pulls`,
        ok: true, lw: aggAllocs([r.lw]), fs: r.fs ? aggAllocs([r.fs]) : null
      };
    });

    const bestSingleSq = singlePlans.filter(p => p.ok).reduce((m, p) => Math.min(m, p.lw.filmSqIn), Infinity);
    const multiPlans = findMultiPlans(activeRolls, panes).filter(mp => !isFinite(bestSingleSq) || mp.lw.filmSqIn < bestSingleSq - 36);

    const plans = [...multiPlans, ...singlePlans].sort((a, b) => {
      if (a.ok !== b.ok) return a.ok ? -1 : 1;
      if (!a.ok && !b.ok) return b.rws[0] - a.rws[0];
      const wd = a.lw.wastePct - b.lw.wastePct;
      if (Math.abs(wd) > 0.25) return wd;
      if (a.rws.length !== b.rws.length) return a.rws.length - b.rws.length;
      if (a.lw.pullCnt !== b.lw.pullCnt) return a.lw.pullCnt - b.lw.pullCnt;
      return b.rws[0] - a.rws[0];
    });

    const best = plans[0];
    const cur = plans.find(p => p.id === S.selByFilm[fName]) || best;
    S.selByFilm[fName] = cur.id;
    let strat = S.stratByFilm[fName] || 'lw';
    if (cur.ok && strat === 'fs' && !cur.fs) strat = 'lw';
    S.stratByFilm[fName] = strat;

    const compHtml = `
    <div class="comp-grid">
      ${plans.map(p => {
      const isB = p.ok && p.id === best.id, isS = p.id === cur.id;
      if (!p.ok) return `<button type="button" data-fplan="${esc(fName)}" data-plan="${p.id}" class="c-card bad ${isS ? 'sel' : ''}"><div class="c-top"><strong class="mono" style="font-size:14px">${esc(p.label)}</strong><span class="bdg-bad mono">Too Narrow</span></div><div style="font-size:11px;color:var(--mut)">Cannot fit widest pane</div></button>`;
      return `
          <button type="button" data-fplan="${esc(fName)}" data-plan="${p.id}" class="c-card ${p.multi ? 'multi' : ''} ${isS ? 'sel' : ''}">
            <div class="c-top">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><strong class="mono" style="font-size:14px">${esc(p.label)}</strong>${p.multi ? `<span class="bdg-mul mono">Multi-Roll</span>` : ''}</div>
              ${isB ? `<span class="bdg-best mono">Best Choice</span>` : `<span class="mono" style="font-size:11px;color:var(--mut)">${p.lw.wastePct.toFixed(1)}% waste</span>`}
            </div>
            <div style="font-size:11px;color:var(--mut)">${esc(p.sub)}</div>
            <div class="c-stats mono">
              <div>PULL<strong class="tab">${p.lw.ft.toFixed(1)} ft</strong></div>
              <div>FILM<strong class="tab">${p.lw.filmSf.toFixed(1)} sf</strong></div>
              <div style="text-align:right">WASTE<strong class="tab" style="color:${p.lw.wastePct <= 10 ? 'var(--em2)' : 'var(--amb2)'}">${p.lw.wastePct.toFixed(1)}%</strong></div>
            </div>
          </button>`;
    }).join('')}
    </div>`;

    if (!cur.ok) {
      return {
        activeAgg: null,
        html: `<section class="film-sec">
        <div class="film-hdr"><span class="film-bdg mono">Film ${fIdx + 1}/${totalFilms}: ${esc(fName)}</span><span class="mono" style="font-size:11px;color:var(--mut)">${panes.length} pane(s)</span></div>
        ${compHtml}
        <div style="padding:10px;border-radius:11px;background:var(--ros-bg);color:var(--ros);font-size:12.5px;font-weight:700">${esc(cur.reason)}</div>
      </section>`
      };
    }

    const agg = (strat === 'fs' && cur.fs) ? cur.fs : cur.lw;
    const totSetups = agg.allocs.reduce((s, a) => s + a.setups.length, 0);

    const stratHtml = cur.fs ? `
    <div style="padding-top:10px;border-top:1px solid var(--bdr)">
      <div class="mono" style="font-size:10px;text-transform:uppercase;color:var(--mut);font-weight:700">Blade Setup Strategy (${esc(fName)}):</div>
      <div class="strat-grid">
        <button type="button" data-fstrat="${esc(fName)}" data-strat="lw" class="s-btn ${strat === 'lw' ? 'lw' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><strong style="font-size:12px">Lowest Waste</strong><span class="mono" style="font-size:10px;font-weight:800;padding:2px 5px;border-radius:5px;background:var(--em-bg);color:var(--em2)">${cur.lw.wastePct.toFixed(1)}%</span></div>
          <div class="mono" style="font-size:11px;color:var(--mut)">${cur.lw.pullCnt} pulls (${cur.lw.pullIn}")</div>
        </button>
        <button type="button" data-fstrat="${esc(fName)}" data-strat="fs" class="s-btn ${strat === 'fs' ? 'fs' : ''}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px"><strong style="font-size:12px">Fast Split (1-Blade)</strong><span class="mono" style="font-size:10px;font-weight:800;padding:2px 5px;border-radius:5px;background:var(--cy-bg);color:var(--cy2)">${cur.fs.wastePct.toFixed(1)}%</span></div>
          <div class="mono" style="font-size:11px;color:var(--mut)">${cur.fs.pullCnt} pulls (${cur.fs.pullIn}")</div>
        </button>
      </div>
    </div>` : '';

    const stagesHtml = agg.allocs.map((rp, ri) => {
      const ban = cur.multi ? `
      <div class="roll-ban">
        <div style="display:flex;align-items:center;gap:7px;font-size:13.5px;font-weight:800"><span class="bdg-mul mono">Roll ${ri + 1}/${agg.allocs.length}</span><span>Load ${rp.rw}" Roll • ${esc(fName)}</span></div>
        <div class="mono" style="font-size:11px;color:var(--mut)">Pull: <strong style="color:var(--txt)">${rp.ft.toFixed(1)} ft (${rp.pullIn}")</strong> • Waste: <strong style="color:${rp.wastePct <= 10 ? 'var(--em2)' : 'var(--amb2)'}">${rp.wastePct.toFixed(1)}%</strong></div>
      </div>` : '';

      const stgs = rp.setups.map((st, si) => {
        const card = renderStage(fName, `${fName}-${cur.id}`, rp, st, strat);
        if (si === 0) return card;
        const b1 = st.blades.b1 !== null ? `${st.blades.b1}"` : 'Parked';
        const b2 = st.blades.b2 !== null ? `${st.blades.b2}"` : 'Parked';
        return `<div class="shift-div"><div class="shift-ln"></div><div class="shift-bdg mono"><span>⚡ SHIFT BLADES (${rp.rw}") → Stage ${st.num}:</span><span style="color:var(--txt)">B1: ${b1} • B2: ${b2}</span></div></div>${card}`;
      }).join('');
      return ban + stgs;
    }).join('');

    return {
      activeAgg: agg,
      html: `<section class="film-sec">
      <div class="film-hdr">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="film-bdg mono">${totalFilms > 1 ? `Film ${fIdx + 1}/${totalFilms}: ` : ''}${esc(fName)}</span>
          <span class="mono" style="font-size:11px;color:var(--mut)">0" left stop • ${totSetups} setup${totSetups > 1 ? 's' : ''}</span>
        </div>
        <span class="mono" style="font-size:11px;color:var(--mut)">${panes.length} pane(s)</span>
      </div>
      ${compHtml}
      <div class="kpi-grid mono">
        <div class="kpi"><span style="font-size:9px;color:var(--dim)">PULL</span><strong class="tab" style="font-size:14px">${agg.ft.toFixed(1)} ft</strong><span style="font-size:10px;color:var(--mut)">(${agg.pullIn}")</span></div>
        <div class="kpi"><span style="font-size:9px;color:var(--dim)">FILM</span><strong class="tab" style="font-size:14px;color:var(--cy2)">${agg.filmSf.toFixed(1)}</strong><span style="font-size:10px;color:var(--mut)">sq ft</span></div>
        <div class="kpi"><span style="font-size:9px;color:var(--dim)">GLASS</span><strong class="tab" style="font-size:14px">${agg.netSf.toFixed(1)}</strong><span style="font-size:10px;color:var(--mut)">sq ft</span></div>
        <div class="kpi"><span style="font-size:9px;color:var(--dim)">WASTE</span><strong class="tab" style="font-size:14px;color:${agg.wastePct <= 10 ? 'var(--em2)' : 'var(--amb2)'}">${agg.wastePct.toFixed(1)}%</strong><span style="font-size:10px;color:var(--mut)">${agg.wasteSf.toFixed(1)} sf</span></div>
      </div>
      ${stratHtml}
      ${stagesHtml}
    </section>`
    };
  }

  function renderStage(fName, scopeKey, rp, st, strat) {
    const { b1, b2 } = st.blades;
    const actCnt = (b1 !== null ? 1 : 0) + (b2 !== null ? 1 : 0);
    const pullsHtml = st.pulls.map((pl, pi) => {
      const key = `${scopeKey}-${rp.rw}-${strat}-${st.num}-${pi}`;
      const chk = !!S.checked[key];
      const rows = st.lanes.map((lw, li) => {
        const sl = pl.slots[li];
        const sIn = li === 0 ? 0 : (li === 1 ? st.lanes[0] : st.lanes[0] + st.lanes[1]);
        if (!sl) return `<div class="l-item drop mono"><span>L${li + 1} (${sIn}"–${sIn + lw}")</span><span>Drop (${lw}"×${pl.len}")</span></div>`;
        const dH = Math.round((pl.len - sl.f.ph) * 100) / 100, dW = Math.round((lw - sl.f.sw) * 100) / 100;
        const ex = []; if (dH > 0) ex.push(`+${dH}" tail`); if (dW > 0) ex.push(`+${dW}" trim`);
        return `
        <div class="l-item">
          <div style="display:flex;align-items:center;gap:6px">
            <span class="mono" style="font-size:10px;font-weight:800;padding:2px 5px;border-radius:4px;background:var(--cy-bg);color:var(--cy2)">L${li + 1}</span>
            <strong>${esc(sl.p.room)}</strong>
            ${sl.f.rot ? `<span class="mono" style="font-size:10px;font-weight:700;padding:2px 5px;border-radius:4px;background:var(--amb-bg);color:var(--amb2)">↻ Rotated</span>` : ''}
          </div>
          <div class="mono" style="color:var(--mut)">
            <strong style="color:var(--txt)">${sl.f.sw}"</strong>×<strong style="color:var(--txt)">${sl.f.ph}"</strong>
            ${ex.length ? `<span style="color:var(--amb2);font-size:10px"> (${ex.join(', ')})</span>` : ''}
          </div>
        </div>`;
      }).join('');

      return `
      <div class="p-card ${chk ? 'chk' : ''}" data-chk="${esc(key)}" data-chk-film="${esc(fName)}" data-chk-rw="${rp.rw}" data-chk-in="${pl.len}" data-chk-pnum="${pi + 1}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px">
          <div style="display:flex;align-items:center;gap:9px">
            <div class="chk-box">${chk ? '✓' : ''}</div>
            <div class="p-ttl" style="font-size:13.5px;font-weight:800">Pull #${pi + 1}: Pull <span class="mono" style="color:var(--amb2);font-size:15px">${pl.len}"</span> &amp; Cut</div>
          </div>
          <span class="mono" style="font-size:11px;color:var(--dim)">${(pl.len / 12).toFixed(2)} ft</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px">${rows}</div>
      </div>`;
    }).join('');

    return `
    <div class="stg-card">
      <div class="stg-hdr">
        <div style="display:flex;align-items:center;gap:7px">
          <span class="mono" style="font-size:10.5px;font-weight:800;padding:3px 8px;border-radius:6px;background:${rp.setups.length > 1 && st.num === 1 ? 'var(--cy)' : 'var(--amb)'};color:#0b0f19">${rp.rw}" Roll${rp.setups.length > 1 ? ` • Stage ${st.num}/${rp.setups.length}` : ''}</span>
          <span class="mono" style="font-size:12px;font-weight:700">${actCnt} Blade${actCnt !== 1 ? 's' : ''} Active</span>
        </div>
        <span class="mono" style="font-size:11px;color:var(--mut)">${st.pulls.length} pull(s) • ${st.pullIn}"</span>
      </div>
      <div class="b-grid">
        <div class="b-box ${b1 !== null ? 'b1' : ''}">
          <div><div class="mono" style="font-size:10px;font-weight:800;color:var(--ros)">BLADE 1</div><div style="font-size:11px;color:var(--mut)">From 0" left</div></div>
          ${b1 !== null ? `<div class="b-val mono tab">${b1}"</div>` : `<div class="b-park mono">Parked</div>`}
        </div>
        <div class="b-box ${b2 !== null ? 'b2' : ''}">
          <div><div class="mono" style="font-size:10px;font-weight:800;color:var(--amb2)">BLADE 2</div><div style="font-size:11px;color:var(--mut)">From 0" left</div></div>
          ${b2 !== null ? `<div class="b-val mono tab">${b2}"</div>` : `<div class="b-park mono">Parked</div>`}
        </div>
      </div>
      <div class="svg-wrap">
        <div class="mono" style="display:flex;justify-content:space-between;font-size:10px;color:var(--dim);margin-bottom:5px">
          <span>0" Left Stop → ${rp.rw}" Roll</span>
          <span>B1: ${b1 !== null ? b1 + '"' : 'Parked'} • B2: ${b2 !== null ? b2 + '"' : 'Parked'}</span>
        </div>
        ${buildSvg(rp.rw, st)}
      </div>
      <div class="pulls">
        <div class="sec-ttl mono" style="margin-bottom:1px">Sequential Pull Checklist (Tap to Check)</div>
        ${pullsHtml}
      </div>
    </div>`;
  }

  function buildSvg(rw, st) {
    const px = 20, sc = 10, barW = MAX_W * sc, rollPx = rw * sc, svgW = barW + px * 2 + 22;
    const pSc = Math.min(2.4, Math.max(1.2, 190 / (st.pullIn || 1)));
    const barY = 24, barH = 24;
    let y = barY + barH + 12;
    const blks = st.pulls.map(pl => { const h = Math.max(34, pl.len * pSc); const b = { y, h, pl }; y += h + 5; return b; });
    const svgH = y + 12;

    let ticks = '';
    for (let i = 0; i <= 72; i += 6) {
      const x = px + i * sc, maj = i % 12 === 0;
      ticks += `<line x1="${x}" y1="${barY}" x2="${x}" y2="${barY + (maj ? 11 : 6)}" stroke="${maj ? '#94a3b8' : '#475569'}" stroke-width="${maj ? 1.5 : 1}"/>`;
      if (maj) ticks += `<text x="${x}" y="${barY - 5}" fill="#94a3b8" font-size="10.5" font-family="monospace" font-weight="700" text-anchor="middle">${i}"</text>`;
    }

    const styles = getComputedStyle(document.body);
    const svgOp = parseFloat(styles.getPropertyValue('--svg-op')) || 0.35;
    const pullClr = styles.getPropertyValue('--svg-pull').trim() || '#fbbf24';
    const cols = [
      {
        f: styles.getPropertyValue('--svg-l1-f').trim() || '#0e7490',
        s: styles.getPropertyValue('--svg-l1-s').trim() || '#22d3ee',
        t: styles.getPropertyValue('--svg-l1-t').trim() || '#ecfeff',
        sub: styles.getPropertyValue('--svg-l1-sub').trim() || '#67e8f9'
      },
      {
        f: styles.getPropertyValue('--svg-l2-f').trim() || '#1d4ed8',
        s: styles.getPropertyValue('--svg-l2-s').trim() || '#60a5fa',
        t: styles.getPropertyValue('--svg-l2-t').trim() || '#eff6ff',
        sub: styles.getPropertyValue('--svg-l2-sub').trim() || '#93c5fd'
      },
      {
        f: styles.getPropertyValue('--svg-l3-f').trim() || '#047857',
        s: styles.getPropertyValue('--svg-l3-s').trim() || '#34d399',
        t: styles.getPropertyValue('--svg-l3-t').trim() || '#ecfdf5',
        sub: styles.getPropertyValue('--svg-l3-sub').trim() || '#6ee7b7'
      }
    ];

    let pSvg = '';
    blks.forEach(b => {
      let lx = px;
      st.lanes.forEach((lw, li) => {
        const wPx = lw * sc, sl = b.pl.slots[li], c = cols[li % 3];
        if (sl) {
          const mc = Math.max(4, Math.floor(lw / 1.5));
          const nm = sl.p.room.length > mc ? sl.p.room.slice(0, mc) + '…' : sl.p.room;
          pSvg += `<rect x="${lx + 1}" y="${b.y}" width="${wPx - 2}" height="${b.h}" rx="4" fill="${c.f}" fill-opacity="${svgOp}" stroke="${c.s}" stroke-width="1.5"/>
          <text x="${lx + wPx / 2}" y="${b.y + b.h / 2 - 2}" fill="${c.t}" font-size="10.5" font-family="sans-serif" font-weight="700" text-anchor="middle">${esc(nm)}</text>
          <text x="${lx + wPx / 2}" y="${b.y + b.h / 2 + 11}" fill="${c.sub}" font-size="9.5" font-family="monospace" font-weight="700" text-anchor="middle">${sl.f.sw}"×${sl.f.ph}"</text>`;
        } else {
          pSvg += `<rect x="${lx + 1}" y="${b.y}" width="${wPx - 2}" height="${b.h}" rx="4" fill="#1e293b" fill-opacity=".45" stroke="#475569" stroke-dasharray="4 3"/>
          <text x="${lx + wPx / 2}" y="${b.y + b.h / 2 + 3}" fill="#64748b" font-size="9.5" font-family="monospace" text-anchor="middle">DROP (${lw}"×${b.pl.len}")</text>`;
        }
        lx += wPx;
      });
      if (st.blades.sideWaste > 0) {
        pSvg += `<rect x="${px + st.blades.act * sc + 1}" y="${b.y}" width="${st.blades.sideWaste * sc - 2}" height="${b.h}" rx="3" fill="#7f1d1d" fill-opacity=".3" stroke="#f43f5e" stroke-opacity=".5" stroke-dasharray="3 3"/>`;
      }
      pSvg += `<text x="${px + rollPx + 7}" y="${b.y + b.h / 2 + 4}" fill="${pullClr}" font-size="10.5" font-family="monospace" font-weight="800">↓${b.pl.len}"</text>`;
    });

    let bSvg = '';
    const { b1, b2 } = st.blades;
    if (b1 !== null) {
      const x1 = px + b1 * sc;
      bSvg += `<line x1="${x1}" y1="${barY - 2}" x2="${x1}" y2="${y}" stroke="#f43f5e" stroke-width="2" stroke-dasharray="5 3"/>
      <rect x="${x1 - 22}" y="${barY + barH - 7}" width="44" height="16" rx="4" fill="#f43f5e"/>
      <text x="${x1}" y="${barY + barH + 4}" fill="#fff" font-size="9.5" font-family="monospace" font-weight="800" text-anchor="middle">B1:${b1}"</text>`;
    }
    if (b2 !== null) {
      const x2 = px + b2 * sc;
      bSvg += `<line x1="${x2}" y1="${barY - 2}" x2="${x2}" y2="${y}" stroke="#f59e0b" stroke-width="2" stroke-dasharray="5 3"/>
      <rect x="${x2 - 22}" y="${barY + barH - 7}" width="44" height="16" rx="4" fill="#f59e0b"/>
      <text x="${x2}" y="${barY + barH + 4}" fill="#0b0f19" font-size="9.5" font-family="monospace" font-weight="800" text-anchor="middle">B2:${b2}"</text>`;
    }

    return `<svg viewBox="0 0 ${svgW} ${svgH}">
    <rect x="${px}" y="${barY}" width="${barW}" height="${barH}" rx="4" fill="#1e293b" stroke="#475569" stroke-width="1.5"/>
    ${rw < 72 ? `<text x="${px + rollPx + (barW - rollPx) / 2}" y="${barY + 16}" fill="#64748b" font-size="9.5" font-family="monospace" text-anchor="middle">Empty Bar (${72 - rw}")</text>` : ''}
    <rect x="${px}" y="${barY + 12}" width="${rollPx}" height="${barH - 12}" rx="2" fill="#334155"/>
    <text x="${px + 5}" y="${barY + 21}" fill="#e2e8f0" font-size="9" font-family="monospace" font-weight="700">${rw}" ROLL (0"–${rw}")</text>
    ${ticks}${pSvg}${bSvg}
  </svg>`;
  }

  /* Event Bindings */
  document.addEventListener('DOMContentLoaded', () => {
    loadState();
    applyThemePreset(S.themePreset || 'dark', false);
    renderShop();

    document.querySelectorAll('[data-view]').forEach(btn => {
      btn.onclick = () => setView(btn.dataset.view);
    });

    /* Inventory Controls */
    $('btn-inv-add-tog').onclick = () => {
      $('inv-add-box').classList.toggle('hidden');
      if (!$('inv-add-box').classList.contains('hidden')) {
        if ($('inv-date-in') && !$('inv-date-in').value) $('inv-date-in').value = new Date().toISOString().slice(0, 10);
        $('inv-film-in').focus();
      }
    };
    $('btn-inv-add-x').onclick = () => $('inv-add-box').classList.add('hidden');
    $('btn-inv-save').onclick = () => {
      const film = $('inv-film-in').value.trim();
      const boxLot = $('inv-id-in').value.trim();
      const width = parseFloat($('inv-width-in').value);
      const startFt = parseFloat($('inv-start-in').value);
      const remRaw = $('inv-rem-in').value.trim();
      const loc = $('inv-loc-in').value;
      const series = $('inv-series-in').value.trim();

      if (!film) return toast('Enter a shade / film type');
      if (!boxLot) return toast('Enter a unique roll / box ID');
      if (S.inventory.some(r => r.boxLot.toLowerCase() === boxLot.toLowerCase())) {
        return toast(`Roll ID "${boxLot}" already exists`);
      }
      if (isNaN(width) || width < 10 || width > 72) return toast('Enter roll width 10"–72"');
      if (isNaN(startFt) || startFt <= 0) return toast('Enter original length in feet');

      const receivedDate = $('inv-date-in') ? $('inv-date-in').value : '';
      const roll = createInventoryRoll({
        film,
        series,
        width,
        boxLot,
        startFt,
        remainingFt: remRaw === '' ? startFt : parseFloat(remRaw),
        location: loc,
        receivedDate
      });
      S.inventory.unshift(roll);
      $('inv-film-in').value = '';
      $('inv-id-in').value = '';
      $('inv-rem-in').value = '';
      $('inv-series-in').value = '';
      $('inv-add-box').classList.add('hidden');
      saveState();
      renderInventoryPage();
      renderRolls();
      toast(`Added ${roll.film} ${roll.width}" (#${roll.boxLot})`);
    };

    $('inv-search').oninput = () => renderInventoryPage();
    $('inv-film-filter').onchange = () => renderInventoryPage();
    $('inv-width-filter').onchange = () => renderInventoryPage();
    $('btn-inv-low-tog').onclick = () => { invLowOnly = !invLowOnly; renderInventoryPage(); };
    $('inv-groups').onclick = e => {
      const card = e.target.closest('[data-open-roll]');
      if (card) openRollModal(card.dataset.openRoll);
    };

    $('btn-im-close').onclick = () => closeRollModal();
    $('btn-im-done').onclick = () => closeRollModal();
    $('inv-modal').onclick = e => { if (e.target === $('inv-modal')) closeRollModal(); };
    $('btn-im-del').onclick = () => {
      if (!viewingRollId) return;
      const idx = S.inventory.findIndex(r => r.id === viewingRollId);
      if (idx === -1) return;
      const removed = S.inventory.splice(idx, 1)[0];
      Object.keys(S.assignedRollByFilm).forEach(k => {
        if (Array.isArray(S.assignedRollsByFilm[k])) S.assignedRollsByFilm[k] = S.assignedRollsByFilm[k].filter(id => id !== removed.id);
      });
      saveState();
      closeRollModal();
      renderInventoryPage();
      renderRolls();
      toast(`Deleted roll #${removed.boxLot}`);
    };

    /* Jobs Controls */
    $('btn-save-tog').onclick = () => {
      if (!$('save-box').classList.contains('hidden')) {
        $('save-box').classList.add('hidden');
        return;
      }
      $('paste-box').classList.add('hidden');
      openSaveDrawer();
    };
    $('btn-save-x').onclick = () => $('save-box').classList.add('hidden');
    $('btn-save-confirm').onclick = () => commitSaveJob(false);
    $('btn-save-new').onclick = () => commitSaveJob(true);

    $('btn-new-job').onclick = () => {
      S.wins = [];
      S.activeFilm = '';
      S.activeJobId = null;
      S.selByFilm = {};
      S.stratByFilm = {};
      S.checked = {};
      S.deductedPulls = {};
      renderWins();
      renderAll();
      setView('optimizer');
      toast('Started new blank job');
    };

    if ($('btn-jobs-cal')) $('btn-jobs-cal').onclick = () => { jobsViewMode = 'calendar'; renderJobsPage(); };
    if ($('btn-jobs-list')) $('btn-jobs-list').onclick = () => { jobsViewMode = 'list'; renderJobsPage(); };
    if ($('btn-cal-today')) $('btn-cal-today').onclick = () => {
      const now = new Date();
      calYear = now.getFullYear();
      calMonth = now.getMonth();
      selectedCalDayKey = toDayKey(now.getTime());
      weekAnchorTs = now.getTime();
      renderJobsPage();
    };
    $('jobs-search').oninput = () => renderJobsPage();
    $('jobs-status-filter').onchange = () => renderJobsPage();
    $('jobs-cal-wrap').onclick = e => {
      const card = e.target.closest('[data-open-job]');
      if (card) openJobModal(card.dataset.openJob);
    };
    $('jobs-list').onclick = e => {
      const card = e.target.closest('[data-open-job]');
      if (card) openJobModal(card.dataset.openJob);
    };

    $('btn-jm-close').onclick = () => closeJobModal();
    $('job-modal').onclick = e => { if (e.target === $('job-modal')) closeJobModal(); };
    $('btn-jm-load').onclick = () => { if (viewingJobId) loadJobIntoOptimizer(viewingJobId); };
    $('btn-jm-dup').onclick = () => {
      const src = S.jobs.find(j => j.id === viewingJobId);
      if (!src) return;
      const copy = JSON.parse(JSON.stringify(src));
      copy.id = 'job_' + Date.now();
      copy.name = `${src.name} (Copy)`;
      copy.createdAt = Date.now();
      copy.updatedAt = Date.now();
      S.jobs.unshift(copy);
      saveState();
      renderJobsPage();
      closeJobModal();
      toast(`Duplicated "${src.name}"`);
    };
    $('btn-jm-del').onclick = () => {
      if (!viewingJobId) return;
      const idx = S.jobs.findIndex(j => j.id === viewingJobId);
      if (idx === -1) return;
      const removed = S.jobs.splice(idx, 1)[0];
      if (S.activeJobId === removed.id) S.activeJobId = null;
      saveState();
      closeJobModal();
      renderJobsPage();
      toast(`Deleted "${removed.name}"`);
    };

    /* Theme & Shop Controls */
    $('btn-theme').onclick = () => {
      const isLight = document.body.classList.contains('light') || S.themePreset === 'high-contrast';
      const nx = isLight ? 'dark' : 'light';
      applyThemePreset(nx);
      renderAll();
      toast(nx === 'light' ? 'Light mode' : 'Dark mode');
    };

    $('btn-palette').onclick = () => {
      $('shop-bar').classList.add('hidden');
      $('theme-bar').classList.toggle('hidden');
    };

    $('btn-palette-x').onclick = () => {
      $('theme-bar').classList.add('hidden');
    };

    document.querySelectorAll('[data-preset]').forEach(btn => {
      btn.onclick = () => {
        applyThemePreset(btn.dataset.preset);
        renderAll();
        toast(`Theme: ${btn.querySelector('div').textContent}`);
      };
    });

    $('btn-shop-save').onclick = () => saveShop($('shop-in').value);
    $('btn-shop-clr').onclick = () => saveShop('');
    $('shop-in').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); saveShop($('shop-in').value); } };

    if ($('btn-demo')) $('btn-demo').onclick = () => {
      S.wins = [
        { id: uid++, film: 'Blackout', room: 'Front Windows', qty: 2, w: 12, h: 20 },
        { id: uid++, film: 'Blackout', room: 'Side Glass', qty: 4, w: 10, h: 18 },
        { id: uid++, film: 'Ceramic 35', room: 'Living Room', qty: 4, w: 18, h: 36 },
        { id: uid++, film: 'Ceramic 35', room: 'Slider', qty: 2, w: 18, h: 70 },
        { id: uid++, film: 'White Frost', room: 'Bathroom', qty: 2, w: 30, h: 56 }
      ];
      S.rollsByFilm = {
        'Blackout': [{ w: 72, on: false, cust: false }, { w: 60, on: true, cust: false }, { w: 48, on: false, cust: false }, { w: 36, on: false, cust: false }],
        'Ceramic 35': [{ w: 72, on: true, cust: false }, { w: 60, on: false, cust: false }, { w: 48, on: false, cust: false }, { w: 36, on: true, cust: false }],
        'White Frost': [{ w: 72, on: true, cust: false }, { w: 60, on: true, cust: false }, { w: 48, on: false, cust: false }, { w: 36, on: true, cust: false }]
      };
      S.activeFilm = 'Blackout';
      S.activeJobId = null;
      S.bleed = 0; S.trim = 4; S.tail = 4; S.selByFilm = {}; S.stratByFilm = {}; S.checked = {}; S.deductedPulls = {};
      syncTrim(); syncTail(); setBleed(0, false); renderWins(); renderAll();
      setView('optimizer');
      toast('Demo queue loaded');
    };

    $('b-0').onclick = () => setBleed(0);
    $('b-1').onclick = () => setBleed(1);
    document.querySelectorAll('[data-trim]').forEach(b => b.onclick = () => {
      S.trim = +b.dataset.trim; S.selByFilm = {}; S.checked = {}; S.deductedPulls = {}; syncTrim(); renderAll();
      toast(`Max side-trim: ${S.trim}"`);
    });
    document.querySelectorAll('[data-tail]').forEach(b => b.onclick = () => {
      S.tail = +b.dataset.tail; S.selByFilm = {}; S.checked = {}; S.deductedPulls = {}; syncTail(); renderAll();
      toast(`Max tail allowance: ${S.tail}"`);
    });

    $('roll-grid').onclick = e => {
      const curFilm = getCurrentFilm();
      const list = curFilm ? getRollsForFilm(curFilm) : S.defaultRolls;
      const rm = e.target.closest('[data-rm]');
      if (rm) {
        e.stopPropagation();
        const idx = list.findIndex(r => r.w === +rm.dataset.rm);
        if (idx !== -1) list.splice(idx, 1);
        if (curFilm) delete S.selByFilm[curFilm];
        renderRolls(); renderAll(); return;
      }
      const tg = e.target.closest('[data-tog]');
      if (tg) {
        const r = list.find(x => x.w === +tg.dataset.tog);
        if (r) {
          r.on = !r.on;
          if (curFilm) {
            delete S.selByFilm[curFilm];
            if (!r.on && Array.isArray(S.assignedRollsByFilm[curFilm])) {
              const invIdsOfWidth = new Set(
                S.inventory
                  .filter(inv => inv.film.toLowerCase() === curFilm.toLowerCase() && Number(inv.width) === Number(r.w))
                  .map(inv => inv.id)
              );
              S.assignedRollsByFilm[curFilm] = S.assignedRollsByFilm[curFilm].filter(id => !invIdsOfWidth.has(id));
              if (!S.assignedRollsByFilm[curFilm].length) delete S.assignedRollsByFilm[curFilm];
            }
          }
          renderRolls(); renderAll();
        }
      }
    };

    $('btn-add-roll').onclick = () => {
      const v = parseFloat($('cust-roll').value);
      if (isNaN(v) || v < 10 || v > 72) return toast('Enter width 10"–72"');
      const curFilm = getCurrentFilm();
      const list = curFilm ? getRollsForFilm(curFilm) : S.defaultRolls;
      const ex = list.find(r => r.w === v);
      if (ex) ex.on = true; else list.push({ w: v, on: true, cust: true });
      $('cust-roll').value = '';
      if (curFilm) delete S.selByFilm[curFilm];
      renderRolls(); renderAll();
      toast(`Added ${v}" roll${curFilm ? ` for ${curFilm}` : ''}`);
    };

    $('sample-notes').onclick = e => {
      const btn = e.target.closest('[data-sample]');
      if (!btn) return;
      $('paste-txt').value = btn.dataset.sample === 'queue'
        ? `Blackout\n(2) 12x20\n(4) 10x18\nCeramic 35\n(4) 18x36\n(2) 18x70\nWhite Frost\n(2) 30x56`
        : `Black film-front\nTransom - (1) 36x27\ndoor (1) 28x70\nTop Sides (2) 30x27\n\nDR 20\nSlider (2) 24x34\n\nFrost\nBath Window (2) 18x24`;
    };

    $('btn-paste-tog').onclick = () => {
      $('save-box').classList.add('hidden');
      $('paste-box').classList.toggle('hidden');
      if (!$('paste-box').classList.contains('hidden')) $('paste-txt').focus();
    };
    $('btn-paste-x').onclick = () => $('paste-box').classList.add('hidden');
    $('btn-paste-app').onclick = () => parsePaste(false);
    $('btn-paste-rep').onclick = () => parsePaste(true);

    $('btn-clr-win').onclick = () => {
      S.wins = []; S.activeFilm = ''; S.activeJobId = null; S.selByFilm = {}; S.stratByFilm = {}; S.checked = {}; S.deductedPulls = {};
      $('save-box').classList.add('hidden');
      renderWins(); renderAll();
    };
    $('btn-add-win').onclick = () => {
      const last = S.wins[S.wins.length - 1];
      S.wins.push({ id: uid++, film: last ? last.film : 'Ceramic 35', room: last ? last.room : 'Room', qty: 1, w: 24, h: 36 });
      renderWins(); renderAll();
    };
    $('btn-add-grp').onclick = () => {
      const used = new Set(S.wins.map(w => (w.film || '').trim()));
      const picks = ['Blackout', 'Ceramic 35', 'White Frost', 'Dual Reflective (DR)', 'Evening View (EV)', 'Security'];
      const nextFilm = picks.find(p => !used.has(p)) || `Film Group ${used.size + 1}`;
      S.wins.push({ id: uid++, film: nextFilm, room: 'New Area', qty: 1, w: 24, h: 36 });
      S.activeFilm = nextFilm;
      renderWins(); renderAll();
      toast(`Added ${nextFilm} group`);
    };

    $('w-list').onchange = e => {
      const row = e.target.closest('.w-row'); if (!row) return;
      const w = S.wins.find(x => x.id === +row.dataset.id); if (!w) return;
      const f = e.target.dataset.f;
      if (f === 'film') { w.film = e.target.value; S.activeFilm = w.film.trim() || 'Standard Film'; }
      else if (f === 'room') w.room = e.target.value;
      else if (f === 'qty') w.qty = Math.max(1, parseInt(e.target.value, 10) || 1);
      else if (f === 'w') w.w = Math.max(1, parseFloat(e.target.value) || 1);
      else if (f === 'h') w.h = Math.max(1, parseFloat(e.target.value) || 1);
      S.selByFilm = {}; updateSum(); renderAll();
    };

    $('w-list').onclick = e => {
      const dl = e.target.closest('[data-del]'); if (!dl) return;
      S.wins = S.wins.filter(x => x.id !== +dl.dataset.del);
      S.selByFilm = {}; renderWins(); renderAll();
    };

    $('results').onclick = e => {
      const qf = e.target.closest('[data-qfilm]');
      if (qf) { S.activeFilm = qf.dataset.qfilm; renderAll(); $('results').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      const pl = e.target.closest('[data-plan]');
      if (pl) { const fn = pl.dataset.fplan; if (fn) S.selByFilm[fn] = pl.dataset.plan; renderAll(); return; }
      const st = e.target.closest('[data-strat]');
      if (st) { const fn = st.dataset.fstrat; if (fn) S.stratByFilm[fn] = st.dataset.strat; renderAll(); return; }
      const ck = e.target.closest('[data-chk]');
      if (ck) {
        const pullKey = ck.dataset.chk;
        const filmName = ck.dataset.chkFilm || getCurrentFilm();
        const pullRw = parseFloat(ck.dataset.chkRw) || 0;
        const pullIn = parseFloat(ck.dataset.chkIn) || 0;
        const pullNum = ck.dataset.chkPnum || '';
        const nextChecked = !S.checked[pullKey];
        S.checked[pullKey] = nextChecked;

        const assignedList = getAssignedRollsForFilm(filmName);
        const targetRoll = assignedList.find(r => Number(r.width) === Number(pullRw)) || null;

        if (pullIn > 0) {
          const pullFt = round2(pullIn / 12);
          if (nextChecked && targetRoll && !S.deductedPulls[pullKey]) {
            const updated = adjustRollFootage(targetRoll.id, -pullFt, '', `Pull #${pullNum} (${pullIn}" on ${pullRw || targetRoll.width}")`, pullKey);
            if (updated) {
              S.deductedPulls[pullKey] = { rollId: targetRoll.id, ft: pullFt };
              const lowTag = isRollLow(updated) ? ' • ⚠️ LOW ≤20%' : '';
              toast(`Deducted ${pullFt} ft → #${updated.boxLot}: ${updated.remainingFt} ft left${lowTag}`);
            }
          } else if (!nextChecked && S.deductedPulls[pullKey]) {
            const prev = S.deductedPulls[pullKey];
            const restored = adjustRollFootage(prev.rollId, prev.ft, '', '', pullKey);
            delete S.deductedPulls[pullKey];
            if (restored) toast(`Restored ${prev.ft} ft → #${restored.boxLot}: ${restored.remainingFt} ft left`);
          }
        }
        renderAll();
      }
    };

    syncTrim(); syncTail(); setBleed(S.bleed, false); renderWins(); renderAll(); renderJobsPage(); renderInventoryPage();
  });
})();