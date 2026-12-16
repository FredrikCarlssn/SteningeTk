// Bokningskalendern: välj flera banor och timmar, över flera dagar, i samma bokning.
(() => {
  'use strict';
  const cfgEl = document.getElementById('booking-config');
  const grid = document.getElementById('grid');
  const daysEl = document.getElementById('days');
  const cartBody = document.getElementById('cart-body');
  const dayTitle = document.getElementById('day-title');
  if (!cfgEl || !grid || !daysEl || !cartBody) return;
  const cfg = JSON.parse(cfgEl.textContent);
  if (!cfg.first || !cfg.last) return;

  const WD = ['mån', 'tis', 'ons', 'tors', 'fre', 'lör', 'sön'];
  const WD_LONG = ['måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag', 'söndag'];
  const MN = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const MN_LONG = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];
  const STORE = 'sgtk_cart_v1';
  const CHECK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const CROSS = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>';

  const pad = (n) => String(n).padStart(2, '0');
  const addDays = (d, n) => {
    const x = new Date(d + 'T00:00:00Z');
    x.setUTCDate(x.getUTCDate() + n);
    return x.toISOString().slice(0, 10);
  };
  const wdi = (d) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7;
  const parts = (d) => d.split('-').map(Number);
  const longDate = (d) => `${WD_LONG[wdi(d)]} ${parts(d)[2]} ${MN_LONG[parts(d)[1] - 1]}`;
  const shortDate = (d) => `${WD[wdi(d)]} ${parts(d)[2]} ${MN[parts(d)[1] - 1]}`;
  const hourLabel = (h) => `${pad(h)}–${pad(h + 1)}`;
  const kr = (n) => `${n.toLocaleString('sv-SE')} kr`;
  const key = (s) => `${s.date}|${s.court}|${s.hour}`;
  const cmp = (a, b) => a.date.localeCompare(b.date) || a.hour - b.hour || a.court - b.court;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  const dates = [];
  for (let d = cfg.first; d <= cfg.last; d = addDays(d, 1)) dates.push(d);

  const state = {
    date: dates[0],
    cart: new Map(),
    youth: false,
    useFree: true,
    avail: {},
    busy: false,
    error: '',
    notice: '',
  };
  const inflight = new Map();

  // Återställ valda tider (t.ex. efter inloggning eller avbruten betalning).
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) || 'null');
    if (saved && Array.isArray(saved.slots)) {
      for (const s of saved.slots) {
        if (s && dates.includes(s.date) && Number.isInteger(s.court) && Number.isInteger(s.hour)) state.cart.set(key(s), { court: s.court, date: s.date, hour: s.hour });
      }
      state.youth = !!saved.youth;
      state.useFree = saved.useFree !== false;
      if (dates.includes(saved.date)) state.date = saved.date;
    }
  } catch (_) {
    /* ignorera */
  }
  const urlDate = new URLSearchParams(location.search).get('datum');
  if (urlDate && dates.includes(urlDate)) state.date = urlDate;

  function save() {
    try {
      sessionStorage.setItem(STORE, JSON.stringify({ slots: [...state.cart.values()], youth: state.youth, useFree: state.useFree, date: state.date }));
    } catch (_) {
      /* privat läge */
    }
  }

  // ---- Lediga tider ----
  function windowStart(d) {
    const i = dates.indexOf(d);
    return dates[i - (i % 7)];
  }
  function fetchWindow(start) {
    if (inflight.has(start)) return inflight.get(start);
    const p = fetch(`/api/availability?from=${start}&days=7`, { headers: { accept: 'application/json' }, credentials: 'same-origin' })
      .then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then((j) => {
        for (const day of j.days) state.avail[day.date] = day;
        reconcile();
      })
      .finally(() => inflight.delete(start));
    inflight.set(start, p);
    return p;
  }
  async function ensureAvail(d, force) {
    if (!force && state.avail[d]) return;
    try {
      await fetchWindow(windowStart(d));
    } catch (_) {
      state.error = 'Kunde inte hämta lediga tider. Kontrollera anslutningen.';
    }
  }
  /** Tar bort valda tider som inte längre är lediga. */
  function reconcile() {
    let lost = 0;
    for (const [k, s] of state.cart) {
      const day = state.avail[s.date];
      if (!day) continue;
      const st = day.cells[`${s.court}-${s.hour}`];
      if (st !== 'free') {
        state.cart.delete(k);
        if (st !== 'mine') lost++;
      }
    }
    if (lost) state.notice = lost === 1 ? 'En vald tid hann bokas av någon annan och togs bort.' : `${lost} valda tider hann bokas av andra och togs bort.`;
    save();
  }

  // ---- Rendering ----
  function focusedData(attr) {
    const a = document.activeElement;
    return a && a.dataset ? a.dataset[attr] : undefined;
  }

  function renderDays() {
    const focusDate = focusedData('date');
    daysEl.replaceChildren(
      ...dates.map((d) => {
        const b = el('button', 'day-btn');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(d === state.date));
        const count = [...state.cart.values()].filter((s) => s.date === d).length;
        b.append(el('span', 'wd', d === cfg.today ? 'idag' : WD[wdi(d)]), el('span', 'dn', String(parts(d)[2])), el('span', 'mn', MN[parts(d)[1] - 1]));
        const dots = el('span', 'dots');
        for (let i = 0; i < Math.min(count, 4); i++) dots.append(el('i'));
        b.append(dots);
        b.setAttribute('aria-label', `${longDate(d)}${count ? `, ${count} ${count === 1 ? 'vald tid' : 'valda tider'}` : ''}`);
        b.dataset.date = d;
        b.addEventListener('click', () => selectDate(d));
        return b;
      }),
    );
    if (focusDate) {
      const f = daysEl.querySelector(`[data-date="${focusDate}"]`);
      if (f) f.focus({ preventScroll: true });
    }
    const sel = daysEl.querySelector('[aria-selected="true"]');
    if (sel) {
      const left = sel.offsetLeft - daysEl.offsetLeft;
      if (left < daysEl.scrollLeft || left + sel.offsetWidth > daysEl.scrollLeft + daysEl.clientWidth) daysEl.scrollLeft = left - 8;
    }
  }

  function cellLabel(st, label) {
    switch (st) {
      case 'booked':
        return 'Bokad';
      case 'mine':
        return 'Din bokning';
      case 'blocked':
        return label || 'Klubben';
      case 'past':
        return '–';
      default:
        return 'Stängt';
    }
  }

  function renderGrid() {
    if (dayTitle) dayTitle.textContent = longDate(state.date) + (state.date === cfg.today ? ' · idag' : '');
    const day = state.avail[state.date];
    if (!day) {
      grid.replaceChildren(el('p', 'muted', state.error || 'Laddar lediga tider …'));
      return;
    }
    const focusKey = focusedData('key');
    const price = state.youth ? cfg.youthPrice : cfg.hourPrice;
    const nodes = [el('div', 'gh', '')];
    cfg.courts.forEach((name) => nodes.push(el('div', 'gh', name)));
    for (let h = cfg.openHour; h < cfg.closeHour; h++) {
      nodes.push(el('div', 'gt', `${pad(h)}:00`));
      cfg.courts.forEach((name, i) => {
        const slot = { court: i + 1, date: state.date, hour: h };
        const st = day.cells[`${slot.court}-${h}`] || 'closed';
        const selected = state.cart.has(key(slot));
        const b = el('button', `slot ${selected ? 'selected' : st}`);
        b.type = 'button';
        b.dataset.key = key(slot);
        if (st === 'free') {
          b.setAttribute('aria-pressed', String(selected));
          b.setAttribute('aria-label', `${name} ${pad(h)}:00 till ${pad(h + 1)}:00, ${selected ? 'vald' : 'ledig'}`);
          if (selected) b.innerHTML = `${CHECK}<span>Vald</span>`;
          else {
            b.append(el('span', null, 'Ledig'), el('span', 'price-tag', `${price} kr`));
          }
          b.addEventListener('click', () => toggle(slot));
        } else {
          b.disabled = true;
          b.textContent = cellLabel(st, day.labels && day.labels[`${slot.court}-${h}`]);
          b.setAttribute('aria-label', `${name} ${pad(h)}:00, ${b.textContent}`);
        }
        nodes.push(b);
      });
    }
    grid.replaceChildren(...nodes);
    if (focusKey) {
      const f = grid.querySelector(`[data-key="${focusKey}"]`);
      if (f && !f.disabled) f.focus({ preventScroll: true });
    }
  }

  function computeTotals(slots) {
    const slotPrice = (state.youth ? cfg.youthPrice : cfg.hourPrice) * 100;
    const left = cfg.member ? cfg.member.left : 0;
    const freeUsed = state.useFree ? Math.min(left, slots.length) : 0;
    const priced = slots.map((s, i) => ({ ...s, free: i < freeUsed, price: i < freeUsed ? 0 : slotPrice }));
    const subtotal = slotPrice * slots.length;
    const total = priced.reduce((a, s) => a + s.price, 0);
    return { priced, slotPrice, subtotal, freeUsed, freeValue: subtotal - total, total };
  }

  const cartEl = document.getElementById('cart') || cartBody;
  const mini = el('div', 'cart-mini');
  mini.hidden = true;
  const miniSum = el('span', 'cart-mini-sum');
  const miniBtn = el('button', 'btn btn-ball btn-small', 'Till bokningen');
  miniBtn.type = 'button';
  miniBtn.addEventListener('click', () => cartEl.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  mini.append(miniSum, miniBtn);
  document.body.append(mini);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => mini.classList.toggle('away', entries.some((e) => e.isIntersecting))).observe(cartEl);
  }

  function renderMini(slots, total) {
    mini.hidden = !slots.length;
    if (slots.length) miniSum.textContent = `${slots.length} ${slots.length === 1 ? 'timme' : 'timmar'} · ${kr(total / 100)}`;
  }

  function renderCart() {
    const slots = [...state.cart.values()].sort(cmp);
    const frag = [];
    if (state.notice) frag.push(el('p', 'cart-error', state.notice));
    if (!slots.length) {
      frag.push(el('p', 'muted', 'Inga tider valda ännu. Klicka på en ledig tid i schemat – du kan välja flera banor, timmar och dagar.'));
      cartBody.replaceChildren(...frag);
      renderMini(slots, 0);
      return;
    }
    const t = computeTotals(slots);
    renderMini(slots, t.total);
    const ul = el('ul', 'cart-lines');
    for (const s of t.priced) {
      const li = el('li');
      const when = el('span', 'when', `${shortDate(s.date)} · ${hourLabel(s.hour)}`);
      when.append(el('span', 'what', cfg.courts[s.court - 1] || `Bana ${s.court}`));
      const amount = el('span', `amount${s.free ? ' free' : ''}`, s.free ? 'Fri timme' : kr(s.price / 100));
      const rm = el('button');
      rm.type = 'button';
      rm.innerHTML = CROSS;
      rm.setAttribute('aria-label', `Ta bort ${shortDate(s.date)} ${hourLabel(s.hour)}`);
      rm.addEventListener('click', () => toggle(s));
      li.append(when, amount, rm);
      ul.append(li);
    }
    frag.push(ul);

    const opts = el('div', 'cart-options');
    const youth = checkbox(`Minst en spelare är under ${cfg.youthAge} år`, `−${cfg.youthPct} %`, state.youth, (v) => {
      state.youth = v;
      save();
      renderAll();
    });
    opts.append(youth);
    if (cfg.member && cfg.member.left > 0) {
      opts.append(
        checkbox(`Använd mina fria timmar`, `${cfg.member.left} kvar`, state.useFree, (v) => {
          state.useFree = v;
          save();
          renderAll();
        }),
      );
    }
    frag.push(opts);

    const sum = el('div', 'cart-sum');
    sum.append(row(`${slots.length} ${slots.length === 1 ? 'timme' : 'timmar'} × ${kr(t.slotPrice / 100)}`, kr(t.subtotal / 100)));
    if (t.freeUsed) sum.append(row(`Fria timmar (${t.freeUsed})`, `−${kr(t.freeValue / 100)}`));
    const total = row('Att betala', '');
    total.className = 'total';
    total.lastChild.replaceWith(el('strong', null, kr(t.total / 100)));
    sum.append(total);
    frag.push(sum);

    const btn = el('button', 'btn btn-ball btn-lg btn-block');
    btn.type = 'button';
    btn.id = 'checkout';
    const needsPayment = t.total > 0;
    if (!cfg.loggedIn) btn.textContent = 'Logga in för att boka';
    else if (state.busy) btn.textContent = 'Reserverar tiderna …';
    else btn.textContent = needsPayment ? `Gå till betalning · ${kr(t.total / 100)}` : 'Boka med fria timmar';
    btn.disabled = state.busy || (cfg.loggedIn && needsPayment && !cfg.payments);
    btn.addEventListener('click', checkout);
    frag.push(btn);

    if (cfg.loggedIn && needsPayment && !cfg.payments) frag.push(el('p', 'cart-error', 'Betalning är inte aktiverad ännu. Kontakta klubben.'));
    if (state.error) frag.push(el('p', 'cart-error', state.error));

    const foot = el('div', 'cart-foot');
    foot.append(el('span', 'muted small', needsPayment ? (cfg.swish ? 'Betala med Swish eller kort' : 'Betala med kort') : 'Ingen betalning behövs'));
    const clear = el('button', 'btn btn-small btn-ghost', 'Rensa');
    clear.type = 'button';
    clear.addEventListener('click', () => {
      state.cart.clear();
      state.error = '';
      state.notice = '';
      save();
      renderAll();
    });
    foot.append(clear);
    frag.push(foot);
    cartBody.replaceChildren(...frag);
  }

  function row(label, value) {
    const d = el('div');
    d.append(el('span', null, label), el('span', null, value));
    return d;
  }
  function checkbox(label, extra, checked, onChange) {
    const l = el('label', 'check');
    const i = el('input');
    i.type = 'checkbox';
    i.checked = checked;
    i.addEventListener('change', () => onChange(i.checked));
    const span = el('span', null, label + ' ');
    span.append(el('em', 'muted', `(${extra})`));
    l.append(i, span);
    return l;
  }

  function renderAll() {
    renderDays();
    renderGrid();
    renderCart();
  }

  // ---- Interaktion ----
  async function selectDate(d) {
    state.date = d;
    state.notice = '';
    save();
    renderAll();
    await ensureAvail(d);
    renderAll();
    // Hämta nästa vecka i förväg.
    const i = dates.indexOf(d);
    const nextStart = dates[i - (i % 7) + 7];
    if (nextStart && !state.avail[nextStart]) fetchWindow(nextStart).catch(() => {});
  }

  function toggle(slot) {
    const k = key(slot);
    state.error = '';
    state.notice = '';
    if (state.cart.has(k)) state.cart.delete(k);
    else if (state.cart.size >= cfg.maxSlots) state.error = `Du kan boka högst ${cfg.maxSlots} timmar åt gången.`;
    else state.cart.set(k, { court: slot.court, date: slot.date, hour: slot.hour });
    save();
    renderAll();
  }

  async function refreshLoaded() {
    const starts = new Set([...state.cart.values()].map((s) => windowStart(s.date)).concat(windowStart(state.date)));
    await Promise.all([...starts].map((s) => fetchWindow(s).catch(() => {})));
  }

  async function checkout() {
    if (state.busy) return;
    save();
    if (!cfg.loggedIn) {
      location.href = '/logga-in?next=' + encodeURIComponent('/boka');
      return;
    }
    state.busy = true;
    state.error = '';
    renderCart();
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ slots: [...state.cart.values()], youth: state.youth, useFreeHours: state.useFree }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.redirect) {
        location.href = data.redirect;
        return;
      }
      if (res.status === 401 && data.login) {
        location.href = data.login;
        return;
      }
      if (res.status === 409 && Array.isArray(data.conflicts)) {
        for (const c of data.conflicts) state.cart.delete(key(c));
        save();
        await refreshLoaded();
      }
      state.error = data.error || 'Något gick fel. Försök igen.';
    } catch (_) {
      state.error = 'Nätverksfel. Kontrollera anslutningen och försök igen.';
    }
    state.busy = false;
    renderAll();
  }

  const prev = document.getElementById('days-prev');
  const next = document.getElementById('days-next');
  if (prev) prev.addEventListener('click', () => daysEl.scrollBy({ left: -daysEl.clientWidth * 0.8, behavior: 'smooth' }));
  if (next) next.addEventListener('click', () => daysEl.scrollBy({ left: daysEl.clientWidth * 0.8, behavior: 'smooth' }));

  // Uppdatera schemat regelbundet så att andras bokningar syns.
  setInterval(() => {
    if (document.visibilityState === 'visible' && !state.busy) {
      state.avail = {};
      refreshLoaded().then(renderAll);
    }
  }, 60_000);

  renderAll();
  Promise.all([ensureAvail(state.date), refreshLoaded()]).then(renderAll);
})();
