import './style.css';
import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/dm-sans';
import { categories, prompts, practiceChairs, ticketSignal, chairState, timeLeft } from './content.js';
import { live, loadChairs, myChairs, openChair, changeChair, watchChairs } from './database.js';

const defaultRoom = 'builder-day-seoul';
const roomPattern = /^[a-z0-9][a-z0-9-]{1,31}$/;
const requestedRoom = new URL(location.href).searchParams.get('room');
const room = roomPattern.test(requestedRoom ?? '') ? requestedRoom : defaultRoom;
const roomName = room === defaultRoom ? 'Builder Day Seoul' : room.replaceAll('-', ' ');
const chairs = new Map();
const dialog = document.querySelector('#dialog');
const dialogContent = document.querySelector('#dialog-content');
const boardContent = document.querySelector('#board-content');
const ownContent = document.querySelector('#your-chairs');
const roomStatus = document.querySelector('#room-status');
const toast = document.querySelector('#toast');
const browserKey = getBrowserKey();

let hostId;
let guestTicket;
let modal;
let boardVersion;
let connection = live ? 'connecting' : 'practice';
let loading;
let busy = false;
let toastTimer;
let dialogTimer;

function getBrowserKey() {
  const key = crypto.randomUUID();
  try {
    const previous = localStorage.getItem('spare-chair-browser');
    if (/^[a-f0-9-]{36}$/.test(previous ?? '')) return previous;
    localStorage.setItem('spare-chair-browser', key);
  } catch {
    // A browser with storage disabled can still use the current page.
  }
  return key;
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (symbol) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[symbol]);
}

function roomUrl(slug = room) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  if (slug !== defaultRoom) url.searchParams.set('room', slug);
  return url.href;
}

function chairButton(action, label, options = {}) {
  const { id = '', style = 'button-blue', disabled = false } = options;
  return `<button type="button" class="button ${style}" data-action="${action}" ${id ? `data-id="${escapeHtml(id)}"` : ''} ${disabled ? 'disabled' : ''}>${label}</button>`;
}

function locationLine(chair) {
  return `<span class="place"><span class="i-pin" aria-hidden="true"></span>${escapeHtml(chair.spot)}</span>`;
}

function categoryTag(category) {
  const { label, symbol } = categories[category];
  return `<span class="tag tag-${category}"><span aria-hidden="true">${symbol}</span> ${label}</span>`;
}

function chairCard(chair) {
  const held = chairState(chair) === 'held';
  return `<article class="chair-card chair-${chair.category}${held ? ' chair-held' : ''}">
    <div class="card-top">
      ${categoryTag(chair.category)}
      <span class="card-time" data-until="${escapeHtml(chair.expires_at)}">${timeLeft(chair.expires_at)}</span>
    </div>
    <h3>${escapeHtml(chair.topic)}</h3>
    <div class="card-place">${locationLine(chair)} <span>with ${escapeHtml(chair.host_name)}</span></div>
    <div class="card-footer">
      <span class="card-duration">5-min chat</span>
      ${chairButton('preview', held ? 'Seat held' : 'See invitation', { id: chair.id, disabled: held })}
    </div>
  </article>`;
}

function joinable(state) {
  return state === 'open' || state === 'held';
}

function board() {
  const yourHost = chairs.get(hostId);
  const yourGuest = chairs.get(guestTicket?.id);
  const hostState = chairState(yourHost);
  const guestState = chairState(yourGuest);
  const canSeeGuest = yourGuest?.ticket_id === guestTicket?.code && ['held', 'met'].includes(guestState);
  const visible = Array.from(chairs.values())
    .filter((chair) => joinable(chairState(chair)) && chair.id !== hostId && (!canSeeGuest || chair.id !== yourGuest.id))
    .sort((a, b) => Number(chairState(a) === 'held') - Number(chairState(b) === 'held')
      || Date.parse(b.created_at) - Date.parse(a.created_at));

  const signature = JSON.stringify([
    connection, yourHost?.version, hostState, yourGuest?.version, guestState, canSeeGuest,
    visible.map((chair) => `${chair.id}|${chair.version}|${chairState(chair)}`),
  ]);
  if (signature === boardVersion) return;
  boardVersion = signature;

  const count = visible.filter((chair) => chairState(chair) === 'open').length;
  const connectionLabel = {
    connecting: 'Connecting…',
    ready: `${count} open ${count === 1 ? 'chair' : 'chairs'}`,
    error: 'Reconnecting…',
    practice: 'Practice only',
  }[connection];
  roomStatus.dataset.state = connection;
  roomStatus.lastElementChild.textContent = connectionLabel;
  boardContent.setAttribute('aria-busy', String(connection === 'connecting'));

  const owned = [];
  if (joinable(hostState)) {
    owned.push(`<div class="own-card"><div><strong>${hostState === 'held' ? 'Someone took your chair!' : 'You’re hosting'}</strong>
      <span>${escapeHtml(yourHost.topic)}</span></div>${chairButton('my-chair', hostState === 'held' ? 'See matching ticket' : 'Manage chair')}</div>`);
  }
  if (canSeeGuest) {
    owned.push(`<div class="own-card own-guest"><div><strong>${guestState === 'met' ? 'You met!' : 'You have a seat'}</strong>
      <span>${locationLine(yourGuest)}</span></div>${chairButton('my-ticket', guestState === 'met' ? 'See receipt' : 'Show my ticket')}</div>`);
  }
  ownContent.hidden = owned.length === 0;
  ownContent.innerHTML = owned.join('');

  if (visible.length) {
    boardContent.innerHTML = `<div class="chair-grid">${visible.map(chairCard).join('')}</div>`;
  } else if (connection === 'connecting') {
    boardContent.innerHTML = '<div class="board-loading">Looking for open chairs…</div>';
  } else {
    const canHost = connection === 'ready' && !joinable(hostState);
    const headline = connection === 'error' ? 'Trying to reach the room' : connection === 'practice'
      ? 'The practice table is open' : joinable(hostState) ? 'Your chair is on the board' : 'The first chair is yours to open';
    const explanation = connection === 'error' ? 'Try again or explore a practice seat while we reconnect.'
      : connection === 'practice' ? 'Pick a sample conversation and see how a matching ticket works.'
      : joinable(hostState) ? 'Share the room QR so someone can grab it.' : 'Pick a topic and a spot in the room. Anyone with the room link can join.';
    const action = canHost ? chairButton('host', 'Open the first chair')
      : connection === 'error' ? chairButton('retry', 'Reconnect')
        : connection === 'practice' ? chairButton('practice', 'Pick a practice seat')
          : chairButton('share', 'Show room QR');
    boardContent.innerHTML = `<div class="empty-board">
      <div class="empty-icon" aria-hidden="true">✦</div>
      <div><h3>${headline}</h3><p>${explanation}</p></div>
      ${action}
    </div>`;
  }
}

function acceptChair(chair) {
  const previous = chairs.get(chair.id);
  if (!previous || previous.version < chair.version) chairs.set(chair.id, chair);
}

async function refresh() {
  if (!live || loading) return loading;
  loading = (async () => {
    try {
      (await loadChairs(room)).forEach(acceptChair);
      connection = 'ready';
    } catch {
      connection = 'error';
    } finally {
      loading = undefined;
      board();
      updateModal();
    }
  })();
  return loading;
}

async function restoreMyChairs() {
  try {
    const { host, guest } = await myChairs(room, browserKey);
    if (host) {
      hostId = host.id;
      acceptChair(host);
    }
    if (guest) {
      guestTicket = { id: guest.id, code: guest.ticket_id };
      acceptChair(guest);
    }
    board();
  } catch {
    // The next successful mutation will show the current seat.
  }
}

function notify(message) {
  if (dialog.open) {
    const notice = document.querySelector('#dialog-notice');
    clearTimeout(dialogTimer);
    notice.hidden = false;
    notice.textContent = message;
    dialogTimer = setTimeout(() => { notice.hidden = true; }, 4500);
    return;
  }
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
}

function setDialog(view, title, markup, options = {}) {
  const alreadyOpen = dialog.open;
  modal = view;
  dialog.dataset.view = view.type;
  dialogContent.innerHTML = `<div class="dialog-header">
    <div><p class="eyebrow">${options.eyebrow ?? 'Spare Chair'}</p><h2 tabindex="-1" id="dialog-title">${title}</h2></div>
    <button type="button" class="icon-button" data-action="dismiss" aria-label="Close dialog">×</button>
  </div>${markup}<p id="dialog-notice" class="dialog-notice" role="status" hidden></p>`;
  if (!alreadyOpen) dialog.showModal();
  if (!options.passive) document.querySelector('#dialog-title').focus();
  dialog.scrollTop = 0;
}

function showHostForm() {
  const yourChair = chairs.get(hostId);
  if (joinable(chairState(yourChair))) {
    showHostChair(yourChair);
    return;
  }
  if (!live) {
    setDialog({ type: 'offline' }, 'Try a practice chair', `<p>Hosting needs a connected Supabase project. You can try the matching ticket right here.</p>
      <div class="dialog-actions">${chairButton('practice', 'Pick a practice seat')}</div>`);
    return;
  }

  const [topic, opener] = prompts.play[0];
  setDialog({ type: 'host-form' }, 'Open a chair', `
    <p class="dialog-intro">Invite one person to a five-minute conversation. Your chair stays on the board for 20 minutes.</p>
    <form id="host-form">
      <div class="field-pair">
        <label>Your nickname<input name="host" placeholder="e.g. Mina" maxlength="28" required autocomplete="off" /></label>
        <label>Where to find you<input name="spot" placeholder="e.g. By the coffee table" minlength="2" maxlength="64" required autocomplete="off" /></label>
      </div>
      <div class="field-pair field-prompt">
        <label>Kind of conversation<select name="category">
          <option value="play">Side quest</option><option value="build">Builder talk</option><option value="chill">Low-key</option>
        </select></label>
        <button class="button button-outline" type="button" data-action="shuffle">Shuffle prompt</button>
      </div>
      <label>What will you talk about?<input name="topic" value="${escapeHtml(topic)}" minlength="4" maxlength="78" required /></label>
      <label>Give your guest a first line<textarea name="opener" rows="2" minlength="4" maxlength="108" required>${escapeHtml(opener)}</textarea></label>
      <p class="form-note">Your nickname and meeting spot are visible to anyone with the room link.</p>
      <p class="form-error" role="alert" hidden></p>
      <div class="dialog-actions"><button type="submit" class="button button-blue">Open my chair</button></div>
    </form>`, { eyebrow: escapeHtml(roomName) });
}

function setPrompt(form, shuffle) {
  const options = prompts[form.elements.category.value];
  const current = form.elements.topic.value;
  const choices = options.filter(([topic]) => topic !== current);
  const [topic, opener] = shuffle ? choices[Math.floor(Math.random() * choices.length)] : options[0];
  form.elements.topic.value = topic;
  form.elements.opener.value = opener;
}

function showPractice() {
  setDialog({ type: 'practice' }, 'Pick a practice chair', `<p class="dialog-intro">These are sample hosts. Try a ticket to see what both people get.</p>
    <div class="practice-list">${practiceChairs.map((chair) => `
      <button type="button" class="practice-choice" data-action="preview" data-id="${chair.id}">
        ${categoryTag(chair.category)}<strong>${escapeHtml(chair.topic)}</strong>
        ${locationLine(chair)}
      </button>`).join('')}</div>`, { eyebrow: 'Practice room' });
}

function showPreview(chair, passive = false) {
  const state = chairState(chair);
  const open = state === 'open';
  const alreadyHeld = chairs.get(guestTicket?.id);
  const hasTicket = alreadyHeld?.ticket_id === guestTicket?.code && chairState(alreadyHeld) === 'held';
  const hint = hasTicket && !chair.practice ? 'You already have a ticket in this room.'
    : open ? 'We’ll hold the chair for up to 3 minutes while you walk over.' : 'This invitation is currently unavailable.';
  setDialog({ type: 'preview', id: chair.id, state }, escapeHtml(chair.topic), `
    <div class="invitation-meta">${locationLine(chair)} <span>with ${escapeHtml(chair.host_name)}</span></div>
    <div class="opener"><strong>Your opening line</strong><p>“${escapeHtml(chair.opener)}”</p></div>
    <p class="dialog-intro">${hint}</p>
    <div class="dialog-actions">
      ${chairButton('claim', chair.practice ? 'Take the practice seat' : 'Take the chair', { id: chair.id, disabled: !open || (!chair.practice && hasTicket) })}
    </div>`, { eyebrow: chair.practice ? 'Practice invitation' : 'Five-minute invitation', passive });
}

function pass(chair) {
  const signal = ticketSignal(chair.ticket_id);
  return `<div class="ticket ticket-${signal.color}">
    <span class="ticket-kicker">MATCHING TICKET</span>
    <span class="ticket-symbol" aria-hidden="true">${signal.icon}</span>
    <strong>${signal.name}</strong>
    <span class="ticket-code">${signal.code}</span>
  </div>`;
}

function showTicket(chair, { asHost = false, passive = false } = {}) {
  const practice = Boolean(chair.practice);
  const state = chairState(chair);
  if (state === 'met') {
    setDialog({ type: 'met', id: chair.id }, 'You met!', `
      <div class="met-stamp" aria-hidden="true">✦</div>
      <p>Someone pulled up a chair. That’s one more conversation than you had a few minutes ago.</p>
      <div class="dialog-actions">${chairButton('dismiss', 'Back to the room')}</div>`,
      { eyebrow: 'Chair complete', passive });
    return;
  }
  if (state !== 'held') {
    setDialog({ type: 'expired' }, 'This ticket has ended', `
      <p>Head back to the board to see which chairs are available.</p>
      <div class="dialog-actions">${chairButton('dismiss', 'Back to the room')}</div>`, { passive });
    return;
  }

  const ticketId = chair.ticket_id;
  const wording = asHost ? 'Hold up this ticket so your guest can spot you.'
    : `Go to ${escapeHtml(chair.spot)} and look for ${escapeHtml(chair.host_name)} with the same ticket.`;
  const action = practice ? chairButton('flip', asHost ? 'See guest’s ticket' : 'See host’s ticket')
    : asHost ? chairButton('meet', 'We met!', { id: chair.id }) : chairButton('dismiss', 'Got it');
  const secondary = practice ? chairButton('practice', 'Try another', { style: 'button-text' })
    : chairButton(asHost ? 'close-chair' : 'release', asHost ? 'Close my chair' : 'Give up seat',
      { id: chair.id, style: 'button-text' });
  setDialog({ type: 'ticket', id: chair.id, ticketId, asHost, practice, chair }, asHost ? 'Your guest is coming' : 'Your chair is held', `
    <p class="ticket-directions">${wording}</p>
    ${pass(chair)}
    <div class="ticket-timer">Held for <strong data-until="${chair.held_until}" data-precise>${timeLeft(chair.held_until, true)}</strong></div>
    ${asHost ? '' : `<div class="opener"><strong>First thing to say</strong><p>“${escapeHtml(chair.opener)}”</p></div>`}
    <div class="dialog-actions">${action}${secondary}</div>`,
    { eyebrow: practice ? (asHost ? 'Practice · Host view' : 'Practice · Guest view') : (asHost ? 'Host view' : 'Walk over now'), passive });
}

function showHostChair(chair, passive = false) {
  const state = chairState(chair);
  if (state === 'held' || state === 'met') {
    showTicket(chair, { asHost: true, passive });
    return;
  }
  if (state !== 'open') {
    setDialog({ type: 'expired' }, 'Your chair has closed', `<div class="dialog-actions">${chairButton('host', 'Open another chair')}</div>`, { passive });
    return;
  }
  setDialog({ type: 'host-chair', id: chair.id }, 'Your chair is open', `
    <div class="host-notice"><span class="status-dot"></span> Waiting for someone to take it</div>
    <h3 class="host-topic">${escapeHtml(chair.topic)}</h3>
    <div class="invitation-meta">${locationLine(chair)} <span data-until="${chair.expires_at}">${timeLeft(chair.expires_at)}</span></div>
    <p class="dialog-intro">When someone takes the chair, both of you will see the same ticket here.</p>
    <div class="dialog-actions">${chairButton('share', 'Show room QR')}${chairButton('close-chair', 'Close my chair',
      { id: chair.id, style: 'button-text' })}</div>`, { eyebrow: 'Host view', passive });
}

async function showShare() {
  const url = roomUrl();
  setDialog({ type: 'share' }, 'Share this room', `
    <p class="dialog-intro">Put this QR at the event entrance or send the link to people in the room.</p>
    <div class="qr-frame"><canvas width="218" height="218" id="room-qr" role="img" aria-label="QR code for this room"></canvas><strong>${escapeHtml(roomName)}</strong></div>
    <label class="share-url">Room link <input id="share-url" value="${escapeHtml(url)}" readonly /></label>
    <div class="dialog-actions">${chairButton('copy', 'Copy room link')}</div>
    <details class="switch-room"><summary>Open a different room</summary>
      <form id="switch-room-form"><label>Room code<input name="room" placeholder="e.g. design-meetup" required
        pattern="[a-z0-9][a-z0-9\\-]{1,31}" maxlength="32" autocapitalize="none" /></label>
        <button class="button button-outline" type="submit">Go to room</button>
      </form>
    </details>`, { eyebrow: 'Room QR' });
  const canvas = document.querySelector('#room-qr');
  try {
    const { default: QRCode } = await import('qrcode');
    await QRCode.toCanvas(canvas, url, { width: 218, margin: 4, color: { dark: '#20231b', light: '#ffffff' } });
  } catch {
    canvas.replaceWith(document.createTextNode('Use the room link below.'));
  }
}

function updateModal() {
  if (!modal?.id || modal.practice) return;
  const chair = chairs.get(modal.id);
  if (!chair) return;
  const state = chairState(chair);
  if (modal.type === 'preview' && modal.state !== state) {
    showPreview(chair, true);
  } else if (modal.type === 'host-chair' && state !== 'open') {
    showHostChair(chair, true);
  } else if (modal.type === 'ticket' && (state !== 'held' || modal.ticketId !== chair.ticket_id)) {
    if (modal.asHost) showHostChair(chair, true);
    else showTicket(modal.ticketId === chair.ticket_id ? chair : { ...chair, state: 'closed' }, { passive: true });
  }
}

async function mutate(button, work, complete, onError = notify) {
  if (busy) return;
  busy = true;
  button.disabled = true;
  try {
    const chair = await work();
    acceptChair(chair);
    complete(chair);
  } catch (error) {
    const safeMessage = error?.code === 'P0001' ? error.message : 'We couldn’t update the room. Please try again.';
    onError(safeMessage);
    void refresh();
    void restoreMyChairs();
  } finally {
    busy = false;
    button.disabled = false;
    board();
  }
}

function claim(button) {
  const sample = practiceChairs.find((chair) => chair.id === button.dataset.id);
  if (sample) {
    showTicket({ ...sample, state: 'held', ticket_id: crypto.randomUUID(),
      held_until: new Date(Date.now() + 180_000).toISOString() });
    return;
  }
  const chair = chairs.get(button.dataset.id);
  if (chairState(chair) !== 'open') {
    notify('That chair is no longer open.');
    return;
  }
  return mutate(button, () => changeChair(chair, 'claim', browserKey), (held) => {
    guestTicket = { id: held.id, code: held.ticket_id };
    showTicket(held);
  });
}

function change(button, action) {
  const chair = chairs.get(button.dataset.id);
  if (!chair) return;
  return mutate(button, () => changeChair(chair, action, browserKey), (updated) => {
    if (action === 'meet') {
      hostId = undefined;
      showTicket(updated, { asHost: true });
    } else {
      if (action === 'release') guestTicket = undefined;
      if (action === 'close') hostId = undefined;
      dialog.close();
      notify(action === 'release' ? 'Seat returned to the room.' : 'Your chair is closed.');
    }
  });
}

const actions = {
  dismiss: () => dialog.close(),
  retry: () => refresh(),
  share: () => showShare(),
  host: () => showHostForm(),
  practice: () => showPractice(),
  preview: (button) => {
    const chair = chairs.get(button.dataset.id) ?? practiceChairs.find(({ id }) => id === button.dataset.id);
    if (chair) showPreview(chair);
  },
  claim,
  'my-chair': () => { if (chairs.has(hostId)) showHostChair(chairs.get(hostId)); },
  'my-ticket': () => { if (chairs.has(guestTicket?.id)) showTicket(chairs.get(guestTicket.id)); },
  'close-chair': (button) => change(button, 'close'),
  release: (button) => change(button, 'release'),
  meet: (button) => change(button, 'meet'),
  shuffle: (button) => setPrompt(button.form, true),
  flip: () => showTicket(modal.chair, { asHost: !modal.asHost }),
  copy: async (button) => {
    const field = document.querySelector('#share-url');
    try {
      await navigator.clipboard.writeText(field.value);
      button.textContent = 'Room link copied';
    } catch {
      field.focus();
      field.select();
      notify('Select and copy the room link.');
    }
  },
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (button && !button.disabled) void actions[button.dataset.action]?.(button);
});

document.addEventListener('submit', (event) => {
  if (event.target.id === 'switch-room-form') {
    event.preventDefault();
    const slug = event.target.elements.room.value.trim();
    if (roomPattern.test(slug)) location.assign(roomUrl(slug));
  }
  if (event.target.id !== 'host-form') return;
  event.preventDefault();
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  const values = { room };
  for (const [name, value] of Object.entries(fields)) values[name] = value.trim();

  const errorLine = form.querySelector('.form-error');
  const showError = (message) => {
    errorLine.textContent = message;
    errorLine.hidden = false;
  };
  if (!values.host || values.spot.length < 2 || values.topic.length < 4 || values.opener.length < 4) {
    showError('Add a nickname, a meeting spot, a topic and an opening line.');
    return;
  }
  errorLine.hidden = true;
  const requestId = form.dataset.requestId ??= crypto.randomUUID();
  void mutate(form.querySelector('[type="submit"]'), () => openChair(values, browserKey, requestId), (chair) => {
    hostId = chair.id;
    showHostChair(chair);
  }, showError);
});

document.addEventListener('change', (event) => {
  if (event.target.name === 'category' && event.target.form?.id === 'host-form') setPrompt(event.target.form, false);
});

dialog.addEventListener('click', (event) => {
  if (event.target === dialog) {
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  }
});
dialog.addEventListener('close', () => {
  if (!dialog.open) modal = undefined;
});

function tick() {
  board();
  updateModal();
  if (modal?.practice && chairState(modal.chair) !== 'held') showTicket(modal.chair, { passive: true });
  for (const clock of document.querySelectorAll('[data-until]')) {
    clock.textContent = timeLeft(clock.dataset.until, clock.hasAttribute('data-precise'));
  }
}

document.querySelector('#home-link').href = roomUrl();
document.querySelector('#room-label').textContent = roomName;
const chairImage = document.querySelector('#hero-chair');
chairImage.addEventListener('load', () => chairImage.parentElement.classList.add('has-chair'));
if (chairImage.complete && chairImage.naturalWidth) chairImage.parentElement.classList.add('has-chair');
board();
setInterval(tick, 1000);
if (live) {
  void refresh();
  void restoreMyChairs();
  watchChairs(room, (chair) => {
    acceptChair(chair);
    board();
    updateModal();
  }, (status) => { if (status === 'SUBSCRIBED') void refresh(); });
  setInterval(() => { if (!document.hidden) void refresh(); }, 8000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void refresh();
      void restoreMyChairs();
    }
  });
}
