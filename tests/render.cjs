// Renders every card in a real browser with a made-up household, at home and away; fails on any page error.
// Run: node tests/render.cjs  (needs Playwright: `npm i playwright` or PLAYWRIGHT_PATH, and Chrome or Playwright's Chromium)
const fs = require('fs'), path = require('path'), assert = require('assert');
function playwright() {
  for (const p of [process.env.PLAYWRIGHT_PATH, 'playwright']) { if (!p) continue; try { return require(p); } catch (_) {} }
  throw Error('Playwright not found. Run `npm i playwright` or set PLAYWRIGHT_PATH.');
}
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const bundle = fs.readFileSync(path.join(__dirname, '..', 'dist', 'personal-room-card.js'), 'utf8');

function hass(home) {
  const now = new Date().toISOString();
  const st = (entity_id, state, attributes = {}) => ({ entity_id, state, attributes, last_changed: now, last_updated: now });
  const today = new Date(), md = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const states = [
    st('person.alex', home ? 'home' : 'not_home', { friendly_name: 'Alex', user_id: 'u-alex', device_trackers: ['device_tracker.alex_phone'], birthday: '1990-03-14', pronouns: 'they/them' }),
    st('person.sam', 'home', { friendly_name: 'Sam', user_id: 'u-sam', device_trackers: ['device_tracker.sam_phone'], birthday: `1996-${md}`, pronouns: 'she/her' }),
    st('device_tracker.alex_phone', home ? 'home' : 'not_home'),
    st('device_tracker.sam_phone', 'home'),
    st('sensor.alex_phone_area', home ? 'Kitchen' : 'not_home', { device_class: 'bermuda__custom_device_class', area_id: home ? 'kitchen' : null }),
    st('sensor.sam_phone_area', 'Bedroom', { device_class: 'bermuda__custom_device_class', area_id: 'bedroom' }),
    st('light.kitchen', 'on', { friendly_name: 'Kitchen light', brightness: 180, supported_color_modes: ['brightness'] }),
    st('light.bedroom', 'on', { friendly_name: 'Bedroom light', brightness: 90, supported_color_modes: ['brightness'] }),
    st('media_player.kitchen', 'playing', { friendly_name: 'Kitchen speaker' }),
    st('sensor.kitchen_temperature', '21.4', { device_class: 'temperature', unit_of_measurement: '°C' }),
    st('sensor.alex_phone_battery_level', '64', { device_class: 'battery', unit_of_measurement: '%' }),
    st('sensor.alex_phone_next_alarm', new Date(Date.now() + 8 * 3600e3).toISOString(), { device_class: 'timestamp' }),
    st('device_tracker.alex_s_macbook', 'home'),
    st('sensor.alex_s_macbook_battery_level', '80', { device_class: 'battery', unit_of_measurement: '%' }),
    st('device_tracker.sam_s_ipad', 'home'),
    st('sensor.sam_s_ipad_battery_level', '55', { device_class: 'battery', unit_of_measurement: '%' }),
    { ...st('sensor.alex_old_phone_battery_level', 'unavailable', { device_class: 'battery' }), last_changed: '2020-01-01T00:00:00Z' },
    st('calendar.shared', 'off', { friendly_name: 'Shared' }),
    st('todo.alex_list', '2', { friendly_name: "Alex's list" }),
  ];
  const entities = {
    'sensor.alex_phone_area': { entity_id: 'sensor.alex_phone_area', device_id: 'd-alex' },
    'sensor.sam_phone_area': { entity_id: 'sensor.sam_phone_area', device_id: 'd-sam' },
    'device_tracker.alex_phone': { entity_id: 'device_tracker.alex_phone', device_id: 'd-alex' },
    'device_tracker.sam_phone': { entity_id: 'device_tracker.sam_phone', device_id: 'd-sam' },
    'sensor.alex_phone_battery_level': { entity_id: 'sensor.alex_phone_battery_level', device_id: 'd-alex' },
    'sensor.alex_phone_next_alarm': { entity_id: 'sensor.alex_phone_next_alarm', device_id: 'd-alex' },
    'sensor.alex_old_phone_battery_level': { entity_id: 'sensor.alex_old_phone_battery_level', device_id: 'd-alex' },
    'device_tracker.alex_s_macbook': { entity_id: 'device_tracker.alex_s_macbook', device_id: 'd-alex-mac', platform: 'mobile_app' },
    'sensor.alex_s_macbook_battery_level': { entity_id: 'sensor.alex_s_macbook_battery_level', device_id: 'd-alex-mac', platform: 'mobile_app' },
    'device_tracker.sam_s_ipad': { entity_id: 'device_tracker.sam_s_ipad', device_id: 'd-sam-ipad', platform: 'mobile_app' },
    'sensor.sam_s_ipad_battery_level': { entity_id: 'sensor.sam_s_ipad_battery_level', device_id: 'd-sam-ipad', platform: 'mobile_app' },
    'light.kitchen': { entity_id: 'light.kitchen', area_id: 'kitchen' },
    'light.bedroom': { entity_id: 'light.bedroom', area_id: 'bedroom' },
    'media_player.kitchen': { entity_id: 'media_player.kitchen', area_id: 'kitchen' },
    'sensor.kitchen_temperature': { entity_id: 'sensor.kitchen_temperature', area_id: 'kitchen' },
  };
  return {
    user: { id: 'u-alex', name: 'Alex' },
    states: Object.fromEntries(states.map(s => [s.entity_id, s])),
    entities, devices: {
      'd-alex': { id: 'd-alex', name: 'Pixel 9a', model: 'Pixel 9a' }, 'd-sam': { id: 'd-sam', name: 'Pixel 8' },
      'd-alex-mac': { id: 'd-alex-mac', name: 'Alex’s MacBook Pro', model: 'MacBookPro17,1' },
      'd-sam-ipad': { id: 'd-sam-ipad', name: "Sam's iPad", model: 'iPad7,3' },
    },
    areas: { kitchen: { area_id: 'kitchen', name: 'Kitchen' }, bedroom: { area_id: 'bedroom', name: 'Bedroom' } },
    config: { location_name: 'Home', time_zone: 'Europe/Amsterdam' },
    locale: { language: 'en' }, language: 'en',
  };
}

const CARDS = {
  'personal-room-card': { room_switch_delay: 0 },
  'personal-shortcuts-card': {},
  'personal-status-pills': {},
  'personal-agenda-card': { calendars: [{ entity: 'calendar.shared' }], people: { 'person.alex': { todo: 'todo.alex_list' } } },
  'personal-birthday-card': {},
  'personal-commute-card': {},
};

(async () => {
  const browser = await playwright().chromium.launch(Object.assign({ headless: true }, fs.existsSync(mac) ? { executablePath: mac } : {}));
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setContent('<!doctype html><body></body>');
  await page.evaluate(() => {
    window.loadCardHelpers = async () => ({ createCardElement: c => Object.assign(document.createElement('div'), { setConfig() {}, config: c }) });
  });
  await page.addScriptTag({ content: bundle });
  for (const home of [true, false]) {
    for (const [tag, config] of Object.entries(CARDS)) {
      const text = await page.evaluate(async ({ tag, config, h }) => {
        document.body.innerHTML = '';
        Object.assign(h, { callService: async () => {}, callWS: async () => ({}), connection: { subscribeMessage: async () => () => {} } });
        const card = document.createElement(tag);
        card.setConfig({ type: `custom:${tag}`, ...config });
        document.body.appendChild(card);
        card.hass = h;
        await new Promise(r => setTimeout(r, 120));
        card.hass = { ...h };
        await new Promise(r => setTimeout(r, 120));
        const root = card.shadowRoot || card;
        return [...root.childNodes].filter(n => n.nodeName !== 'STYLE').map(n => n.textContent).join(' ').replace(/\s+/g, ' ').trim();
      }, { tag, config, h: hass(home) });
      console.log(`${home ? 'home' : 'away'} ${tag}: ${text.slice(0, 90)}`);
      if (tag === 'personal-room-card') {
        if (home) assert.match(text, /Kitchen/, 'at home, the room card shows the room you are in');
        else assert.match(text, /Away/, 'away, the room card says so');
      }
      if (tag === 'personal-status-pills') {
        assert.match(text, /Phone 64%.*Laptop 80%/, 'finds your phone and your own named laptop, phone first');
        assert.doesNotMatch(text, /Tablet|55%|unavailable/, "leaves out someone else's tablet and a device silent for days");
      }
      if (tag === 'personal-birthday-card') assert.match(text, /Sam/, "today's birthday is shown");
    }
  }
  await browser.close();
  assert.deepStrictEqual(errors, [], 'no page errors');
  console.log('Passed: all cards render at home and away without errors.');
})().catch(e => { console.error(e); process.exit(1); });
