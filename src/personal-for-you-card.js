/* Personal For You card: only what needs your attention. Nothing to do: no card. */
(() => {
  const {el, signedIn, ownBatteries} = window.personalCards;
  const DANGER = {smoke: 'Smoke', gas: 'Gas', carbon_monoxide: 'Carbon monoxide', moisture: 'Water leak', safety: 'Unsafe'};
  const ICONS = {smoke: 'mdi:smoke-detector-variant-alert', gas: 'mdi:gas-cylinder', carbon_monoxide: 'mdi:molecule-co', moisture: 'mdi:water-alert', safety: 'mdi:alert'};
  const OPENINGS = {window: 'mdi:window-open-variant', door: 'mdi:door-open', garage_door: 'mdi:garage-open', opening: 'mdi:door-open'};
  const KEY = `personal-for-you:v1:${location.origin}`;

  /** What to show, most urgent first. `home` is who else is there, so nobody is told to lock up around someone. */
  function forYou(h, config = {}) {
    const person = signedIn(h), skip = new Set(config.hide || []), items = [];
    const low = Number(config.low_battery) || 20;
    const areaOf = id => h.entities?.[id]?.area_id || h.devices?.[h.entities?.[id]?.device_id]?.area_id;
    const name = s => s.attributes.friendly_name || s.entity_id;
    const states = Object.values(h.states).filter(s => !skip.has(s.entity_id) && !h.entities?.[s.entity_id]?.hidden);
    const add = (s, level, icon, title, detail) => items.push({entity: s.entity_id, level, icon, title, detail, since: s.last_changed});

    for (const s of states) {
      const kind = s.attributes.device_class;
      if (s.entity_id.startsWith('binary_sensor.') && s.state === 'on' && DANGER[kind]) add(s, 0, ICONS[kind], DANGER[kind], name(s));
      if (s.entity_id.startsWith('alarm_control_panel.') && s.state === 'triggered') add(s, 0, 'mdi:alarm-light', 'Alarm', name(s));
    }
    const residents = states.filter(s => s.entity_id.startsWith('person.') && s.attributes.user_id);
    const empty = residents.length > 0 && residents.every(s => !['home', 'unknown', 'unavailable'].includes(s.state));
    const open = states.filter(s => s.entity_id.startsWith('binary_sensor.') && s.state === 'on' && OPENINGS[s.attributes.device_class]);
    if (empty) {
      for (const s of states) if (s.entity_id.startsWith('lock.') && ['unlocked', 'open'].includes(s.state)) add(s, 1, 'mdi:lock-open-alert', `${name(s)} is unlocked`, 'Nobody is home');
      for (const s of open) add(s, 1, OPENINGS[s.attributes.device_class], `${name(s)} is open`, 'Nobody is home');
      for (const s of states) if (s.entity_id.startsWith('cover.') && s.attributes.device_class === 'garage' && s.state === 'open') add(s, 1, 'mdi:garage-open', `${name(s)} is open`, 'Nobody is home');
    } else {
      const heating = states.filter(s => s.entity_id.startsWith('climate.') && (s.attributes.hvac_action ? s.attributes.hvac_action === 'heating' : s.state === 'heat'));
      for (const s of open) {
        const room = areaOf(s.entity_id), heater = room && s.attributes.device_class === 'window' && heating.find(x => areaOf(x.entity_id) === room);
        if (heater) add(s, 1, OPENINGS.window, `${name(s)} is open`, `${name(heater)} is on`);
      }
    }
    const mine = ownBatteries(h), mineIds = new Set(ownBatteries(h, true));
    for (const d of mine) {
      const s = h.states[d.entity], value = Number(s?.state);
      if (!skip.has(d.entity) && Number.isFinite(value) && value <= low && !d.charging) add(s, 2, 'mdi:battery-alert-variant-outline', `${d.label} ${Math.round(value)}%`, 'Charge it');
    }
    // Batteries around the house; phones and laptops belong to their owner.
    const devices = states.filter(s => s.attributes.device_class === 'battery' && !mineIds.has(s.entity_id) && h.entities?.[s.entity_id]?.platform !== 'mobile_app' &&
      (s.entity_id.startsWith('binary_sensor.') ? s.state === 'on' : s.entity_id.startsWith('sensor.') && s.state.trim() !== '' && Number(s.state) <= Math.min(low, 10)));
    const names = devices.map(s => h.devices?.[h.entities?.[s.entity_id]?.device_id]?.name_by_user || h.devices?.[h.entities?.[s.entity_id]?.device_id]?.name || name(s).replace(/ battery( level)?$/i, ''));
    if (devices.length) items.push({entity: devices[0].entity_id, level: 3, icon: 'mdi:battery-alert', title: devices.length === 1 ? 'Replace a battery' : `Replace ${devices.length} batteries`, detail: [...new Set(names)].slice(0, 3).join(', ') + (devices.length > 3 ? '…' : ''), since: devices.map(s => s.entity_id).sort().join()});
    return items.sort((a, b) => a.level - b.level);
  }

  class PersonalForYouCard extends HTMLElement {
    constructor() { super(); this.attachShadow({mode: 'open'}); }
    static getStubConfig() { return {}; }
    static getConfigForm() {
      return {
        schema: [
          {name: 'low_battery', default: 20, selector: {number: {min: 5, max: 50, step: 5, mode: 'box', unit_of_measurement: '%'}}},
          {name: 'hide', selector: {entity: {multiple: true}}}
        ],
        computeLabel: field => ({low_battery: 'Your battery is low at', hide: 'Never show'})[field.name],
        computeHelper: field => field.name === 'low_battery' ? 'Empty: 20%.' : undefined
      };
    }
    setConfig(config) { this._config = config || {}; this._key = ''; this._render(); }
    set hass(hass) { this._hass = hass; this._render(); }
    connectedCallback() { this._render(); }
    getCardSize() { return 2; }
    getGridOptions() { return {columns: 12, rows: 'auto', min_columns: 6}; }
    // Dismissed until it happens again. Danger can't be dismissed.
    _dismissed() { try { return JSON.parse(localStorage.getItem(`${KEY}:${this._hass.user?.id}`)) || {}; } catch { return {}; } }
    _dismiss(item) {
      const all = this._dismissed(); all[item.entity] = item.since;
      try { localStorage.setItem(`${KEY}:${this._hass.user?.id}`, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-50)))); } catch {}
      this._gone = {...this._gone, [item.entity]: item.since}; this._render();
    }
    _render() {
      if (!this._hass || !this._config || !this.isConnected) return;
      const gone = {...this._dismissed(), ...this._gone};
      const items = forYou(this._hass, this._config).filter(i => i.level === 0 || gone[i.entity] !== i.since);
      const key = JSON.stringify([items, !!this.preview]);
      if (key === this._key) return;
      this._key = key;
      const hide = !items.length && !this.preview;
      if (this.hidden !== hide) {
        this.hidden = hide; this.style.display = hide ? 'none' : '';
        this.dispatchEvent(new CustomEvent('card-visibility-changed', {detail: {value: !hide}, bubbles: true, composed: true}));
      }
      this.shadowRoot.innerHTML = `<style>:host{display:block}ha-card{padding:8px;display:grid;gap:4px}.item{display:flex;align-items:center;border-radius:12px}.item.danger{background:color-mix(in srgb,var(--error-color) 14%,transparent)}button{font:inherit;color:inherit;background:none;border:0;border-radius:12px;cursor:pointer}button:focus-visible{outline:2px solid var(--primary-color)}.open{flex:1;min-width:0;display:flex;align-items:center;gap:12px;text-align:left;padding:8px}.open:hover{background:color-mix(in srgb,var(--primary-text-color) 5%,transparent)}.icon{flex:none;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:var(--warning-color);background:color-mix(in srgb,var(--warning-color) 16%,transparent)}.danger .icon{color:#fff;background:var(--error-color)}.text{min-width:0}.title{font-size:14px;font-weight:500}.detail{font-size:12px;color:var(--secondary-text-color)}.title,.detail{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:1.5}.close{width:44px;height:44px;color:var(--secondary-text-color);--mdc-icon-size:18px}.empty{padding:8px;font-size:14px;color:var(--secondary-text-color)}</style>`;
      const card = el('ha-card');
      if (!items.length) card.append(el('div', 'For You: nothing needs you now. This card is hidden until something does.', 'empty'));
      for (const item of items) {
        const row = el('div', undefined, 'item' + (item.level === 0 ? ' danger' : '')), open = el('button', undefined, 'open'), badge = el('span', undefined, 'icon'), icon = el('ha-icon'), text = el('span', undefined, 'text');
        icon.setAttribute('icon', item.icon); badge.append(icon);
        text.append(el('div', item.title, 'title'), el('div', item.detail, 'detail'));
        open.append(badge, text); open.type = 'button';
        open.addEventListener('click', () => this.dispatchEvent(new CustomEvent('hass-more-info', {detail: {entityId: item.entity}, bubbles: true, composed: true})));
        row.append(open);
        if (item.level > 0) {
          const close = el('button', undefined, 'close'), x = el('ha-icon'); x.setAttribute('icon', 'mdi:close'); close.append(x);
          close.type = 'button'; close.title = 'Dismiss'; close.setAttribute('aria-label', `Dismiss ${item.title}`);
          close.addEventListener('click', () => this._dismiss(item)); row.append(close);
        }
        card.append(row);
      }
      this.shadowRoot.append(card);
    }
  }
  if (!customElements.get('personal-for-you-card')) customElements.define('personal-for-you-card', PersonalForYouCard);
  window.customCards = window.customCards || [];
  if (!window.customCards.some(c => c.type === 'personal-for-you-card'))
    window.customCards.push({type: 'personal-for-you-card', name: 'Personal For You', description: 'Only what needs your attention: a low battery, a window left open, a leak.'});
})();
