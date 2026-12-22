/* Personal Room. Self-contained HA custom cards; no network dependencies. */
(() => {
  const CARD_VERSION = '1.2.2';
  if (!window.__personalRoomCardLogged) {
    window.__personalRoomCardLogged = true;
    console.info(`%c PERSONAL-ROOM-CARD %c ${CARD_VERSION} `, 'color:#fff;background:#3b82f6;font-weight:700', 'color:#3b82f6;background:#fff');
  }
  const BAD = new Set(['unknown', 'unavailable', 'not_home', '']);
  const CONTROL_DOMAINS = new Set(['light', 'climate', 'media_player', 'fan', 'cover']);
  const ROOM_CONTEXTS = new Map();
  const ROOM_TIMINGS = new Map();
  const stateOK = s => s && !BAD.has(s.state);
  const ROOM_READING_SLOTS = [
    {name:'temperature', label:'Temperature', domain:'sensor', deviceClass:'temperature', icon:'mdi:thermometer'},
    {name:'humidity', label:'Humidity', domain:'sensor', deviceClass:'humidity', icon:'mdi:water-percent'},
    {name:'carbon_dioxide', label:'CO₂', domain:'sensor', deviceClass:'carbon_dioxide', icon:'mdi:molecule-co2'},
    {name:'window', label:'Window contacts', domain:'binary_sensor', deviceClass:'window'}
  ];
  function readingEntities(value) {
    const values = Array.isArray(value) ? value : [value];
    return [...new Set(values.filter(entity => typeof entity === 'string' && entity.length > 0))];
  }
  const timingSeconds = (value,fallback,max) => {if(value===undefined || value===null || value==='' || typeof value==='boolean')return fallback;const n=Number(value);return Number.isFinite(n)?Math.round(Math.max(0,Math.min(max,n))):fallback;};
  // What one tap can do without choosing an action first.
  const SHORTCUT_DOMAINS=['scene','script','light','switch','fan','input_boolean','button','input_button','climate','media_player','cover','vacuum','lock'];
  const tapAction=entity=>{const domain=entity.split('.')[0];
    if(domain==='scene' || domain==='script')return {domain,service:'turn_on'};
    if(domain==='button' || domain==='input_button')return {domain,service:'press'};
    if(['light','switch','fan','input_boolean'].includes(domain))return {domain,service:'toggle'};
    return {more_info:true};
  };
  const comfortDefaults=unit=>unit==='°F'?{cold_below:66,warm_above:77,target_temperature:68}:{cold_below:19,warm_above:25,target_temperature:20};
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; };
  const matchesRule = (rule,h,person,room) => (!rule.users || rule.users.includes(h.user?.id)) && (!rule.persons || rule.persons.includes(person?.entity_id)) && (!rule.areas || rule.areas.includes(room));

  // Room/shortcut cards can share smoothing on this page, isolated by user and context.
  // No current-room value is written to an HA helper or shared with another device.
  class RoomStability {
    constructor(dwell = 30000, grace = 90000, interaction = 20000) { this.dwell = dwell; this.grace = grace; this.interaction=interaction; this.room = null; this.candidate = null; this.since = 0; this.lastSeen = 0; this.touched = -Infinity; }
    touch(now) { this.touched = now; }
    update(raw, now, manual, connected = true) {
      if (manual) return manual;
      if (raw && connected) {
        if (raw !== this.candidate) { this.candidate = raw; this.since = now; }
        if (raw === this.room) this.lastSeen = now;
        // The dwell stops flicker *between* rooms. With no room yet (arriving, first load)
        // there is nothing to flicker from, so a short confirmation is enough.
        const dwell = this.room ? this.dwell : Math.min(this.dwell, 5000);
        if (now - this.since >= dwell && now - this.touched >= this.interaction) { this.room = raw; this.lastSeen = now; }
      } else { this.candidate = null; this.since = now; }
      if ((!raw || !connected) && now - this.lastSeen > this.grace && now - this.touched >= this.interaction) this.room = null;
      return this.room;
    }
  }

  class PersonalRoomCard extends HTMLElement {
    constructor() {
      super(); this.attachShadow({mode:'open'}); this._stability = new RoomStability(); this._children = []; this._manual = null; this._usage = []; this._uiKey = ''; this._suggestKey = ''; this._busy = false;
      this.shadowRoot.addEventListener('pointerdown', () => this._stability.touch(Date.now()), true);
      this.shadowRoot.addEventListener('keydown', () => this._stability.touch(Date.now()), true);
      this.shadowRoot.addEventListener('focusin', () => this._stability.touch(Date.now()), true);
      this._visibility = () => {
        if (!document.hidden) { this._stability.candidate = null; this._stability.since = Date.now(); this._render(); }
      };
    }
    static getConfigElement() { return document.createElement('personal-room-card-editor'); }
    static getStubConfig() { return {type:'custom:personal-room-card'}; }
    _timingKey() {return `personal-room:v1:${location.origin}:${this._hass?.user?.id || 'anonymous'}:${this._config?.storage_id || 'wip'}`;}
    _newStability() {
      if(this._config?.mode==='shortcuts' && this._config.follow_room_timing!==false) {const shared=ROOM_TIMINGS.get(this._timingKey());if(shared)return new RoomStability(...shared);}
      return new RoomStability(this._config?.stabilize_room===false?0:timingSeconds(this._config?.room_switch_delay,30,300)*1000,this._config?.hold_last_room===false?0:timingSeconds(this._config?.room_loss_grace,90,600)*1000,this._config?.pause_on_interaction===false?0:timingSeconds(this._config?.interaction_hold,20,120)*1000);
    }
    setConfig(config) { this._config = config;this._contextKey=null;this._stability=this._newStability(); this._uiKey = ''; this._suggestKey = ''; this._render(); }
    set hass(hass) { this._hass = hass; this._render(); }
    getCardSize() { return 12; }
    getGridOptions() { return {columns:12, rows:'auto', min_columns:6}; }
    connectedCallback() {
      clearInterval(this._timer); this._timer = setInterval(() => { if (!document.hidden) this._render(); }, 1000);
      document.addEventListener('visibilitychange', this._visibility);
      this._render();
    }
    disconnectedCallback() { clearInterval(this._timer); document.removeEventListener('visibilitychange', this._visibility); }
    _identity() {
      const h = this._hass;
      const person = h.user?.id ? Object.values(h.states).find(s => s.entity_id.startsWith('person.') && s.attributes.user_id === h.user.id) : undefined;
      const key = `personal-room:v1:${location.origin}:${h.user?.id || 'anonymous'}:${this._config.storage_id || 'wip'}`;
      const timing=this._newStability();
      if(this._config.mode!=='shortcuts' && !this.preview)ROOM_TIMINGS.set(key,[timing.dwell,timing.grace,timing.interaction]);
      const contextKey=key+JSON.stringify([!!this.preview,timing.dwell,timing.grace,timing.interaction,this._config.fixed_area || '',this._config.fallback_area || '']);
      if (key !== this._storageKey || contextKey!==this._contextKey) {
        this._storageKey = key; this._contextKey=contextKey;this._uiKey = ''; this._suggestKey = '';
        try { this._manual = JSON.parse(localStorage.getItem(key) || '{}').room || null; } catch { this._manual = null; }
        if(!ROOM_CONTEXTS.has(contextKey)) {const stability=this._newStability();stability.manual=this._manual;ROOM_CONTEXTS.set(contextKey,stability);}
        this._stability=ROOM_CONTEXTS.get(contextKey);
        try { this._usage = JSON.parse(localStorage.getItem(key + ':usage') || '[]'); if (!Array.isArray(this._usage)) this._usage = []; } catch { this._usage = []; }
      }
      this._manual=this._stability.manual;
      return person;
    }
    _resolveRoom(person, detected, manual) {
      const away=!!person && !['home','unknown','unavailable',''].includes(person.state);
      const fallback=this._config.fallback_area && this._hass.areas?.[this._config.fallback_area] ? this._config.fallback_area : null;
      // Away always shows the away view (every room, what's still on), with or without a fallback room;
      // a room pinned on this device still wins.
      const useFallback=!manual && (away || (!!fallback && !detected));
      return {room:manual || (useFallback?fallback:detected),fallback:useFallback,away};
    }
    _track(person) {
      const h = this._hass, trackers = person?.attributes.device_trackers || [];
      const devices = new Set(trackers.map(id => h.entities?.[id]?.device_id).filter(Boolean));
      const sensors = Object.values(h.states).filter(s => s.entity_id.startsWith('sensor.') && s.attributes.device_class === 'bermuda__custom_device_class' && devices.has(h.entities?.[s.entity_id]?.device_id));
      const ids = [...new Set(sensors.filter(stateOK).map(s => s.attributes.area_id).filter(id => h.areas?.[id]))];
      // Multiple associated BLE devices in different rooms are ambiguous, not a vote.
      const raw=ids.length === 1 && h.connected !== false ? ids[0] : null;
      const ages=sensors.filter(s=>stateOK(s) && s.attributes.area_id===raw).map(s=>Date.now()-Date.parse(s.last_changed)).filter(Number.isFinite);
      return {raw, devices, sensors, ambiguous: ids.length > 1,stableFor:ages.length?Math.min(...ages):0};
    }
    // The room's own sensors, unless this room's readings are set in the config (an empty value turns one off).
    _roomReadings(area) {
      const h=this._hass, set=this._config.rooms?.[area]?.readings || {};
      if(!area || this._config.auto_readings===false)return set;
      const found={}, chosen={temperature:h.areas?.[area]?.temperature_entity_id,humidity:h.areas?.[area]?.humidity_entity_id};
      const inArea=Object.values(h.entities || {}).filter(e=>(e.area_id || h.devices?.[e.device_id]?.area_id)===area && !e.hidden && !e.entity_category && h.states[e.entity_id]).map(e=>e.entity_id).sort();
      for(const slot of ROOM_READING_SLOTS) {
        const matches=inArea.filter(id=>id.startsWith(slot.domain+'.') && h.states[id].attributes.device_class===slot.deviceClass);
        const value=slot.name==='window'?matches:chosen[slot.name] || matches.find(id=>stateOK(h.states[id]));
        if(value?.length)found[slot.name]=value;
      }
      return {...found,...set};
    }
    _areaEntities(area) {
      const h = this._hass;
      return Object.values(h.entities || {}).filter(e => (e.area_id || h.devices?.[e.device_id]?.area_id) === area && !e.hidden && !e.entity_category && CONTROL_DOMAINS.has(e.entity_id.split('.')[0]) && h.states[e.entity_id]).sort((a,b) => a.entity_id.localeCompare(b.entity_id));
    }
    // Other people who live here: persons linked to a login with at least one tracker,
    // minus household_exclude (kiosk/tablet logins). `known` is false while their
    // tracker can't say, which is never treated as "not home".
    _household(me) {
      const h=this._hass, exclude=new Set(this._config.household_exclude || []);
      const listed=this._config.household;
      return Object.values(h.states)
        .filter(s=>s.entity_id.startsWith('person.') && s.entity_id!==me?.entity_id && !exclude.has(s.entity_id))
        .filter(s=>listed ? listed.includes(s.entity_id) : s.attributes.user_id && (s.attributes.device_trackers || []).length)
        .map(s=>{
          const home=s.state==='home', known=!BAD.has(s.state) || s.state==='not_home';
          const area=home ? this._track(s).raw : null;
          const name=(s.attributes.friendly_name || s.entity_id.split('.')[1])+(this._birthdayToday(s.attributes.birthday)?' 🎂':'');
          return {entity:s.entity_id,name,home,known,room:area ? h.areas?.[area]?.name : null};
        });
    }
    // Birthday attribute is day-month with an optional year ("16-02-2001", "06-04").
    _birthdayToday(value) {
      const m=String(value || '').trim().match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.]\d{4})?$/);
      if(!m)return false;
      const order=this._config.date_order==='MDY', day=+(order?m[2]:m[1]), month=+(order?m[1]:m[2]);
      const parts=new Intl.DateTimeFormat('en-CA',{timeZone:this._hass?.config?.time_zone,month:'numeric',day:'numeric'}).formatToParts(new Date());
      return +parts.find(p=>p.type==='day').value===day && +parts.find(p=>p.type==='month').value===month;
    }
    _names(list) { const n=list.map(p=>p.name); return n.length<3 ? n.join(' and ') : `${n.slice(0,-1).join(', ')} and ${n.at(-1)}`; }
    // One row per device with its main control in it: dim, play, set the temperature.
    _autoCard(id) {
      const s=this._hass.states[id], domain=id.split('.')[0], a=s?.attributes || {}, tile={type:'tile',entity:id};
      const feature=type=>({...tile,features:[{type}],features_position:'inline'});
      if(domain==='light')return (a.supported_color_modes || []).some(m=>m!=='onoff')?feature('light-brightness'):tile;
      if(domain==='climate')return a.temperature!==undefined?feature('target-temperature'):{...tile,features:[{type:'climate-hvac-modes'}]};
      if(domain==='cover')return feature('cover-open-close');
      if(domain==='fan')return a.percentage_step?feature('fan-speed'):tile;
      if(domain==='media_player') {
        const active=['playing','paused','buffering'].includes(s?.state);
        return active?{...feature('media-player-playback'),show_entity_picture:true,...(a.media_title?{state_content:['media_title','media_artist']}:{})}:tile;
      }
      return tile;
    }
    _autoCards(area) {
      const order=['light','climate','media_player','cover','fan'];
      const ids=this._areaEntities(area).map(e=>e.entity_id).filter(id=>stateOK(this._hass.states[id])).sort((a,b)=>order.indexOf(a.split('.')[0])-order.indexOf(b.split('.')[0]) || a.localeCompare(b));
      const limit=Math.max(1,Number(this._config.control_limit) || 8), cards=ids.slice(0,limit).map(id=>this._autoCard(id));
      if(ids.length>limit)cards.push({chips:[{label:`${ids.length-limit} more`,icon:'mdi:dots-horizontal',path:this._roomPath(area)}]});
      return cards;
    }
    // Home Assistant's own page for a room, unless the config names one.
    _roomPath(area) { return this._config.rooms?.[area]?.path || this._config.rooms_path || (area?`/home/areas-${area}`:'/home'); }
    // A chip per room that has controls, with how many things are running there.
    _roomLinks() {
      const h=this._hass, running=new Set(this._stillOn());
      const areaOf=id=>{const e=h.entities?.[id];return e?.area_id || h.devices?.[e?.device_id]?.area_id;};
      const chips=this._rooms().filter(a=>this._areaEntities(a.area_id).length).map(a=>({label:a.name,count:[...running].filter(id=>areaOf(id)===a.area_id).length,icon:a.icon || 'mdi:door-open',path:this._roomPath(a.area_id)})).sort((a,b)=>(b.count>0)-(a.count>0));
      return chips.length?[{type:'heading',heading:'Rooms',heading_style:'subtitle'},{chips}]:[];
    }
    // Lights, fans, media and climate that are still running, for the away view.
    // Groups are skipped so a whole-house light group doesn't repeat its members.
    _stillOn() {
      const h=this._hass;
      const running=s=>{const d=s.entity_id.split('.')[0];return d==='media_player'?['on','playing','buffering'].includes(s.state):d==='climate'?!['off',...BAD].includes(s.state):s.state==='on';};
      const exclude=new Set(this._config.still_on_exclude || []);
      // A "light" on a voice/kiosk device (e.g. an Echo Show or smart-clock screen) is its
      // display backlight, which is meant to stay on, not a room light someone forgot.
      const kiosk=new Set(Object.values(h.entities || {}).filter(e=>e.entity_id.startsWith('assist_satellite.') && e.device_id).map(e=>e.device_id));
      return Object.values(h.entities || {})
        .filter(e=>['light','fan','media_player','climate'].includes(e.entity_id.split('.')[0]) && !e.hidden && !e.entity_category && !exclude.has(e.entity_id))
        .filter(e=>!(e.entity_id.startsWith('light.') && kiosk.has(e.device_id)))
        .map(e=>h.states[e.entity_id]).filter(s=>s && running(s) && !Array.isArray(s.attributes.entity_id))
        .sort((a,b)=>(a.attributes.friendly_name || a.entity_id).localeCompare(b.attributes.friendly_name || b.entity_id))
        .map(s=>s.entity_id);
    }
    _chips(chips) {
      const row=el('div',undefined,'chips');
      for(const c of chips) {const b=el('button');const icon=el('ha-icon');icon.setAttribute('icon',c.icon);b.append(icon,el('span',c.label));if(c.count){const n=el('b',String(c.count));n.title=`${c.count} on`;b.append(n);}b.addEventListener('click',()=>this._navigate(c.path));row.append(b);}
      return row;
    }
    _rooms() {
      const configured = this._config.rooms || {};
      return Object.values(this._hass.areas || {}).filter(a => configured[a.area_id] || this._areaEntities(a.area_id).length).sort((a,b) => a.name.localeCompare(b.name));
    }
    _saveRoom(value) {
      this._manual = value || null;
      this._stability.manual=this._manual;
      try { localStorage.setItem(this._storageKey, JSON.stringify({room:this._manual})); } catch {}
      this._stability.touch(Date.now()); this._render();
    }
    _more(entityId) { this.dispatchEvent(new CustomEvent('hass-more-info', {detail:{entityId}, bubbles:true, composed:true})); }
    _navigate(path) { history.pushState(null, '', path); window.dispatchEvent(new Event('location-changed')); }
    _clock() {
      try { return Number(new Intl.DateTimeFormat('en-GB', {timeZone:this._hass.config.time_zone, hour:'numeric', hourCycle:'h23'}).format(new Date())); } catch { return new Date().getHours(); }
    }
    _timeContext(at=Date.now()) {
      const parts=new Intl.DateTimeFormat('en-GB',{timeZone:this._hass?.config?.time_zone || 'Europe/Amsterdam',weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at));
      const get=type=>parts.find(p=>p.type===type)?.value;
      const hour=Number(get('hour')),weekday=get('weekday');
      return {hour,weekday,date:[get('year'),get('month'),get('day')].join('-'),weekend:['Sat','Sun'].includes(weekday),part:hour>=5&&hour<11?'morning':hour<15&&hour>=11?'afternoon':hour>=15&&hour<18?'late afternoon':hour>=18&&hour<23?'evening':'night'};
    }
    _habitScore(id,room) {
      const now=Date.now(),context=this._timeContext(),days=new Map();
      for(const use of this._usage) {
        if(use.id!==id || use.room!==room || !Number.isFinite(use.at) || now-use.at>90*86400000 || use.at>now)continue;
        const old=this._timeContext(use.at);
        const hourDistance=Math.min(Math.abs(old.hour-context.hour),24-Math.abs(old.hour-context.hour));
        const relevance=old.part===context.part?1:hourDistance<=1?0.5:0;
        const weekdayWeight=old.weekday===context.weekday?1.5:old.weekend===context.weekend?1:0.35;
        const score=relevance*weekdayWeight*Math.exp(-(now-use.at)/(30*86400000));
        // Repeated taps in one session cannot dominate a weekday's ranking.
        days.set(old.date,Math.max(days.get(old.date)||0,score));
      }
      return {score:[...days.values()].reduce((a,b)=>a+b,0),days:[...days.values()].filter(v=>v>0).length};
    }
    _remember(id, room) {
      if(this._config.learn_shortcuts===false) return;
      const now = Date.now(); this._usage = this._usage.filter(x => now - x.at < 90 * 86400000);
      this._usage.push({id,room,...this._timeContext(now),at:now}); this._usage = this._usage.slice(-500);
      try { localStorage.setItem(this._storageKey + ':usage', JSON.stringify(this._usage)); } catch {}
    }
    _comfortSuggestions(room, fallback=false) {
      const h=this._hass, cfg=this._config.temperature_suggestions?.[room];
      const person=h.user?.id?Object.values(h.states).find(s=>s.entity_id.startsWith('person.') && s.attributes.user_id===h.user.id):null;
      if(!cfg?.enabled || person?.state!=='home' || (fallback && !cfg.allow_home_fallback))return [];
      const own=this._roomReadings(room), inRoom=domain=>this._areaEntities(room).map(e=>e.entity_id).filter(id=>id.startsWith(domain+'.'));
      const sensor=h.states[cfg.temperature_entity || own.temperature], unit=h.config?.unit_system?.temperature || '°C', base=comfortDefaults(unit);
      const heaterId=cfg.heater_entity || inRoom('climate').find(id=>h.states[id].attributes.hvac_modes?.includes('heat')), fanId=cfg.fan_entity || inRoom('fan')[0];
      if(!stateOK(sensor) || String(sensor.state).trim()==='' || !Number.isFinite(Number(sensor.state)))return [];
      const number=(v,d)=>v!=='' && v!=null && Number.isFinite(Number(v))?Number(v):d;
      const temperature=Number(sensor.state),cold=number(cfg.cold_below,base.cold_below),warm=number(cfg.warm_above,base.warm_above);
      if(cold>=warm)return [];
      this._comfortState ||= new Map();
      const key=`${h.user.id}:${room}`,previous=this._comfortState.get(key);
      const band=temperature<cold || (previous==='cold' && temperature<cold+0.5)?'cold':temperature>warm || (previous==='warm' && temperature>warm-0.5)?'warm':'neutral';
      this._comfortState.set(key,band);
      const heater=h.states[heaterId],fan=h.states[fanId];
      const windows = readingEntities([
        ...readingEntities(cfg.window_entity),
        ...readingEntities(own.window)
      ]);
      const windowClosed = windows.every(entity => h.states[entity]?.state === 'off');
      const choices=[];
      const target=Math.min(number(heater?.attributes.max_temp,unit==='°F'?86:30),Math.max(number(heater?.attributes.min_temp,unit==='°F'?41:5),number(cfg.target_temperature,base.target_temperature)));
      if(band==='cold' && windowClosed && stateOK(heater) && heater.attributes.hvac_modes?.includes('heat') && target>temperature && !(heater.state==='heat' && number(heater.attributes.temperature,-Infinity)>=target)) {
        choices.push({id:'comfort_heat',name:`Warm room to ${target} ${unit}`,icon:'mdi:radiator',entity:heaterId,domain:'climate',service:'set_temperature',data:{temperature:target,hvac_mode:'heat'},base:18,contextual:true,context_reason:`Below ${cold} ${unit}. Heats to ${target} ${unit}.`});
      }
      if(band==='warm' && stateOK(heater) && heater.state==='heat')choices.push({id:'comfort_heater_off',name:'Room is warm · heater off',icon:'mdi:radiator-off',entity:heaterId,domain:'climate',service:'set_hvac_mode',data:{hvac_mode:'off'},base:19,contextual:true,context_reason:`Above ${warm} ${unit}. Turns the heater off.`});
      if(band==='warm' && stateOK(fan))choices.push({id:'comfort_fan',name:'Cool the room · fan',icon:'mdi:fan',entity:fanId,more_info:true,base:17,contextual:true,context_reason:`Above ${warm} ${unit}. Opens the fan.`});
      return choices;
    }
    _shortcutRelevant(shortcut, night) {
      const state = this._hass.states[shortcut.entity];
      if (shortcut.entity && (!state || state.state==='unavailable' || (!/^(scene|button|input_button)\./.test(shortcut.entity) && !stateOK(state)))) return false;
      if (shortcut.only_evening && !night) return false;
      if (shortcut.id === 'blanket' && state?.state === 'on') return false;
      if (shortcut.id === 'dim') {
        const target = Number(shortcut.data?.brightness_pct ?? 25);
        const brightness = Number(state?.attributes.brightness);
        return night && state?.state === 'on' && Number.isFinite(brightness) &&
          brightness > (target + 10) * 2.55;
      }
      return true;
    }
    _roomShortcuts(room, fallback=false) {
      const chosen=fallback?this._config.fallback_shortcuts:this._config.rooms?.[room]?.shortcuts, h=this._hass;
      const list=chosen || (room && this._config.auto_area_controls!==false?Object.values(h.entities || {}).filter(e=>/^(scene|script)\./.test(e.entity_id) && (e.area_id || h.devices?.[e.device_id]?.area_id)===room && !e.hidden && !e.entity_category && h.states[e.entity_id]).map(e=>({entity:e.entity_id})):[]);
      return list.map(c=>{
        const state=h.states[c.entity], acts=c.path || c.more_info || (c.domain && c.service);
        return {...(c.entity && !acts?tapAction(c.entity):{}),...c,id:c.id || c.entity || c.path || c.name || '',name:c.name || state?.attributes.friendly_name || c.entity || 'Shortcut'};
      });
    }
    _suggestions(room, fallback=false) {
      const h = this._hass, hour = this._clock(), night = hour >= 20 || hour < 5, activeFocus = Object.values(h.states).some(s => /^timer\..*focus/.test(s.entity_id) && s.state === 'active');
      const choices = [...this._roomShortcuts(room,fallback),...this._comfortSuggestions(room,fallback)].filter(c => this._shortcutRelevant(c, night));
      const scored = choices.map(c => {
        let score = c.base || 0;
        if (c.id === 'focus') score += activeFocus ? 10 : hour >= 9 && hour < 20 ? 3 : 0;
        if (c.id === 'blanket') score += night ? 5 : 0;
        if (c.id === 'dim') score += night ? 4 : 0;
        if (c.id === 'tv') score += ['playing','paused'].includes(h.states[c.entity]?.state) ? 6 : hour >= 18 ? 2 : 0;
        const learned = this._config.learn_shortcuts===false?{score:0,days:0}:this._habitScore(c.id,room);
        return {...c,score:score+Math.min(8,learned.score*2),learned:learned.days >= 3};
      });
      return scored.sort((a,b) => b.score-a.score || a.id.localeCompare(b.id)).slice(0,3);
    }
    async _run(c, room) {
      if (this._busy) return;
      const hour = this._clock();
      if (!this._shortcutRelevant(c, hour >= 20 || hour < 5)) {
        this._message.textContent = 'That no longer fits. Pick again.';
        this._suggestKey = '';
        this._render();
        return;
      }
      if(c.contextual){const fresh=this._comfortSuggestions(room,false).find(x=>x.id===c.id);if(!fresh){this._message.textContent='The room changed. Check the controls.';return;}c=fresh;}
      if (c.confirm && !window.confirm(c.confirm)) return;
      this._busy = true; this._stability.touch(Date.now());
      try {
        if (c.path) this._navigate(c.path);
        else if (c.more_info) this._more(c.entity);
        else if (c.domain && c.service) await this._hass.callService(c.domain,c.service,{...(c.data || {}), ...(c.entity ? {entity_id:c.entity} : {})});
        this._remember(c.id,room); this._message.textContent = c.path || c.more_info ? '' : 'Done';
      } catch (e) { this._message.textContent = e.message || 'Could not run that command'; }
      finally { this._busy = false; }
    }
    _renderReadings(readings) {
      const items = [];
      for (const slot of ROOM_READING_SLOTS.filter(slot => slot.name !== 'window')) {
        for (const entity of readingEntities(readings?.[slot.name])) {
          const state = this._hass.states[entity];
          if (!stateOK(state) || !String(state.state).trim()) continue;
          const value = Number(state.state);
          if (!Number.isFinite(value)) continue;
          const formatted = new Intl.NumberFormat(this._hass.locale?.language || this._hass.language || 'en', {
            maximumFractionDigits: slot.name === 'temperature' ? 1 : 0
          }).format(value);
          const unit = state.attributes?.unit_of_measurement || (slot.name === 'temperature' ? this._hass.config?.unit_system?.temperature || '°C' : slot.name === 'humidity' ? '%' : 'ppm');
          const text = formatted + (unit === '%' || unit.startsWith('°') ? '' : ' ') + unit;
          const warning = Number(readings?.carbon_dioxide_warning ?? 1000);
          const high = Number(readings?.carbon_dioxide_high ?? 2000);
          const warningAt = Number.isFinite(warning) && warning >= 400 ? warning : 1000;
          const highAt = Math.max(warningAt,Number.isFinite(high) && high >= 400 ? high : 2000);
          const severity = slot.name === 'carbon_dioxide' && unit.toLowerCase() === 'ppm' ? value >= highAt ? 'high' : value >= warningAt ? 'warning' : '' : '';
          const icon = severity === 'high' ? 'mdi:alert-octagon' : severity === 'warning' ? 'mdi:alert-outline' : slot.icon;
          const advice = severity === 'high' ? '. High CO₂. Ventilate the room' : severity === 'warning' ? '. Elevated CO₂. Consider fresh air' : '';
          items.push({row:slot.name === 'carbon_dioxide' ? 'co2' : 'comfort',entity, text, icon, severity, title:slot.label + ': ' + text + advice});
        }
      }
      const open=readingEntities(readings?.window).filter(entity=>this._hass.states[entity]?.state==='on');
      if(open.length)items.push({row:'co2',entity:open[0],text:open.length===1?'Window open':`${open.length} windows open`,icon:'mdi:window-open-variant',severity:'warning',title:open.map(id=>this._hass.states[id].attributes.friendly_name || id).join(', ')+' open'});
      for (const [root,group] of [
        [this._comfortReadings,items.filter(item => item.row === 'comfort')],
        [this._readings,items.filter(item => item.row === 'co2')]
      ]) {
        const key = JSON.stringify(group);
        root.hidden = !group.length;
        if (key === root._readingsKey) continue;
        root._readingsKey = key;
        root.replaceChildren();
        group.forEach((item,index) => {
          if (index) {
            const separator = el('span','·','reading-separator');
            separator.setAttribute('aria-hidden','true');
            root.append(separator);
          }
          const button = el('button',undefined,'reading' + (item.severity ? ' reading-' + item.severity : ''));
          const icon = el('ha-icon');
          icon.setAttribute('icon',item.icon);
          icon.setAttribute('aria-hidden','true');
          button.append(icon,el('span',item.text));
          button.type = 'button';
          button.title = item.title;
          button.setAttribute('aria-label',item.title + '. Show details');
          button.addEventListener('click',() => this._more(item.entity));
          root.append(button);
        });
      }
    }
    _build() {
      this.shadowRoot.innerHTML = `<style>
        :host{display:block;color:var(--primary-text-color);container-type:inline-size}ha-card{padding:16px;overflow:hidden;background:var(--ha-card-background,var(--card-background-color));border-radius:var(--ha-card-border-radius,20px)}
        .title{margin:0;font-size:clamp(18px,5.5cqi,22px);font-weight:500;line-height:1.2;min-width:0}.sub{color:var(--secondary-text-color);font-size:13px;line-height:1.5;margin:6px 0 12px}
        .picker{display:flex;align-items:center;gap:8px;margin-bottom:14px}.picker label{flex:1;min-width:0}select,button{font:inherit;color:var(--primary-text-color);background:var(--secondary-background-color);border:1px solid var(--divider-color);border-radius:14px;min-height:44px}select{width:100%;padding:10px;cursor:pointer}button{cursor:pointer;padding:10px 12px;text-align:left}button:hover{background:var(--ha-color-fill-neutral-normal-resting,var(--secondary-background-color));border-color:var(--primary-color)}button:focus-visible,select:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}button:disabled{opacity:.45;cursor:wait}.auto{white-space:nowrap}.auto[aria-pressed=true]{color:var(--primary-color);border-color:var(--primary-color)}
        .status{font-size:12px;line-height:1.4;color:var(--secondary-text-color);margin:0 0 12px}.controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.controls>*{grid-column:1/-1}.controls>.half{grid-column:auto}@container (max-width:320px){.controls>.half{grid-column:1/-1}}.controls ha-card,.controls>*{--ha-card-border-color:transparent;--ha-card-background:color-mix(in srgb,var(--primary-text-color) 5%,transparent)}.chips{display:grid!important;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}.chips button{background:color-mix(in srgb,var(--primary-text-color) 5%,transparent);display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border-radius:20px;border-color:transparent;font-size:14px;min-width:0}.chips span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}.chips ha-icon{--mdc-icon-size:18px;color:var(--secondary-text-color)}.chips b{font-size:12px;font-weight:500;min-width:20px;line-height:20px;text-align:center;border-radius:10px;background:var(--state-light-active-color,var(--amber-color,#ffc107));color:#000}.empty{padding:24px 4px;line-height:1.6;color:var(--secondary-text-color)}.controls>*{display:block}.short-title{font-size:16px;font-weight:600;margin:20px 0 6px}.caption{font-size:12px;line-height:1.5;color:var(--secondary-text-color);margin:0 0 10px}.caption:empty{display:none}.short-title{margin-bottom:10px}.short-title:has(+.caption:not(:empty)){margin-bottom:6px}.suggestions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;min-height:84px}.suggestions button{font-size:12px;line-height:1.35;padding:10px 8px;display:flex;flex-direction:column;gap:7px;align-items:flex-start}.suggestions ha-icon,.suggestions ha-state-icon{color:var(--primary-color);--mdc-icon-size:22px}.room-link{margin-top:14px;width:100%;text-align:center;background:transparent}.message:empty{display:none}.message{min-height:16px;font-size:12px;margin-top:8px;color:var(--secondary-text-color)}
      .room-heading{display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:12px;row-gap:2px;align-items:center;margin-bottom:16px}.room-icon{grid-column:1;grid-row:1/3;width:44px;height:44px;border-radius:14px;display:grid;place-items:center;color:var(--primary-color);background:color-mix(in srgb,var(--primary-color) 14%,transparent)}.room-heading .title{grid-column:2;grid-row:1}.room-heading .sub{grid-column:2;grid-row:2;margin:0}.room-comfort{grid-column:3;grid-row:1}.room-carbon{grid-column:3;grid-row:2}.room-comfort .reading,.room-carbon .reading{min-height:20px}.room-readings{display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-left:auto;max-width:100%;color:var(--secondary-text-color);font-size:12px;font-variant-numeric:tabular-nums}.room-readings[hidden]{display:none}.room-readings .reading{display:inline-flex;align-items:center;gap:3px;font:inherit;color:inherit;background:transparent;border:0;border-radius:0;min-height:22px;padding:0;white-space:nowrap}.room-readings ha-icon{--mdc-icon-size:14px;width:14px;height:14px}.room-readings .reading.reading-warning,.room-readings .reading.reading-warning:hover{color:var(--warning-color,#ff9800);font-weight:650}.room-readings .reading.reading-high,.room-readings .reading.reading-high:hover{color:var(--error-color,#db4437);font-weight:650}.room-readings .reading:hover{color:var(--primary-text-color);text-decoration:underline}.room-readings .reading:focus-visible{outline:2px solid var(--primary-color);outline-offset:3px}.reading-separator{opacity:.55}
      </style><ha-card><div class="room-heading"><div class="room-icon"><ha-icon></ha-icon></div><h2 class="title"></h2><div class="room-readings room-comfort" role="group" aria-label="Room temperature and humidity" hidden></div><div class="sub"></div><div class="room-readings room-carbon" role="group" aria-label="Room CO₂ and windows" hidden></div></div><div class="picker"><label><select aria-label="Room selection"></select></label><button class="auto" aria-pressed="true">Auto</button></div><div class="status" role="status" aria-live="polite"></div><div class="controls"></div><div class="short-title">Useful now</div><p class="caption"></p><div class="suggestions"></div><button class="room-link">Browse rooms</button><div class="message" role="status"></div></ha-card>`;
      const q = s => this.shadowRoot.querySelector(s);
      this._title=q('.title'); this._readings=q('.room-carbon'); this._comfortReadings=q('.room-comfort'); this._sub=q('.sub'); this._select=q('select'); this._status=q('.status'); this._controls=q('.controls'); this._suggest=q('.suggestions'); this._message=q('.message');
      this._pin=el('button','Pin','auto');this._pin.setAttribute('aria-label','Pin room on this device');q('.picker').append(this._pin);
      this._pin.addEventListener('click',()=>{ if(this._currentRoom) this._saveRoom(this._currentRoom); });
      this._select.addEventListener('change',e => this._saveRoom(e.target.value));
      q('.auto').addEventListener('click',() => this._saveRoom(null));
      q('.room-link').addEventListener('click',() => this._navigate(this._config.rooms_path || '/home'));
    }
    _render() {
      if (!this._hass || !this._config || !this.isConnected) return;
      const h = this._hass, person = this._identity(), track = this._track(person), now = Date.now();
      if (!this._controls) this._build();
      const shortcutsOnly=this._config.mode==='shortcuts';
      if(!shortcutsOnly)this.style.display='block';
      for(const selector of ['.room-heading','.sub','.controls']) this.shadowRoot.querySelector(selector).style.display=shortcutsOnly?'none':'';
      this.shadowRoot.querySelector('.short-title').style.marginTop=shortcutsOnly?'0':'20px';
      // Without a room tracker the only way to a room is choosing one.
      const picker=this._config.show_room_picker ?? !track.sensors.length;
      this.shadowRoot.querySelector('.picker').style.display=!shortcutsOnly && picker?'flex':'none';
      this.shadowRoot.querySelector('.room-link').style.display=!shortcutsOnly && this._config.show_room_navigation?'block':'none';
      for(const selector of ['.short-title','.caption','.suggestions']) this.shadowRoot.querySelector(selector).style.display=this._config.show_suggestions===false || this._hasSuggestions===false?'none':'';
      this.shadowRoot.querySelector('.caption').textContent='';
      const rooms=this._rooms();
      if (this._manual && !h.areas?.[this._manual] && rooms.length) this._saveRoom(null);
      const manual=this._config.fixed_area || (picker?this._manual:null);
      const raw=this._config.require_home && person?.state!=='home'?null:track.raw;
      // The server knows how long the room signal has been steady. If it has already held for
      // the dwell time, don't make this page wait again (first load, or the app resuming from
      // the background, where the local timer was paused or reset).
      if(raw && raw!==this._stability.room && track.stableFor>=this._stability.dwell && this._stability.since>now-this._stability.dwell) {this._stability.candidate=raw;this._stability.since=now-this._stability.dwell;}
      const detected=this._stability.update(raw,now,manual,h.connected !== false);
      const resolved=this._resolveRoom(person,detected,manual), room=resolved.room, usingFallback=resolved.fallback, name=h.areas?.[room]?.name;
      this.shadowRoot.querySelector('.caption').textContent=[shortcutsOnly && name,usingFallback && 'Default shortcuts'].filter(Boolean).join(' · ');
      this._currentRoom=room;
      this._pin.disabled=!room; this._pin.textContent=this._manual?'Pinned':'Pin';this._pin.setAttribute('aria-pressed',String(!!this._manual));
      const displayName=person?.attributes.friendly_name || h.user?.name || 'Home';
      const awayView=usingFallback && resolved.away;
      const roomIcon=awayView?'mdi:home-export-outline':h.areas?.[room]?.icon || (room?'mdi:door-open':'mdi:map-marker-question-outline'), iconEl=this.shadowRoot.querySelector('.room-icon ha-icon');
      if(iconEl.getAttribute('icon')!==roomIcon)iconEl.setAttribute('icon',roomIcon);
      this._title.textContent = awayView ? (this._config.away_title || 'Away') : name || `Hello, ${displayName}`;
      const household=this._config.show_household===false ? [] : this._household(person);
      const othersHome=household.filter(p=>p.home);
      let company='';
      if(othersHome.length && !resolved.away) {
        const here=othersHome.filter(p=>p.room && p.room===name), elsewhere=othersHome.filter(p=>!(p.room && p.room===name));
        company=[here.length?`${this._names(here)} here too`:'',elsewhere.length?elsewhere.map(p=>p.room?`${p.name} in ${p.room}`:`${p.name} home`).join(', '):''].filter(Boolean).join(' · ');
      }
      this._sub.textContent = `${name || awayView?displayName:''}${usingFallback?resolved.away?'':' · Not found yet, your default room':this._config.fixed_area?' · Room for this display':manual?' · Pinned on this device':''}${company?' · '+company:''}`.replace(/^ · /,'');
      const listKey=rooms.map(a=>a.area_id+':'+a.name).join('|');
      if (listKey !== this._listKey) {
        this._listKey=listKey; this._select.replaceChildren(); const opt=el('option','Choose a room');opt.value='';this._select.append(opt);
        for (const a of rooms) { const o=el('option',a.name);o.value=a.area_id;this._select.append(o); }
      }
      if (this.shadowRoot.activeElement !== this._select) this._select.value=room || '';
      this.shadowRoot.querySelector('.auto').setAttribute('aria-pressed',String(!this._manual));
      let status = picker?'No room found yet. Choose one.':'No room found yet.';
      if (h.connected === false) status = 'Disconnected. These may be out of date.';
      else if(usingFallback) status=resolved.away?'':'';
      else if (this._config.fixed_area) status='';
      else if (manual) status = 'Pinned. Tap Auto to follow you again.';
      else if (track.ambiguous) status = 'Devices in different rooms. Keeping the last one.';
      else if (raw && raw !== room) status = `Checking ${h.areas[raw].name}…`;
      else if (room && !raw) status = 'Signal lost. Keeping the last room.';
      else if (room) status = `Automatic${this._config.stabilize_room===false?'':` · waits ${this._stability.dwell/1000}s before switching`}${this._config.pause_on_interaction===false?'':' · pauses while you use controls'}`;
      else if (!person) status = 'Your login has no person yet. Link one in Settings → People.';
      else if (!track.sensors.length) status = 'Choose your room. To follow you by itself, this card needs Bermuda.';
      this._status.textContent=status;
      this._status.style.display=!status || shortcutsOnly || (usingFallback && !this._config.show_tracking_details) || (room && raw===room && !manual && !this._config.show_tracking_details)?'none':'';
      const configured=this._config.rooms?.[room];
      this._renderReadings(usingFallback || shortcutsOnly ? null : this._roomReadings(room));
      let cards=awayView && this._config.away_rooms!==false ? this._roomLinks() : usingFallback && this._config.fallback_cards ? this._config.fallback_cards : (configured?.cards?.length?configured.cards:null) || (room && this._config.auto_area_controls!==false ? this._autoCards(room) : []);
      for(const rule of this._config.card_rules || []) {
        if (matchesRule(rule,h,person,room)) cards=rule.replace ? [...(rule.cards || [])] : [...cards,...(rule.cards || [])];
      }
      if(this._config.hide_unavailable)cards=cards.filter(c=>!c.entity || stateOK(h.states[c.entity]));
      const groupTitle=awayView?null:usingFallback?this._config.fallback_title:configured?.title;
      if(groupTitle)cards=[{type:'heading',heading:groupTitle,heading_style:'subtitle'},...cards];
      if(usingFallback && resolved.away && this._config.show_still_on!==false) {
        const stillOn=this._stillOn(), limit=Math.max(1,Number(this._config.still_on_limit) || 8);
        const unsure=household.filter(p=>!p.known);
        const things=n=>`${n} thing${n===1?'':'s'} on`;
        if(othersHome.length) {
          // Someone else is home: what's on is theirs, so report it without offering to switch it off.
          cards=[{type:'heading',heading:`${this._names(othersHome)} ${othersHome.length===1?'is':'are'} home${stillOn.length?' · '+things(stillOn.length):''}`,heading_style:'subtitle',icon:'mdi:account-group-outline'},...cards];
        } else if(stillOn.length) {
          const heading={type:'heading',heading:'Still on at home',heading_style:'subtitle',icon:'mdi:home-lightning-bolt-outline'};
          if(this._config.show_all_off!==false) heading.badges=[{type:'button',icon:'mdi:power',text:'All off',tap_action:{action:'perform-action',perform_action:'homeassistant.turn_off',target:{entity_id:stillOn},confirmation:{text:`Turn off ${things(stillOn.length).replace(' on','')} at home?${unsure.length?` ${this._names(unsure)}'s location is unknown.`:''}`}}}];
          const tiles=stillOn.slice(0,limit).map(entity=>({type:'tile',entity,tap_action:{action:'toggle'},vertical:false,half:true}));
          if(stillOn.length>limit) tiles.push({type:'markdown',text_only:true,content:`…and ${stillOn.length-limit} more`});
          cards=[heading,...tiles,...cards];
        } else {
          cards=[{type:'heading',heading:"Everything's off at home",heading_style:'subtitle',icon:'mdi:lightbulb-off-outline'},...cards];
        }
        if(unsure.length && !othersHome.length) cards.splice(1,0,{type:'markdown',text_only:true,content:`<small>Can't tell if ${this._names(unsure)} ${unsure.length===1?'is':'are'} home.</small>`});
      }
      if(shortcutsOnly)cards=[];
      const uiKey=JSON.stringify([room,cards]);
      if (uiKey !== this._uiKey) {
        this._uiKey=uiKey; this._children=[]; this._controls.replaceChildren();
        if (!cards.length) { if(room && !shortcutsOnly) this._controls.append(el('div','Nothing to control in this room yet.','empty')); }
        else {
          this._controls.append(el('div','Loading controls…','empty'));
          const version=uiKey;
          Promise.resolve().then(()=>window.loadCardHelpers()).then(helpers=> {
            if (this._uiKey !== version || !this.isConnected) return;
            this._children=cards.map(c=> {if(c.chips)return this._chips(c.chips);const {half,...config}=c;const card=helpers.createCardElement(config);card.hass=this._hass;if(half)card.className='half';return card;});
            this._controls.replaceChildren(...this._children);
          }).catch(()=> { if(this._uiKey===version) { const b=el('button','Open room controls');b.addEventListener('click',()=>this._navigate(this._roomPath(room)));this._controls.replaceChildren(b); } });
        }
      }
      for (const c of this._children) c.hass=h;
      // Refresh when a condition changes; keep button positions steady during interaction.
      const comfortKey=this._comfortSuggestions(room,usingFallback).map(c=>c.id+':'+c.name).join('|');
      const shortcuts = this._roomShortcuts(room,usingFallback);
      const shortcutStates = JSON.stringify(shortcuts.map(shortcut => {
        const state = h.states[shortcut.entity];
        return [shortcut.id,state?.state,state?.attributes.brightness];
      }));
      const suggestContext=`${room}:${usingFallback}`,suggestKey=`${suggestContext}:${this._clock()}:${comfortKey}:${shortcutStates}`;
      if (suggestKey !== this._suggestKey && (this._suggestRoom !== suggestContext || this._suggestKey === '' || now-this._stability.touched >= this._stability.interaction)) {
        this._suggestRoom=suggestContext;
        this._suggestKey=suggestKey; this._suggest.replaceChildren();
        const choices=this._suggestions(room,usingFallback);
        this._hasSuggestions=choices.length>0;
        for(const selector of ['.short-title','.caption','.suggestions']) this.shadowRoot.querySelector(selector).style.display=this._config.show_suggestions===false || !this._hasSuggestions?'none':'';
        for (const c of choices) {const b=el('button');let icon;if(!c.icon && h.states[c.entity]){icon=el('ha-state-icon');icon.hass=h;icon.stateObj=h.states[c.entity];}else{icon=el('ha-icon');icon.setAttribute('icon',c.icon || 'mdi:gesture-tap-button');}b.append(icon,el('span',c.name));b.title=c.context_reason || (c.learned?'Used on several days around this time on this device':'Suggested for this time');b.addEventListener('click',()=>this._run(c,room));this._suggest.append(b);}
        if (!choices.length) {for(const selector of ['.short-title','.caption','.suggestions']) this.shadowRoot.querySelector(selector).style.display='none';}
      }
      if(shortcutsOnly)this._hideEmpty(room);
    }
    // Nothing to offer: take no space on the dashboard, but stay reachable while editing it.
    _hideEmpty(room) {
      const empty=!this._hasSuggestions || this._config.show_suggestions===false, hide=empty && !this.preview;
      if(empty && this.preview && !hide) {const caption=this.shadowRoot.querySelector('.caption');caption.style.display='';caption.textContent=`Personal Shortcuts: none for this room yet. Choose some in the settings.`;}
      if(this.hidden===hide)return;
      this.hidden=hide;this.style.display=hide?'none':'block';
      this.dispatchEvent(new CustomEvent('card-visibility-changed',{detail:{value:!hide},bubbles:true,composed:true}));
    }
  }
  class PersonalRoomEditor extends HTMLElement {
    constructor() {super();this.attachShadow({mode:'open'});this._forms=[];this._open=new Set();}
    // Home Assistant hands every change straight back through setConfig. When
    // it is the config this editor just sent, keep the form as it is: rebuilding
    // it would scroll to the top and drop focus on every keystroke or click.
    setConfig(config) {this._config=config;if(this._emitted!==undefined && JSON.stringify(config)===this._emitted)return;this._render();}
    set hass(hass) {const first=!this._hass;this._hass=hass;for(const part of [...this._forms,this._cardsEditor,this._preview])if(part)part.hass=hass;if(first)this._render();}
    set lovelace(value) {this._lovelace=value;if(this._cardsEditor)this._cardsEditor.lovelace=value;}
    get _shortcutsOnly() {return this._config.type==='custom:personal-shortcuts-card';}
    // Only what differs from the default ends up in the config.
    _save(values,defaults={}) {
      const next={...this._config};
      for(const [key,value] of Object.entries(values)) {
        const empty=value===undefined || value===null || value==='' || (Array.isArray(value) && !value.length);
        if(empty || value===defaults[key])delete next[key];else next[key]=value;
      }
      this._write(next);
    }
    _saveRoom(area,values) {
      const room={...this._config.rooms?.[area]};
      for(const [key,value] of Object.entries(values)) {if(value===undefined)delete room[key];else room[key]=value;}
      const rooms={...this._config.rooms,[area]:room};
      if(!Object.keys(room).length)delete rooms[area];
      const next={...this._config,rooms};if(!Object.keys(rooms).length)delete next.rooms;
      this._write(next);
    }
    _write(next) {
      this._config=next;this._emitted=JSON.stringify(next);
      if(this._preview)this._preview.setConfig(this._previewConfig());
      this.dispatchEvent(new CustomEvent('config-changed',{detail:{config:next},bubbles:true,composed:true}));
    }
    _form(schema,data,labels,save,helpers={}) {
      const form=document.createElement('ha-form');
      form.hass=this._hass;form.schema=schema;form.data=data;
      form.computeLabel=field=>labels[field.name] || field.title || field.name;
      form.computeHelper=field=>helpers[field.name];
      form.addEventListener('value-changed',event=>{const value=event.detail.value;if(!value || typeof value!=='object')return;event.stopPropagation();form.data=value;save(value);});
      this._forms.push(form);return form;
    }
    _section(title,key,...content) {
      const box=el('details'),head=el('summary',title);box.open=this._open.has(key);
      box.addEventListener('toggle',()=>{if(box.open)this._open.add(key);else this._open.delete(key);});
      box.append(head,...content);return box;
    }
    _previewConfig() {return {...this._config,type:'custom:personal-room-card',fixed_area:this._room,show_suggestions:true};}
    _render() {
      if(!this._config || !this._hass)return;
      this._forms=[];this._cardsEditor=null;this._preview=null;
      this.shadowRoot.innerHTML='<style>:host{display:block;color:var(--primary-text-color)}.settings{display:grid;gap:12px}h3{margin:12px 0 0;font-size:16px;font-weight:500}p{margin:0;font-size:13px;color:var(--secondary-text-color);line-height:1.5}details{border:1px solid var(--divider-color);border-radius:12px;padding:0 12px}details[open]{padding-bottom:12px}summary{cursor:pointer;padding:14px 0;font-weight:500;font-size:14px}summary:focus-visible{outline:2px solid var(--primary-color);border-radius:8px}details>*+*{margin-top:8px}button{font:inherit;font-size:14px;color:var(--primary-color);background:none;border:0;padding:8px 0;cursor:pointer;justify-self:start}</style>';
      const panel=el('div',undefined,'settings');
      panel.append(this._basics());
      panel.append(el('h3','Rooms'),el('p',this._shortcutsOnly?'A room offers its own scenes and scripts until you choose shortcuts.':'Rooms fill themselves. Pick one to change it.'));
      const host=el('div',undefined,'settings');panel.append(this._roomPicker(host),host);
      this._renderRoom(host);
      if(!this._shortcutsOnly)panel.append(this._away());
      panel.append(this._switching(),this._more());
      this.shadowRoot.append(panel);
    }
    _basics() {
      const c=this._config;
      return this._form(
        [{name:'fallback_area',selector:{area:{}}},{name:'fixed_area',selector:{area:{}}}],
        {fallback_area:c.fallback_area || undefined,fixed_area:c.fixed_area || undefined},
        {fallback_area:'Default room',fixed_area:'Always show this room'},
        v=>this._save({fallback_area:v.fallback_area,fixed_area:v.fixed_area}),
        {fallback_area:'Until you are found in a room.',fixed_area:'For a tablet on the wall. Leave empty to follow you.'});
    }
    _roomPicker(host) {
      const options=Object.values(this._hass.areas || {}).sort((a,b)=>a.name.localeCompare(b.name)).map(a=>({value:a.area_id,label:a.name}));
      if(!this._shortcutsOnly)options.push({value:'__fallback__',label:'No room found'});
      if(!options.some(o=>o.value===this._room))this._room=undefined;
      return this._form([{name:'room',selector:{select:{mode:'dropdown',options}}}],{room:this._room},{room:'Room'},v=>{
        this._room=v.room || undefined;this._forms=this._forms.filter(form=>!host.contains(form));this._cardsEditor=null;this._preview=null;this._renderRoom(host);
      });
    }
    _renderRoom(host) {
      host.replaceChildren();
      const area=this._room;if(!area)return;
      const fallback=area==='__fallback__', room=this._config.rooms?.[area] || {};
      host.append(this._shortcuts(fallback?this._config.fallback_shortcuts:room.shortcuts,list=>fallback?this._save({fallback_shortcuts:list}):this._saveRoom(area,{shortcuts:list})));
      if(!fallback)host.append(this._section('Heating and fan tips','tips',this._tips(area)));
      if(!this._shortcutsOnly) {
        if(!fallback)host.append(this._section('Sensors','sensors',this._sensors(area)));
        const cards=el('div');cards.append(el('p','Loading…'));
        host.append(this._section('Own cards','cards',el('p',fallback?'Shown instead of a room.':'These replace the automatic controls.'),cards));
        this._mountCards(cards,area);
        if(!fallback) {
          const preview=document.createElement('personal-room-card');preview.preview=true;preview.setConfig(this._previewConfig());preview.hass=this._hass;
          this._preview=preview;host.append(preview);
        }
      }
      if(!fallback && this._config.rooms?.[area]) {
        const reset=el('button','Reset this room');reset.type='button';
        reset.addEventListener('click',()=>{if(!window.confirm('Remove your settings for this room?'))return;const rooms={...this._config.rooms};delete rooms[area];this._save({rooms:Object.keys(rooms).length?rooms:undefined});this._renderRoom(host);});
        host.append(reset);
      }
    }
    _shortcuts(list,save) {
      const kept=[...(list || [])];
      return this._form(
        [{name:'entities',selector:{entity:{multiple:true,domain:SHORTCUT_DOMAINS}}}],
        {entities:[...new Set(kept.map(s=>s.entity).filter(Boolean))]},{entities:'Shortcuts'},
        v=>{
          const ids=(v.entities || []).filter(Boolean);
          // Keep shortcuts written in YAML, with their own name, action and data.
          const old=kept.filter(s=>!s.entity || ids.includes(s.entity));
          const next=[...old,...ids.filter(id=>!old.some(s=>s.entity===id)).map(id=>({id,entity:id}))];
          kept.splice(0,kept.length,...next);save(next.length?next:undefined);
        },{entities:'One tap: runs a scene or script, or turns something on or off.'});
    }
    _sensors(area) {
      const readings=this._config.rooms?.[area]?.readings || {};
      const labels={carbon_dioxide_warning:'CO₂ turns amber at',carbon_dioxide_high:'CO₂ turns red at'};
      for(const slot of ROOM_READING_SLOTS)labels[slot.name]=slot.label;
      return this._form(
        [...ROOM_READING_SLOTS.map(slot=>({name:slot.name,selector:{entity:{domain:slot.domain,device_class:slot.deviceClass,multiple:slot.name==='window'}}})),
          ...['carbon_dioxide_warning','carbon_dioxide_high'].map(name=>({name,selector:{number:{min:400,max:10000,step:50,mode:'box',unit_of_measurement:'ppm'}}}))],
        {carbon_dioxide_warning:1000,carbon_dioxide_high:2000,...readings,window:readingEntities(readings.window)},labels,
        v=>{
          const next={};
          for(const [key,value] of Object.entries(v)) {
            const unset=value===undefined || value===null || value==='' || (Array.isArray(value) && !value.length);
            if(!unset && value!=={carbon_dioxide_warning:1000,carbon_dioxide_high:2000}[key])next[key]=value;
          }
          this._saveRoom(area,{readings:Object.keys(next).length?next:undefined});
        },{temperature:'Empty: found by itself.'});
    }
    _tips(area) {
      const unit=this._hass.config?.unit_system?.temperature || '°C', base=comfortDefaults(unit);
      const number={number:{min:unit==='°F'?40:5,max:unit==='°F'?95:35,step:unit==='°F'?1:0.5,mode:'box',unit_of_measurement:unit}};
      const rest=[{name:'cold_below',selector:number},{name:'target_temperature',selector:number},{name:'warm_above',selector:number},
        {name:'heater_entity',selector:{entity:{domain:'climate'}}},{name:'fan_entity',selector:{entity:{domain:'fan'}}},{name:'temperature_entity',selector:{entity:{domain:'sensor',device_class:'temperature'}}},{name:'window_entity',selector:{entity:{domain:'binary_sensor'}}},{name:'allow_home_fallback',selector:{boolean:{}}}];
      // Only the switch until it is on: the rest means nothing while it is off.
      const box=el('div');
      const draw=()=>{
        const saved=this._config.temperature_suggestions?.[area] || {}, on=!!saved.enabled;
        box.replaceChildren(this._form(
          [{name:'enabled',selector:{boolean:{}}},...(on?rest:[])],
          {enabled:false,allow_home_fallback:false,...base,...saved},
          {enabled:'Offer heating or a fan when needed',cold_below:'Offer heating below',target_temperature:'Heat to',warm_above:'Offer the fan above',heater_entity:'Heater',fan_entity:'Fan',temperature_entity:'Temperature sensor',window_entity:'Window sensor',allow_home_fallback:'Also when this is the default room'},
          v=>{this._save({temperature_suggestions:{...this._config.temperature_suggestions,[area]:v}});if(!!v.enabled!==on)draw();},
          {enabled:'Nothing runs by itself.',heater_entity:'Empty: the one in this room.'}));
      };
      draw();return box;
    }
    async _mountCards(host,area) {
      const fallback=area==='__fallback__';
      const read=()=>fallback?{cards:this._config.fallback_cards,title:this._config.fallback_title}:this._config.rooms?.[area] || {};
      try {
        const helpers=await window.loadCardHelpers();
        helpers.createCardElement({type:'vertical-stack',cards:[]});
        await customElements.whenDefined('hui-vertical-stack-card');
        const editor=await customElements.get('hui-vertical-stack-card').getConfigElement();
        if(this._room!==area || !host.isConnected)return;
        const {cards,title}=read();
        editor.hass=this._hass;editor.lovelace=this._lovelace || {views:[]};
        editor.setConfig({type:'vertical-stack',cards:cards || [],...(title?{title}:{})});
        editor.addEventListener('config-changed',event=>{
          event.stopPropagation();const stack=event.detail.config;if(!Array.isArray(stack?.cards))return;
          const list=stack.cards.length?stack.cards:undefined, heading=stack.title || undefined;
          editor.setConfig(stack);
          if(fallback)this._save({fallback_cards:list,fallback_title:heading});else this._saveRoom(area,{cards:list,title:heading});
        });
        this._cardsEditor=editor;host.replaceChildren(editor);
      } catch {host.replaceChildren(el('p','Could not open the card editor. Your cards are safe.'));}
    }
    _away() {
      const c=this._config, defaults={show_household:true,show_still_on:true,show_all_off:true,away_rooms:true,still_on_limit:8};
      return this._section('While you are away','away',this._form(
        [...['show_still_on','show_all_off','away_rooms','show_household'].map(name=>({name,selector:{boolean:{}}})),
          {name:'still_on_limit',selector:{number:{min:1,max:30,step:1,mode:'box'}}},
          {name:'still_on_exclude',selector:{entity:{domain:['light','fan','media_player','climate'],multiple:true}}},
          {name:'household_exclude',selector:{entity:{domain:'person',multiple:true}}},{name:'away_title',selector:{text:{}}}],
        {...defaults,...Object.fromEntries(Object.keys(defaults).filter(key=>c[key]!==undefined).map(key=>[key,c[key]])),still_on_exclude:c.still_on_exclude || [],household_exclude:c.household_exclude || [],away_title:c.away_title || ''},
        {show_still_on:'Show what is still on',show_all_off:'All off button',away_rooms:'List the rooms',show_household:'Show who else is home',still_on_limit:'Show at most',still_on_exclude:'Never list as still on',household_exclude:'Not in the household',away_title:'Title'},
        v=>this._save(v,defaults),
        {show_all_off:'Only when nobody else is home.',household_exclude:'For example a tablet’s login.'}));
    }
    _switching() {
      const c=this._config, shared=this._shortcutsOnly;
      const defaults={room_switch_delay:30,room_loss_grace:90,interaction_hold:20}, off={room_switch_delay:'stabilize_room',room_loss_grace:'hold_last_room',interaction_hold:'pause_on_interaction'}, max={room_switch_delay:300,room_loss_grace:600,interaction_hold:120};
      const seconds=name=>({name,selector:{number:{min:0,max:max[name],step:1,mode:'box',unit_of_measurement:'s'}}});
      return this._section('Switching rooms','switching',this._form(
        [...(shared?[{name:'follow_room_timing',selector:{boolean:{}}}]:[]),...Object.keys(defaults).map(seconds),{name:'require_home',selector:{boolean:{}}}],
        {...(shared?{follow_room_timing:c.follow_room_timing!==false}:{}),...Object.fromEntries(Object.keys(defaults).map(key=>[key,c[off[key]]===false?0:timingSeconds(c[key],defaults[key],max[key])])),require_home:!!c.require_home},
        {follow_room_timing:'Same as the room card',room_switch_delay:'Switch after',room_loss_grace:'Keep the last room for',interaction_hold:'Wait after a tap',require_home:'Only while you are home'},
        // 0 seconds is off, so the older on/off options are no longer needed.
        v=>this._save({...v,stabilize_room:undefined,hold_last_room:undefined,pause_on_interaction:undefined},{...defaults,follow_room_timing:true,require_home:false}),
        {room_switch_delay:'Raise this if the card jumps between rooms.',room_loss_grace:'When your signal drops.'}));
    }
    _more() {
      const c=this._config, own=this._shortcutsOnly, defaults={show_suggestions:true,learn_shortcuts:true,hide_unavailable:false,show_tracking_details:false,show_room_navigation:false,auto_area_controls:true,auto_readings:true};
      const names=own?['learn_shortcuts']:['show_suggestions','learn_shortcuts','hide_unavailable','auto_area_controls','auto_readings','show_room_navigation','show_tracking_details'];
      const picker=c.show_room_picker===undefined?'auto':c.show_room_picker?'on':'off';
      return this._section('More','more',this._form(
        [...names.map(name=>({name,selector:{boolean:{}}})),...(own?[]:[{name:'picker',selector:{select:{mode:'dropdown',options:[{value:'auto',label:'When you have no tracker'},{value:'on',label:'Always'},{value:'off',label:'Never'}]}}}])],
        {...Object.fromEntries(names.map(name=>[name,c[name]===undefined?defaults[name]:!!c[name]])),...(own?{}:{picker})},
        {show_suggestions:'Shortcuts',learn_shortcuts:'Learn which shortcuts you use when',hide_unavailable:'Hide what is unavailable',auto_area_controls:'Fill rooms by itself',auto_readings:'Find room sensors by itself',show_room_navigation:'Browse rooms button',show_tracking_details:'Tracking details',picker:'Room menu'},
        ({picker:choice,...v})=>this._save({...v,...(own?{}:{show_room_picker:choice==='on'?true:choice==='off'?false:undefined})},defaults),
        {learn_shortcuts:'Stays on this device.'}),
        el('p','Rules per person (card_rules) are set in YAML.'));
    }
  }
  if (!customElements.get('personal-room-card-editor')) customElements.define('personal-room-card-editor',PersonalRoomEditor);
  const KINDS=['Phone','Watch','Laptop','Tablet','Headphones','Headset'];
  /** A short label and icon from what the device is: "Phone" with a phone icon, not "Pixel 9a". */
  const deviceKind=device=>{
    const text=`${device.name_by_user || ''} ${device.name || ''} ${device.model || ''}`.toLowerCase();
    if(device.name_by_user) return {label:device.name_by_user,icon:'mdi:battery'};
    if(/watch|sm-r|sm-l/.test(text)) return {label:'Watch',icon:'mdi:watch'};
    if(/ipad|\btab\b|tablet/.test(text)) return {label:'Tablet',icon:'mdi:tablet'};
    if(/macbook|laptop|book|thinkpad|surface|mac(?:book)?pro/.test(text)) return {label:'Laptop',icon:'mdi:laptop'};
    if(/quest|vision pro/.test(text)) return {label:'Headset',icon:'mdi:virtual-reality'};
    if(/buds|airpods|headphone/.test(text)) return {label:'Headphones',icon:'mdi:headphones'};
    if(/pixel|iphone|galaxy|phone|sm-[asgf]\d|oneplus|fairphone|nothing/.test(text)) return {label:'Phone',icon:'mdi:cellphone'};
    return {label:device.name || 'Battery',icon:'mdi:battery'};
  };
  const signedIn=h=>h.user?.id?Object.values(h.states).find(s=>s.entity_id.startsWith('person.') && s.attributes.user_id===h.user.id):undefined;
  /** Everything the signed-in person's own devices report. */
  const ownStates=(h,person)=>{
    const devices=new Set((person?.attributes.device_trackers || []).map(id=>h.entities?.[id]?.device_id).filter(Boolean));
    // Your other companion-app devices (laptop, tablet) are rarely trackers of your person, because a tablet left at home
    // would keep you "home". They are named after you by the app ("Alex's iPad"), so find those too.
    const names=[person?.attributes.friendly_name,h.user?.name].filter(n=>n && n.length>1).map(n=>n.toLowerCase());
    for(const entry of Object.values(h.entities || {})) {
      if(entry.platform!=='mobile_app' || !entry.device_id || !entry.entity_id.startsWith('device_tracker.')) continue;
      const name=(h.devices?.[entry.device_id]?.name_by_user || h.devices?.[entry.device_id]?.name || '').toLowerCase().replace(/[’`]/g,"'");
      if(names.some(n=>name.startsWith(n+"'s ") || name.startsWith(n+"s' ") || name.endsWith(' '+n))) devices.add(entry.device_id);
    }
    return Object.values(h.states).filter(s=>devices.has(h.entities?.[s.entity_id]?.device_id));
  };
  const ownBatteries=(h,idsOnly=false)=>{
    const own=ownStates(h,signedIn(h)), list=own.filter(s=>s.entity_id.startsWith('sensor.') && s.attributes.device_class==='battery');
    if(idsOnly)return list.map(s=>s.entity_id);
    return list.filter(stateOK).map(s=>{
      const id=h.entities[s.entity_id].device_id, state=chargeState(h,own,id)?.state?.toLowerCase();
      return {entity:s.entity_id,charging:['charging','full','charged'].includes(state),...deviceKind(h.devices?.[id] || {})};
    });
  };
  const chargeState=(h,own,deviceId)=>own.find(x=>h.entities?.[x.entity_id]?.device_id===deviceId && (h.entities?.[x.entity_id]?.translation_key==='battery_state' || /battery_state(?:_\d+)?$/.test(x.entity_id)));
  // Shared with the other cards in this bundle.
  window.personalCards={el,signedIn,ownBatteries};
  class PersonalStatusPills extends HTMLElement {
    constructor() {super();this.attachShadow({mode:'open'});}
    static getStubConfig() {return {};}
    static getConfigForm() {
      return {
        schema:[{name:'hide',selector:{entity:{multiple:true,domain:'sensor',device_class:'battery'}}},{name:'hide_alarm',selector:{boolean:{}}}],
        computeLabel:field=>({hide:'Leave out',hide_alarm:'Hide the next alarm'})[field.name],
        computeHelper:field=>field.name==='hide'?'Your devices show by themselves.':undefined
      };
    }
    setConfig(config) {this._config=config;this._key='';this._render();}
    set hass(hass) {this._hass=hass;this._render();}
    getCardSize() {return 1;}
    getGridOptions() {return {columns:12,rows:'auto'};}
    connectedCallback() {clearInterval(this._timer);this._timer=setInterval(()=>this._render(),60000);this._render();}
    disconnectedCallback() {clearInterval(this._timer);}
    _render() {
      if(!this._config || !this._hass || !this.isConnected) return;
      const h=this._hass;
      const person=h.user?.id?Object.values(h.states).find(s=>s.entity_id.startsWith('person.') && s.attributes.user_id===h.user.id):undefined;
      const profile=this._config.profiles?.[person?.entity_id] || {};
      const own=ownStates(h,person);
      const stale=s=>!stateOK(s) && Date.now()-Date.parse(s.last_changed)>86400000;
      const specs=profile.devices ? profile.devices.map(spec=>spec.label ? spec : {...deviceKind(h.devices?.[h.entities?.[spec.entity]?.device_id] || {}),...spec,label:deviceKind(h.devices?.[h.entities?.[spec.entity]?.device_id] || {}).label}) : own.filter(s=>s.entity_id.startsWith('sensor.') && s.attributes.device_class==='battery' && !stale(s) && !this._config.hide?.includes(s.entity_id)).map(s=>{
        const deviceId=h.entities[s.entity_id].device_id;
        const charging=chargeState(h,own,deviceId);
        const device=h.devices?.[deviceId] || {};
        return {entity:s.entity_id,state_entity:charging?.entity_id,...deviceKind(device)};
      }).sort((a,b)=>KINDS.indexOf(a.label)-KINDS.indexOf(b.label));
      const items=specs.map(spec=>{
        const s=h.states[spec.entity], charge=h.states[spec.state_entity]?.state?.toLowerCase().replaceAll(' ','_');
        const full=charge==='full' || charge==='charged', charging=charge==='charging';
        const text=stateOK(s) ? `${spec.label} ${s.state}%${full?' · charged':charging?' · charging':''}` : `${spec.label} unavailable`;
        return {entity:spec.entity,text,icon:charging?'mdi:battery-charging':spec.icon || 'mdi:battery',highlight:full || charging,title:stateOK(s) ? `${spec.label}: ${s.state}%. ${full?'Fully charged':charging?'Charging':charge==='not_charging'?'Not charging':charge==='discharging'?'On battery':'Charging status unknown'}` : 'This device is not reporting its battery.'};
      });
      const alarmId=profile.alarm_entity || own.find(s=>h.entities?.[s.entity_id]?.translation_key==='next_alarm' || /_next_alarm$/.test(s.entity_id))?.entity_id;
      if(alarmId && !this._config.hide_alarm) {
        const alarm=h.states[alarmId], timestamp=Date.parse(alarm?.state), future=Number.isFinite(timestamp) && timestamp>Date.now();
        let text='Alarm not reporting',title='The phone has not reported its next alarm.';
        // The Android app reports next_alarm as unavailable when no alarm is set. If the same
        // phone reported anything else in the last 2 hours, it is online: read that as "no alarm".
        const alarmDevice=h.entities?.[alarmId]?.device_id;
        const phoneOnline=!!alarmDevice && own.some(x=>x.entity_id!==alarmId && h.entities?.[x.entity_id]?.device_id===alarmDevice && stateOK(x) && Date.now()-Date.parse(x.last_updated)<2*3600000);
        if(alarm?.state==='unavailable' && phoneOnline) {text='No alarm set';title='Your phone is online and has no upcoming alarm.';}
        if(future) {
          const locale=h.locale?.language || h.language || 'en-GB', zone=h.config?.time_zone;
          // Within the next day the time says enough; the weekday only when it's further off.
          const soon=timestamp-Date.now()<20*3600000;
          const fmt=new Intl.DateTimeFormat(locale,{timeZone:zone,weekday:'short',hour:'numeric',minute:'2-digit'});
          const short=soon?new Intl.DateTimeFormat(locale,{timeZone:zone,hour:'numeric',minute:'2-digit'}):fmt;
          text=`Alarm ${short.format(new Date(timestamp))}`;title=`Next alarm: ${fmt.format(new Date(timestamp))}`;
        } else if(Number.isFinite(timestamp)) {text='Alarm needs refresh';title='This alarm time has passed. Open the phone app to refresh.';}
        items.push({entity:alarmId,text,icon:future?'mdi:alarm-check':'mdi:alarm',highlight:future,title});
      }
      const key=JSON.stringify([h.user?.id,items,!!this.preview]);if(key===this._key)return;this._key=key;
      // Nothing to show: take no space, but stay reachable while editing the dashboard.
      const hide=!items.length && !this.preview;
      if(this.hidden!==hide) {this.hidden=hide;this.style.display=hide?'none':'';this.dispatchEvent(new CustomEvent('card-visibility-changed',{detail:{value:!hide},bubbles:true,composed:true}));}
      this.shadowRoot.innerHTML=`<style>:host{display:block}.pills{display:flex;gap:8px;justify-content:safe center;overflow-x:auto;scrollbar-width:none;padding:2px 0 8px}.pills::-webkit-scrollbar{display:none}button{flex:none;white-space:nowrap;display:inline-flex;align-items:center;gap:7px;border-radius:999px;padding:7px 11px;min-height:36px;border:1px solid var(--divider-color);background:var(--ha-card-background,var(--card-background-color));color:var(--primary-text-color);font:inherit;font-size:12px;cursor:pointer;backdrop-filter:blur(12px)}button:focus-visible{outline:2px solid var(--primary-color);outline-offset:2px}ha-icon{--mdc-icon-size:18px}.ready ha-icon{color:var(--primary-color)}</style>`;
      const row=el('div',undefined,'pills');row.setAttribute('aria-label','Your devices and alarm');
      for(const item of items) {const b=el('button',undefined,item.highlight?'ready':'');b.title=item.title;const icon=el('ha-icon');icon.setAttribute('icon',item.icon);b.append(icon,el('span',item.text));b.addEventListener('click',()=>{if(h.states[item.entity]) this.dispatchEvent(new CustomEvent('hass-more-info',{detail:{entityId:item.entity},bubbles:true,composed:true}));});row.append(b);}
      if(!items.length)row.append(el('span',person?'No devices yet. Sign in to the Home Assistant app on your phone.':'Your login has no person yet. Link one in Settings → People.'));
      this.shadowRoot.append(row);
    }
  }
  if (!customElements.get('personal-status-pills')) customElements.define('personal-status-pills',PersonalStatusPills);
  class PersonalShortcutsCard extends PersonalRoomCard {
    setConfig(config) {super.setConfig({...config,mode:'shortcuts'});}
    static getStubConfig() {return {...super.getStubConfig(),type:'custom:personal-shortcuts-card'};}
    getCardSize() {return 3;}
  }
  if (!customElements.get('personal-shortcuts-card')) customElements.define('personal-shortcuts-card',PersonalShortcutsCard);
  if (!customElements.get('personal-room-card')) customElements.define('personal-room-card',PersonalRoomCard);
  window.customCards=window.customCards || [];
  for (const card of [
    {type:'personal-shortcuts-card',name:'Personal Shortcuts',description:'Your shortcuts for this room and time of day.'},
    {type:'personal-status-pills',name:'Personal Status Pills',description:'Your phone, watch and laptop batteries, and your next alarm.'},
    {type:'personal-room-card',name:'Personal Room',description:'The room you are in. Away: what is still on at home.'}
  ]) if (!window.customCards.some(c => c.type === card.type)) window.customCards.push(card);
})();

/* Personal commute card: server-side NS entities; no API credentials in the browser. */
const pcEscape = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pcNumber = (v, fallback) => v !== '' && v != null && Number.isFinite(Number(v)) ? Number(v) : fallback;
function pcPerson(hass, preview) {
  if (preview) return preview;
  return Object.values(hass.states).find(s => s.entity_id.startsWith('person.') && s.attributes.user_id === hass.user?.id)?.entity_id;
}
function pcKey(user, storage) { return `personal-commute:${location.origin}:${storage || 'home'}:${user || 'anonymous'}`; }
function pcCandidates(hass, entity, nextEntity, now, travel, buffer) {
  const source = hass.states[entity], next = hass.states[nextEntity];
  const freshAt = Date.parse(source?.last_reported || source?.last_updated || '');
  const stale = !source || ['unknown','unavailable'].includes(source.state) || !Number.isFinite(freshAt) || now - freshAt > 15 * 60000;
  const attrs = source?.attributes || {};
  const rows = [{entity, value:source?.state, first:true, cancelled:attrs.going === false || attrs.status === 'cancelled'}, {entity:nextEntity, value:next?.state, first:false, cancelled:false}]
    .map(r => ({...r, timestamp: Date.parse(r.value || '')}))
    .filter(r => Number.isFinite(r.timestamp) && r.timestamp >= now)
    .sort((a,b) => a.timestamp-b.timestamp)
    .filter((r,i,a) => !i || r.timestamp !== a[i-1].timestamp)
    .map(r => ({...r, leaveAt:r.timestamp-(travel+buffer)*60000, reachable:r.timestamp-(travel+buffer)*60000 >= now}));
  return {stale, source, attrs, rows, chosen: stale ? null : rows.find(r => !r.cancelled && r.reachable)};
}
function pcAtWork(hass, personId, zoneId, now) {
  const person=hass.states[personId], zone=hass.states[zoneId];
  if (!person || !zone || person.state==='home') return false;
  if (person.attributes.in_zones?.includes(zoneId) || person.state === zone.attributes.friendly_name) return true;
  const gps=(person.attributes.device_trackers || []).map(id=>hass.states[id]).filter(s => s?.attributes.source_type==='gps' && now-Date.parse(s.last_updated)<30*60000 && pcNumber(s.attributes.gps_accuracy,999)<=150);
  return gps.some(s => {
    const a=s.attributes, b=zone.attributes;
    if (![a.latitude,a.longitude,b.latitude,b.longitude].every(Number.isFinite)) return false;
    const rad=x=>x*Math.PI/180, lat=rad(a.latitude-b.latitude), lon=rad(a.longitude-b.longitude);
    const q=Math.sin(lat/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(lon/2)**2;
    return 6371000*2*Math.atan2(Math.sqrt(q),Math.sqrt(1-q)) <= Math.max(b.radius || 0,200);
  });
}
class PersonalCommuteCard extends HTMLElement {
  constructor(){super();this.attachShadow({mode:'open'});}
  static async getConfigElement(){return document.createElement('personal-commute-card-editor');}
  static getStubConfig(){return {profiles:{},storage_id:'home'};}
  setConfig(config){this._config=config;this._lastHTML=null;this.render();}
  set hass(hass){this._hass=hass;this.render();}
  connectedCallback(){this._tick=setInterval(()=>this.render(),15000);this.render();}
  disconnectedCallback(){clearInterval(this._tick);}
  getCardSize(){return 5;}
  getGridOptions(){return {columns:12,rows:'auto',min_columns:6};}
  time(ts){return new Intl.DateTimeFormat(this._hass.locale?.language || 'en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:this._hass.config.time_zone}).format(ts);}
  render(){
    const h=this._hass,c=this._config;if(!h||!c)return;
    const personId=pcPerson(h,c._preview_person),p=c.profiles?.[personId],now=Date.now();
    const e=pcEscape;
    let body='';
    if(!p?.home_entity || !p?.away_entity || !(pcNumber(p.home_minutes,0)>0) || !(pcNumber(p.away_minutes,0)>0)){
      body='<div class="empty"><small>Pick your trains in the card settings.</small></div>';
    } else {
      let choice=null;
      const storageKey=pcKey(h.user?.id,c.storage_id);
      if(!c._preview_person){try{const v=JSON.parse(localStorage.getItem(storageKey));if(v?.until>now && ['home','away'].includes(v.direction))choice=v.direction;}catch{}}
      const atHome=h.states[personId]?.state==='home';
      const atWork=pcAtWork(h,personId,p.work_zone,now);
      const direction=choice || (atWork?'away':'home');
      const entity=p[`${direction}_entity`],next=p[`${direction}_next_entity`];
      const travel=pcNumber(p[`${direction}_minutes`],20),buffer=pcNumber(p.buffer_minutes,5);
      const m=pcCandidates(h,entity,next,now,travel,buffer);
      const route=m.attrs.route || [],label=route.length>1 ? `${route[0]} → ${route[route.length-1]}` : h.states[entity]?.attributes.friendly_name || 'Train journey';
      const context=choice?'Your selection · held for 2 hours':atWork?'Near work · homebound':atHome?'At home · outbound':'Location uncertain · choose your journey';
      const zone=h.config.time_zone;
      const first=m.chosen;
      const offline=h.connection?.connected===false;
      let summary;
      if(offline || m.stale)summary='<div class="empty">Live train data unavailable<small>Check the NS planner before leaving.</small></div>';
      else if(!first)summary='<div class="empty">No reachable train in these two departures<small>Allow more time and check the NS planner for later trains.</small></div>';
      else {
        const mins=Math.ceil((first.leaveAt-now)/60000);
        summary=`<div class="headline ${mins<=5?'soon':''}">${mins<=1?'Leave now':`Leave in ${mins} min`}</div><div class="detail">Leave by <b>${e(this.time(first.leaveAt))}</b> · train <b>${e(this.time(first.timestamp))}</b></div>`;
        if(!first.first)summary+='<small class="hint">Following departure · check its platform and disruption details in NS.</small>';
      }
      const rows=m.stale || offline ? '' : m.rows.map(r=>{
        const platform=r.first?(m.attrs.departure_platform_actual || m.attrs.departure_platform_planned):null;
        const planned=r.first?m.attrs.departure_time_planned:null;
        const actual=r.first?m.attrs.departure_time_actual:null;
        const detail=r.cancelled?'Cancelled':!r.reachable?'Too soon for your station trip':r===first?'Your reachable option':'Also reachable';
        return `<div class="departure ${r.cancelled || !r.reachable?'muted':''}"><b>${e(this.time(r.timestamp))}</b><span>${e(detail)}${platform?` · platform ${e(platform)}`:''}${planned&&actual&&planned!==actual?` · planned ${e(planned)}`:''}</span></div>`;
      }).join('');
      const catalog=c.routes || {},link=catalog[entity]?.planner_url || 'https://www.ns.nl/reisplanner/';
      body=`<div class="route">${e(label)}</div><small>${e(context)}</small><div class="modes"><button data-direction="home" class="${direction==='home'?'active':''}">Outbound</button><button data-direction="away" class="${direction==='away'?'active':''}">Homebound</button><button data-direction="auto" class="auto">${choice?'Use location':'Auto'}</button></div>${summary}<div class="departures">${rows}</div><div class="footer"><span>${travel} min to station + ${buffer} min margin</span><a href="${e(/^https:\/\/www\.ns\.nl\//.test(link)?link:'https://www.ns.nl/reisplanner/')}" target="_blank" rel="noopener noreferrer">NS planner ↗</a></div>`;
    }
    const html=`<style>:host{display:block}ha-card{padding:20px;box-sizing:border-box}header{display:flex;align-items:center;gap:10px;font-weight:600;font-size:17px;margin-bottom:16px}header ha-icon{color:var(--primary-color);--mdc-icon-size:23px}.route{font-size:16px;font-weight:600;margin-bottom:5px}small{display:block;color:var(--secondary-text-color);font-size:12px;line-height:1.5}.modes{display:flex;gap:6px;flex-wrap:wrap;margin:16px 0}button{font:inherit;font-size:12px;border:1px solid var(--divider-color);background:transparent;color:var(--primary-text-color);border-radius:20px;padding:8px 13px;cursor:pointer}.active{background:var(--primary-color);color:var(--text-primary-color,#fff);border-color:transparent}.auto{margin-left:auto}.headline{font-size:30px;font-weight:650;line-height:1.2;letter-spacing:-.7px;margin-top:18px}.soon{color:var(--warning-color,#d58b20)}.detail{font-size:14px;margin-top:8px}.hint{margin-top:8px}.departures{margin-top:18px}.departure{display:flex;gap:13px;align-items:baseline;padding:9px 0;border-top:1px solid var(--divider-color);font-size:13px}.departure span{font-size:12px;color:var(--secondary-text-color)}.muted{opacity:.65}.footer{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--secondary-text-color);margin-top:15px}.footer a{color:var(--primary-color);text-decoration:none}.empty{font-size:16px;line-height:1.4;padding:12px 0}.empty small{margin-top:8px}button:focus-visible,a:focus-visible{outline:2px solid var(--primary-color);outline-offset:3px}</style><ha-card><header><ha-icon icon="mdi:train"></ha-icon>Your next train</header>${body}</ha-card>`;
    if(html===this._lastHTML)return;this._lastHTML=html;this.shadowRoot.innerHTML=html;
    this.shadowRoot.querySelectorAll('[data-direction]').forEach(b=>b.addEventListener('click',()=>{
      if(c._preview_person)return;
      try{const key=pcKey(h.user?.id,c.storage_id);if(b.dataset.direction==='auto')localStorage.removeItem(key);else localStorage.setItem(key,JSON.stringify({direction:b.dataset.direction,until:Date.now()+2*3600000}));}catch{}
      this._lastHTML=null;this.render();
    }));
  }
}
class PersonalCommuteEditor extends HTMLElement {
  constructor(){super();this.attachShadow({mode:'open'});}
  // Skip rebuilding the form when Home Assistant echoes back our own change.
  setConfig(c){this._config=structuredClone(c);if(this._emitted!==undefined && JSON.stringify(c)===this._emitted)return;this.render();}
  set hass(h){this._hass=h;if(!this._form)this.render();else{this._form.hass=h;if(this._preview)this._preview.hass=h;}}
  emit(){this._emitted=JSON.stringify(this._config);this.dispatchEvent(new CustomEvent('config-changed',{detail:{config:this._config},bubbles:true,composed:true}));}
  render(){
    const h=this._hass,c=this._config;if(!h||!c)return;
    const people=Object.values(h.states).filter(s=>s.entity_id.startsWith('person.')&&s.attributes.user_id);
    if(!people.some(s=>s.entity_id===this._person))this._person=pcPerson(h) || people[0]?.entity_id;
    const p=c.profiles?.[this._person] || {};
    const entities=Object.values(h.states).filter(s=>s.entity_id.startsWith('sensor.')&&s.attributes.route&&s.attributes.departure_time_planned).map(s=>({value:s.entity_id,label:s.attributes.route.join(' → ')}));
    const labels={home_entity:'Train to work',home_next_entity:'The train after that',home_minutes:'Home to station',away_entity:'Train home',away_next_entity:'The train after that',away_minutes:'Work to station',buffer_minutes:'Extra time',work_zone:'Work zone'};
    this.shadowRoot.innerHTML=`<style>:host{display:block}label{display:block;font-size:14px;margin-bottom:8px}select{width:100%;padding:12px;background:var(--card-background-color);color:var(--primary-text-color);border:1px solid var(--divider-color);border-radius:10px;font:inherit}p{font-size:12px;color:var(--secondary-text-color);line-height:1.5}.preview{margin-top:20px}h4{font-size:14px}</style><label>Person<select aria-label="Person">${people.map(s=>`<option value="${pcEscape(s.entity_id)}" ${s.entity_id===this._person?'selected':''}>${pcEscape(s.attributes.friendly_name)}</option>`).join('')}</select></label><p>${entities.length?'Everyone sees their own trains.':'No trains found. Add a route in the Nederlandse Spoorwegen integration first.'}</p><div id="form"></div><div class="preview"><h4>Preview</h4></div>`;
    this.shadowRoot.querySelector('select').addEventListener('change',e=>{this._person=e.target.value;this.render();});
    if(!entities.length && !p.home_entity && !p.away_entity){this.shadowRoot.querySelector('.preview').remove();this._form={};this._preview=null;return;}
    const number={number:{min:1,max:180,step:1,mode:'box',unit_of_measurement:'min'}};
    this._form=document.createElement('ha-form');this._form.hass=h;
    this._form.schema=[{name:'home_entity',selector:{select:{options:entities,custom_value:false}}},{name:'home_next_entity',selector:{entity:{domain:'sensor'}}},{name:'home_minutes',selector:number},{name:'away_entity',selector:{select:{options:entities,custom_value:false}}},{name:'away_next_entity',selector:{entity:{domain:'sensor'}}},{name:'away_minutes',selector:number},{name:'buffer_minutes',selector:{number:{min:0,max:30,step:1,mode:'box',unit_of_measurement:'min'}}},{name:'work_zone',selector:{entity:{domain:'zone'}}}];
    this._form.computeLabel=s=>labels[s.name] || s.name;this._form.computeHelper=s=>({work_zone:'Shows the train home once you are there.',home_next_entity:'Usually filled in for you.'})[s.name];
    this._form.data={...p,buffer_minutes:pcNumber(p.buffer_minutes,5)};
    this._form.addEventListener('value-changed',e=>{
      const value=e.detail.value;const previous=this._config.profiles?.[this._person] || {};const merged={...previous,...value};
      const routes=c.routes || {};
      for(const dir of ['home','away']){if(merged[`${dir}_entity`]!==previous[`${dir}_entity`]){const route=routes[merged[`${dir}_entity`]];const inferred=(merged[`${dir}_entity`] || '').replace(/_departure$/, '_next_departure');merged[`${dir}_next_entity`]=route?.next_entity || (h.states[inferred]?inferred:'');}}
      this._form.data=merged;
      c.profiles={...c.profiles,[this._person]:merged};this._config=c;this.emit();this.updatePreview();
    });
    this.shadowRoot.querySelector('#form').append(this._form);
    this._preview=document.createElement('personal-commute-card');this.shadowRoot.querySelector('.preview').append(this._preview);this.updatePreview();
  }
  updatePreview(){if(!this._preview)return;this._preview.setConfig({...this._config,_preview_person:this._person});this._preview.hass=this._hass;}
}
if(!customElements.get('personal-commute-card'))customElements.define('personal-commute-card',PersonalCommuteCard);
if(!customElements.get('personal-commute-card-editor'))customElements.define('personal-commute-card-editor',PersonalCommuteEditor);
window.customCards=window.customCards || [];if(!window.customCards.some(c=>c.type==='personal-commute-card'))window.customCards.push({type:'personal-commute-card',name:'Personal Commute',description:'When to leave for your train (Nederlandse Spoorwegen).'});

/* Personal agenda card: the signed-in person's calendars and to-do list, from one config. */
(() => {
  const BAD = new Set(['unknown', 'unavailable', '']);
  const toList = v => (Array.isArray(v) ? v : v ? [v] : []).map(c => typeof c === 'string' ? {entity: c} : c).filter(c => c && c.entity);

  // "Alex's list" / "alex's list" for person "alex"; matched on the friendly name.
  function ownTodo(hass, person) {
    const name = String(person.attributes.friendly_name || '').trim().toLowerCase();
    if (!name) return undefined;
    return Object.values(hass.states).find(s => s.entity_id.startsWith('todo.') &&
      new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[’']s (list|to-?do)$`, 'i').test(String(s.attributes.friendly_name || '').trim()))?.entity_id;
  }

  class PersonalAgendaCard extends HTMLElement {
    constructor() { super(); this._key = ''; this._children = []; this._onMedia = () => this._render(); }
    static getConfigElement() { return document.createElement('personal-agenda-card-editor'); }
    static getStubConfig() { return {type: 'custom:personal-agenda-card', title: 'Upcoming'}; }
    setConfig(config) {
      if (!config || typeof config !== 'object') throw new Error('Invalid configuration');
      if (config.people && typeof config.people !== 'object') throw new Error('people must map person entities to {calendars, todo}');
      this._config = config;
      this._media?.removeEventListener?.('change', this._onMedia);
      this._media = config.calendar_media ? window.matchMedia(config.calendar_media) : null;
      this._media?.addEventListener?.('change', this._onMedia);
      this._key = '';
      this._render();
    }
    set hass(hass) { this._hass = hass; for (const c of this._children) c.hass = hass; this._render(); }
    getCardSize() { return 4; }
    getGridOptions() { return {columns: 12, rows: 'auto'}; }
    disconnectedCallback() { this._media?.removeEventListener?.('change', this._onMedia); }
    connectedCallback() { if (this._config) { this._media?.addEventListener?.('change', this._onMedia); this._render(); } }

    _person() {
      const h = this._hass;
      return h?.user?.id ? Object.values(h.states).find(s => s.entity_id.startsWith('person.') && s.attributes.user_id === h.user.id) : undefined;
    }
    _ownTodo(person) { return ownTodo(this._hass, person); }
    _cards() {
      const c = this._config, h = this._hass, person = this._person();
      let profile = person ? c.people?.[person.entity_id] : undefined;
      const ownList = person && c.auto_todo !== false ? this._ownTodo(person) : undefined;
      // A person with a "<Name>'s list" to-do counts as living here even without a profile.
      if (!profile && ownList) profile = {};
      if (profile && !profile.todo && ownList) profile = {...profile, todo: ownList};
      // People without a profile see nothing unless show_to_everyone is set (guests, kiosks).
      // Until someone has a profile there is nobody to tell apart, so it shows everything.
      const plain = !Object.keys(c.people || {}).length;
      if (!profile && !plain && !c.show_to_everyone) return [];
      const shared = c.calendars?.length || !plain ? toList(c.calendars) : Object.keys(h.states).filter(id => id.startsWith('calendar.')).map(entity => ({entity}));
      const parts = c.show || ['birthdays', 'calendar', 'todo'];
      const out = [];
      if (parts.includes('birthdays') && (!this._media || this._media.matches) && customElements.get('personal-birthday-card'))
        out.push({type: 'custom:personal-birthday-card', ...(c.birthday_card || {})});
      if (parts.includes('calendar') && (!this._media || this._media.matches)) {
        const seen = new Set(), entities = [];
        for (const cal of [...shared, ...toList(profile?.calendars)]) if (!seen.has(cal.entity) && h.states[cal.entity]) { seen.add(cal.entity); entities.push(cal); }
        if (entities.length) {
          const pro = !!customElements.get('calendar-card-pro');
          out.push(pro
            ? {type: 'custom:calendar-card-pro', title: c.title, days_to_show: 30, show_past_events: false, show_empty_days: false, ...(c.calendar_card || {}), entities}
            : {type: 'calendar', title: c.title, initial_view: 'listWeek', entities: entities.map(e => e.entity)});
        }
      }
      if (parts.includes('todo')) {
        for (const todo of [...toList(profile?.todo), ...toList(c.shared_todos)]) {
          const s = h.states[todo.entity];
          if (!s || BAD.has(s.state)) continue;
          if (c.hide_empty_todo !== false && Number(s.state) === 0) continue;
          out.push({type: 'todo-list', title: todo.title ?? c.todo_title ?? 'To do', hide_completed: true, hide_create: true, ...(c.todo_card || {}), entity: todo.entity});
        }
      }
      return out;
    }
    _render() {
      if (!this._hass || !this._config) return;
      const cards = this._cards(), key = JSON.stringify([cards, !!this.preview]);
      this.style.display = cards.length || this.preview ? '' : 'none';
      if (key === this._key) return;
      this._key = key;
      if (!cards.length) {
        this._children = []; this.replaceChildren();
        if (this.preview) {
          const card = document.createElement('ha-card'); card.style.cssText = 'display:block;padding:16px;color:var(--secondary-text-color)';
          card.textContent = 'Personal Agenda: nothing to show for you. Choose a calendar or list in the settings.'; this.append(card);
        }
        return;
      }
      window.loadCardHelpers().then(helpers => {
        if (this._key !== key) return;
        this._children = cards.map(cfg => { const el = helpers.createCardElement(cfg); el.hass = this._hass; return el; });
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:flex;flex-direction:column;gap:var(--ha-section-grid-row-gap, 8px)';
        wrap.append(...this._children);
        this.replaceChildren(wrap);
      });
    }
  }
  // Visual editor. Calendar entries keep any extra options (label, accent_color, …) already set in YAML.
  class PersonalAgendaCardEditor extends HTMLElement {
    constructor() { super(); this.attachShadow({mode: 'open'}); this._forms = []; this._own = false; }
    setConfig(config) { this._config = config; if (this._own) { this._own = false; return; } this._built = false; this._render(); }
    set hass(hass) { this._hass = hass; for (const f of this._forms) f.hass = hass; if (!this._built) this._render(); }
    _emit(next) {
      this._config = next; this._own = true;
      this.dispatchEvent(new CustomEvent('config-changed', {detail: {config: next}, bubbles: true, composed: true}));
    }
    // Map picked entity ids back to their existing objects so per-calendar options survive.
    _merge(ids, previous) {
      const prev = toList(previous);
      return (ids || []).map(id => prev.find(c => c.entity === id) || {entity: id});
    }
    _form(schema, data, labels, onChange) {
      const f = document.createElement('ha-form');
      f.hass = this._hass; f.schema = schema; f.data = data;
      f.computeLabel = field => labels[field.name] || field.name;
      f.addEventListener('value-changed', e => { if (!e.detail.value || typeof e.detail.value !== 'object') return; e.stopPropagation(); f.data = e.detail.value; onChange(e.detail.value); });
      this._forms.push(f);
      return f;
    }
    _render() {
      if (!this._hass || !this._config) return;
      this._built = true; this._forms = [];
      const c = this._config, h = this._hass;
      const root = document.createElement('div');
      const css = document.createElement('style');
      css.textContent = 'h3{margin:20px 0 4px;font-size:16px;font-weight:500}p{margin:0 0 8px;color:var(--secondary-text-color);font-size:13px}.person{border:1px solid var(--divider-color);border-radius:12px;padding:8px 12px 4px;margin:8px 0}.person h4{margin:4px 0;font-weight:500}';
      root.append(css);
      const add = (tag, text) => { const n = document.createElement(tag); n.textContent = text; root.append(n); return n; };

      add('h3', 'Shared');
      
      root.append(this._form(
        [{name: 'calendars', selector: {entity: {domain: 'calendar', multiple: true}}}, {name: 'shared_todos', selector: {entity: {domain: 'todo', multiple: true}}}],
        {calendars: toList(c.calendars).map(x => x.entity), shared_todos: toList(c.shared_todos).map(x => x.entity)},
        {calendars: 'Shared calendars', shared_todos: 'Shared to-do lists'},
        v => {
          const n = {...this._config};
          const cals = this._merge(v.calendars, this._config.calendars);
          if (cals.length) n.calendars = cals; else delete n.calendars;
          if (v.shared_todos?.length) n.shared_todos = v.shared_todos; else delete n.shared_todos;
          this._emit(n);
        }));

      add('h3', 'People');
      add('p', 'Only they see these.');
      const persons = Object.values(h.states).filter(st => st.entity_id.startsWith('person.') && st.attributes.user_id)
        .sort((a, b) => (a.attributes.friendly_name || '').localeCompare(b.attributes.friendly_name || ''));
      for (const person of persons) {
        const id = person.entity_id, prof = c.people?.[id] || {};
        const box = document.createElement('div'); box.className = 'person';
        const title = document.createElement('h4'); title.textContent = person.attributes.friendly_name || id; box.append(title);
        const facts = [person.attributes.pronouns || [person.attributes.pronoun1, person.attributes.pronoun2].filter(Boolean).join('/'), person.attributes.birthday ? `birthday ${person.attributes.birthday}` : ''].filter(Boolean);
        if (facts.length) { const f = document.createElement('p'); f.textContent = facts.join(' · '); box.append(f); }
        const auto = c.auto_todo !== false && !prof.todo ? ownTodo(h, person) : undefined;
        if (auto) { const hint = document.createElement('p'); hint.textContent = `To-do found automatically: ${h.states[auto]?.attributes.friendly_name || auto}`; box.append(hint); }
        box.append(this._form(
          [{name: 'calendars', selector: {entity: {domain: 'calendar', multiple: true}}}, {name: 'todo', selector: {entity: {domain: 'todo'}}}],
          {calendars: toList(prof.calendars).map(x => x.entity), todo: toList(prof.todo)[0]?.entity || ''},
          {calendars: 'Own calendars', todo: auto ? 'To-do list (found by itself)' : 'To-do list'},
          v => {
            const n = {...this._config}, people = {...(n.people || {})};
            const p = {...(people[id] || {})};
            const cals = this._merge(v.calendars, p.calendars);
            if (cals.length) p.calendars = cals; else delete p.calendars;
            if (v.todo) p.todo = v.todo; else delete p.todo;
            if (Object.keys(p).length) people[id] = p; else delete people[id];
            if (Object.keys(people).length) n.people = people; else delete n.people;
            this._emit(n);
          }));
        root.append(box);
      }

      add('h3', 'General');
      root.append(this._form(
        [
          {name: 'title', selector: {text: {}}},
          {name: 'show', selector: {select: {multiple: true, options: [{value: 'birthdays', label: 'Household birthdays'}, {value: 'calendar', label: 'Calendar'}, {value: 'todo', label: 'To-do list'}]}}},
          {name: 'hide_empty_todo', selector: {boolean: {}}},
          {name: 'show_to_everyone', selector: {boolean: {}}},
          {name: 'auto_todo', selector: {boolean: {}}},
          {name: 'calendar_media', selector: {text: {}}}
        ],
        {title: c.title || '', show: c.show || ['birthdays', 'calendar', 'todo'], hide_empty_todo: c.hide_empty_todo !== false, show_to_everyone: !!c.show_to_everyone, auto_todo: c.auto_todo !== false, calendar_media: c.calendar_media || ''},
        {title: 'Title', show: 'Show', hide_empty_todo: 'Hide empty to-do lists', show_to_everyone: 'Show shared items to guests too', auto_todo: 'Find “<Name>’s list” by itself', calendar_media: 'Calendar only on this screen size (CSS)'},
        v => {
          const n = {...this._config};
          n.title = v.title || undefined; if (!n.title) delete n.title;
          const show = (v.show || []).filter(Boolean);
          if (show.length && show.length < 3) n.show = show; else delete n.show;
          if (v.hide_empty_todo === false) n.hide_empty_todo = false; else delete n.hide_empty_todo;
          if (v.show_to_everyone) n.show_to_everyone = true; else delete n.show_to_everyone;
          if (v.auto_todo === false) n.auto_todo = false; else delete n.auto_todo;
          if (v.calendar_media) n.calendar_media = v.calendar_media; else delete n.calendar_media;
          this._emit(n);
        }));
      this.shadowRoot.replaceChildren(root);
    }
  }
  if (!customElements.get('personal-agenda-card-editor')) customElements.define('personal-agenda-card-editor', PersonalAgendaCardEditor);
  if (!customElements.get('personal-agenda-card')) customElements.define('personal-agenda-card', PersonalAgendaCard);
  window.customCards = window.customCards || [];
  if (!window.customCards.some(c => c.type === 'personal-agenda-card'))
    window.customCards.push({type: 'personal-agenda-card', name: 'Personal Agenda', description: 'Your calendars and to-do list, plus the shared ones.'});
})();

/* Personal birthday card: upcoming birthdays of the people you live with, in their own pronouns. */
(() => {
  // Pronouns from person attributes: pronoun1/2/3 (subject/object/possessive) or "pronouns: he/him".
  // Unknown pronouns fall back to the person's name, never to a guess.
  const DETERMINER = {theirs: 'their', his: 'his', hers: 'her', its: 'its', their: 'their', her: 'her'};
  function pronounsOf(attrs = {}, name) {
    let [subject, object, possessive] = [attrs.pronoun1, attrs.pronoun2, attrs.pronoun3];
    if (!subject && typeof attrs.pronouns === 'string') {
      const parts = attrs.pronouns.split('/').map(p => p.trim().toLowerCase()).filter(Boolean);
      subject = parts[0]; object = parts[1];
      possessive = {they: 'their', he: 'his', she: 'her', it: 'its'}[subject];
    }
    subject = subject?.toLowerCase(); object = object?.toLowerCase(); possessive = possessive?.toLowerCase();
    if (!subject) return {known: false, subject: name, object: name, determiner: `${name}'s`, plural: false};
    return {known: true, subject, object: object || name, determiner: DETERMINER[possessive] || possessive?.replace(/s$/, '') || `${name}'s`, plural: subject === 'they'};
  }
  // "06-01-1999", "06-04" (day-month, optionally year) or "1999-01-06" (ISO).
  function parseBirthday(value, order = 'DMY') {
    const s = String(value || '').trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) return {year: +m[1], month: +m[2], day: +m[3]};
    m = s.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}))?$/);
    if (!m) return null;
    const [a, b] = [+m[1], +m[2]];
    const [day, month] = order === 'MDY' ? [b, a] : [a, b];
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return {year: m[3] ? +m[3] : null, month, day};
  }
  const verb = (p, singular, plural) => (p.plural ? plural : singular);
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  class PersonalBirthdayCard extends HTMLElement {
    constructor() { super(); this.attachShadow({mode: 'open'}); this._key = ''; }
    static getConfigElement() { return document.createElement('personal-birthday-card-editor'); }
    static getStubConfig() { return {type: 'custom:personal-birthday-card', days_ahead: 14}; }
    setConfig(config) { this._config = config || {}; this._key = ''; this._render(); }
    set hass(hass) { this._hass = hass; this._render(); }
    getCardSize() { return 2; }
    getGridOptions() { return {columns: 12, rows: 'auto'}; }
    connectedCallback() { clearInterval(this._t); this._t = setInterval(() => { this._key = ''; this._render(); }, 600000); }
    disconnectedCallback() { clearInterval(this._t); }

    _today() {
      const now = this._now ? new Date(this._now) : new Date();
      const tz = this._hass?.config?.time_zone;
      const parts = new Intl.DateTimeFormat('en-CA', {timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'}).formatToParts(now);
      const get = t => +parts.find(p => p.type === t).value;
      return new Date(Date.UTC(get('year'), get('month') - 1, get('day')));
    }
    upcoming() {
      const h = this._hass, c = this._config, today = this._today();
      const exclude = new Set(c.exclude || []), ahead = Math.max(0, Number(c.days_ahead ?? 14));
      const me = h.user?.id ? Object.values(h.states).find(s => s.entity_id.startsWith('person.') && s.attributes.user_id === h.user.id) : undefined;
      const people = Object.values(h.states).filter(s => s.entity_id.startsWith('person.') && s.attributes.birthday && !exclude.has(s.entity_id))
        .map(s => ({entity: s.entity_id, name: s.attributes.friendly_name || s.entity_id.split('.')[1], attrs: s.attributes, birthday: s.attributes.birthday}));
      for (const x of c.extra || []) if (x?.name && x?.birthday) people.push({entity: null, name: x.name, attrs: {pronouns: x.pronouns}, birthday: x.birthday});
      const out = [];
      for (const p of people) {
        const b = parseBirthday(p.birthday, c.date_order);
        if (!b) continue;
        let next = new Date(Date.UTC(today.getUTCFullYear(), b.month - 1, b.day));
        if (next < today) next = new Date(Date.UTC(today.getUTCFullYear() + 1, b.month - 1, b.day));
        const days = Math.round((next - today) / 86400000);
        if (days > ahead) continue;
        out.push({...p, days, date: next, age: b.year ? next.getUTCFullYear() - b.year : null, mine: !!me && p.entity === me.entity_id, pro: pronounsOf(p.attrs, p.name)});
      }
      return out.filter(p => !p.mine || this._config.show_own !== false).sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
    }
    _line(p) {
      const pr = p.pro, h = this._hass;
      const when = p.days === 0 ? 'today' : p.days === 1 ? 'tomorrow' : `on ${new Intl.DateTimeFormat(h.locale?.language || h.language || 'en-GB', {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'}).format(p.date)}`;
      const age = p.age ? ` ${cap(pr.known ? pr.subject : p.name)} ${p.days === 0 ? verb(pr, 'turns', 'turn') : verb(pr, 'turns', 'turn')} ${p.age}.` : '';
      if (p.mine) return {emoji: '🎉', title: p.days === 0 ? `Happy birthday, ${p.name}!` : `Your birthday is ${when}`, text: p.days === 0 ? 'Have a lovely day.' : p.days === 1 ? 'Almost there!' : `${p.days} days to go.`};
      if (p.days === 0) return {emoji: '🎂', title: `It's ${p.name}'s birthday today`, text: `${age.trim()} Wish ${pr.object} a happy birthday!`.trim()};
      if (p.days === 1) return {emoji: '🎁', title: `${p.name}'s birthday is tomorrow`, text: `${age.trim()} Still time to sort out something for ${pr.object}.`.trim()};
      return {emoji: '🗓️', title: `${p.name}'s birthday is ${when}`, text: `In ${p.days} days.${age}`};
    }
    _render() {
      if (!this._hass || !this._config) return;
      const list = this.upcoming(), key = JSON.stringify(list.map(p => [p.entity || p.name, p.days, p.age]));
      this.style.display = list.length ? '' : 'none';
      if (key === this._key) return;
      this._key = key;
      if (!list.length) { this.shadowRoot.replaceChildren(); return; }
      const card = document.createElement('ha-card');
      const style = document.createElement('style');
      style.textContent = ':host{display:block}ha-card{padding:14px 16px}.title{font-size:var(--ha-font-size-l,16px);font-weight:500;margin:0 0 6px}.row{display:flex;gap:12px;align-items:flex-start;padding:6px 0}.row+.row{border-top:1px solid var(--divider-color)}.emoji{font-size:24px;line-height:1.2}.what{font-weight:500}.more{color:var(--secondary-text-color);font-size:13px;margin-top:2px}.today .what{color:var(--primary-color)}';
      if (this._config.title) { const t = document.createElement('div'); t.className = 'title'; t.textContent = this._config.title; card.append(t); }
      for (const p of list) {
        const l = this._line(p), row = document.createElement('div');
        row.className = 'row' + (p.days === 0 ? ' today' : '');
        const e = document.createElement('div'); e.className = 'emoji'; e.textContent = l.emoji; e.setAttribute('aria-hidden', 'true');
        const body = document.createElement('div');
        const w = document.createElement('div'); w.className = 'what'; w.textContent = l.title;
        const m = document.createElement('div'); m.className = 'more'; m.textContent = l.text;
        body.append(w, m); row.append(e, body); card.append(row);
      }
      this.shadowRoot.replaceChildren(style, card);
    }
  }

  class PersonalBirthdayCardEditor extends HTMLElement {
    constructor() { super(); this.attachShadow({mode: 'open'}); }
    setConfig(config) { this._config = config; if (this._own) { this._own = false; return; } this._build(); }
    set hass(hass) { this._hass = hass; if (this._form) this._form.hass = hass; else this._build(); }
    _build() {
      if (!this._hass || !this._config) return;
      const c = this._config, f = document.createElement('ha-form');
      f.hass = this._hass;
      f.schema = [
        {name: 'title', selector: {text: {}}},
        {name: 'days_ahead', selector: {number: {min: 0, max: 60, mode: 'box', unit_of_measurement: 'days'}}},
        {name: 'show_own', selector: {boolean: {}}},
        {name: 'exclude', selector: {entity: {domain: 'person', multiple: true}}}
      ];
      const labels = {title: 'Title (optional)', days_ahead: 'Show birthdays coming up within', show_own: 'Also greet people on their own birthday', exclude: 'Leave these people out'};
      f.computeLabel = x => labels[x.name] || x.name;
      f.data = {title: c.title || '', days_ahead: c.days_ahead ?? 14, show_own: c.show_own !== false, exclude: c.exclude || []};
      f.addEventListener('value-changed', e => {
        const v = e.detail.value; if (!v) return; e.stopPropagation(); f.data = v;
        const n = {...this._config};
        if (v.title) n.title = v.title; else delete n.title;
        n.days_ahead = v.days_ahead ?? 14;
        if (v.show_own === false) n.show_own = false; else delete n.show_own;
        if (v.exclude?.length) n.exclude = v.exclude; else delete n.exclude;
        this._config = n; this._own = true;
        this.dispatchEvent(new CustomEvent('config-changed', {detail: {config: n}, bubbles: true, composed: true}));
      });
      const hint = document.createElement('p');
      hint.style.cssText = 'color:var(--secondary-text-color);font-size:13px';
      hint.textContent = 'Uses each person\'s birthday and pronouns. Add others in YAML under extra.';
      this._form = f;
      this.shadowRoot.replaceChildren(f, hint);
    }
  }

  if (!customElements.get('personal-birthday-card')) customElements.define('personal-birthday-card', PersonalBirthdayCard);
  if (!customElements.get('personal-birthday-card-editor')) customElements.define('personal-birthday-card-editor', PersonalBirthdayCardEditor);
  window.customCards = window.customCards || [];
  if (!window.customCards.some(c => c.type === 'personal-birthday-card'))
    window.customCards.push({type: 'personal-birthday-card', name: 'Personal Birthdays', description: 'Upcoming birthdays of the people you live with, in their own pronouns.'});
})();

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

