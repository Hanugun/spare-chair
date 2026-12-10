import './style.css';
import '@fontsource-variable/dm-sans';
import { categories, landmarks, prompts, practiceChairs, ticketSignal, chairState, timeLeft } from './content.js';
import { live, loadChairs, myChairs, openChair, changeChair, watchChairs } from './database.js';

const defaultEvent = 'builder-day-seoul';
const eventPattern = /^[a-z0-9][a-z0-9-]{1,31}$/;
const query = new URL(location.href).searchParams;
const requestedEvent = query.get('event') ?? query.get('room');
const eventCode = eventPattern.test(requestedEvent ?? '') ? requestedEvent : defaultEvent;
const eventName = eventCode === defaultEvent ? 'Builder Day Seoul' : eventCode.replaceAll('-', ' ');
const chairs = new Map();
const dialog = document.querySelector('#dialog');
const dialogContent = document.querySelector('#dialog-content');
const boardContent = document.querySelector('#board-content');
const ownContent = document.querySelector('#your-chairs');
const eventStatus = document.querySelector('#event-status');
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
let announcedTicket;
const pageTitle = document.title;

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

function eventUrl(slug = eventCode) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  if (slug !== defaultEvent) url.searchParams.set('event', slug);
  return url.href;
}

function chairButton(action, label, options = {}) {
  const { id = '', style = 'button-blue', disabled = false } = options;
  return `<button type="button" class="button ${style}" data-action="${action}" ${id ? `data-id="${escapeHtml(id)}"` : ''} ${disabled ? 'disabled' : ''}>${label}</button>`;
}

function locationLine(chair) {
  return `<span class="place"><span class="i-pin" aria-hidden="true"></span>${escapeHtml(chair.spot)}</span>`;
}

function hostLabel(chair) {
  return escapeHtml(chair.host_name) + (chair.is_group ? '’s group' : '');
}

function categoryTag(category) {
  const { label, symbol } = categories[category];
  return `<span class="tag tag-${category}"><span aria-hidden="true">${symbol}</span> ${label}</span>`;
}

function listenTag(chair) {
  return chair.listen_in ? '<span class="tag tag-listen"><span aria-hidden="true">◡</span> Just listening is OK</span>' : '';
}

function chairCard(chair) {
  const held = chairState(chair) === 'held';
  return `<article class="chair-card chair-${chair.category}${held ? ' chair-held' : ''}">
    <div class="card-top">
      <span class="card-tags">${categoryTag(chair.category)}${listenTag(chair)}</span>
      <span class="card-time" data-until="${escapeHtml(chair.expires_at)}">${timeLeft(chair.expires_at)}</span>
    </div>
    <h3>${escapeHtml(chair.topic)}</h3>
    <div class="card-place">${locationLine(chair)} <span>with ${hostLabel(chair)}</span></div>
    <div class="card-footer">
      <span class="card-duration">5-min chat</span>
      ${chairButton('preview', held ? 'Ticket claimed' : chair.listen_in ? 'Listen in' : 'See invitation', { id: chair.id, disabled: held })}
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
    ready: `${count} open to join`,
    error: 'Reconnecting…',
    practice: 'Practice only',
  }[connection];
  eventStatus.dataset.state = connection;
  eventStatus.lastElementChild.textContent = connectionLabel;
  boardContent.setAttribute('aria-busy', String(connection === 'connecting'));

  const owned = [];
  if (joinable(hostState)) {
    owned.push(`<div class="own-card"><div><strong>${hostState === 'held' ? 'Someone’s on the way!' : 'Your invitation is open'}</strong>
      <span>${escapeHtml(yourHost.topic)}</span></div>${chairButton('my-chair', hostState === 'held' ? 'See matching ticket' : 'Manage invite')}</div>`);
  }
  if (canSeeGuest) {
    owned.push(`<div class="own-card own-guest"><div><strong>${guestState === 'met' ? 'You met!' : 'Your ticket is ready'}</strong>
      <span>${locationLine(yourGuest)}</span></div>${chairButton('my-ticket', guestState === 'met' ? 'See receipt' : 'Show my ticket')}</div>`);
  }
  ownContent.hidden = owned.length === 0;
  ownContent.innerHTML = owned.join('');

  if (visible.length) {
    boardContent.innerHTML = `<div class="chair-grid">${visible.map(chairCard).join('')}</div>`;
    boardContent.querySelectorAll('.chair-card').forEach((card, index) => card.style.setProperty('--i', index));
  } else if (connection === 'connecting') {
    boardContent.innerHTML = '<div class="board-loading">Looking for open invitations…</div>';
  } else {
    const canHost = connection === 'ready' && !joinable(hostState);
    const headline = connection === 'error' ? 'Trying to reconnect' : connection === 'practice'
      ? 'The practice table is open' : joinable(hostState) ? 'Your invitation is on the board' : 'Who’s up for the first chat?';
    const explanation = connection === 'error' ? 'Try again or explore a practice seat while we reconnect.'
      : connection === 'practice' ? 'Pick a sample conversation and see how a matching ticket works.'
      : joinable(hostState) ? 'Share the event QR so someone can grab it.' : 'Pick a topic and a landmark. Invite one person to join you or your group.';
    const action = canHost ? chairButton('host', 'Post an invitation')
      : connection === 'error' ? chairButton('retry', 'Reconnect')
        : connection === 'practice' ? chairButton('practice', 'Pick a practice seat')
          : chairButton('share', 'Show event QR');
    boardContent.innerHTML = `<div class="empty-board">
      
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
      (await loadChairs(eventCode)).forEach(acceptChair);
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
    const { host, guest } = await myChairs(eventCode, browserKey);
    if (host) {
      hostId = host.id;
      acceptChair(host);
    }
    if (guest) {
      guestTicket = { id: guest.id, code: guest.ticket_id };
      acceptChair(guest);
    }
    board();
    updateModal();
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
  const savedName = remembered('spare-chair-name');
  const savedSpot = remembered('spare-chair-spot');
  const spots = landmarks.includes(savedSpot) || !savedSpot ? landmarks : [savedSpot, ...landmarks];
  const chip = (name, value, label, checked) => `<label class="chip"><input type="radio" name="${name}" value="${escapeHtml(value)}" ${checked ? 'checked' : ''} required /><span>${label}</span></label>`;
  setDialog({ type: 'host-form' }, 'I’m open to chat', `
    <form id="host-form">
      <label>Your name<input name="host" value="${escapeHtml(savedName)}" placeholder="e.g. Mina" maxlength="28" required autocomplete="given-name" /></label>
      <fieldset class="picker">
        <legend>Where are you?</legend>
        <div class="chips">${spots.map((spot) => chip('spot', spot, escapeHtml(spot), spot === savedSpot)).join('')}${chip('spot', 'other', 'Other…', false)}</div>
        <input name="spotOther" class="spot-other" placeholder="e.g. Near the big window" maxlength="64" autocomplete="off" hidden />
      </fieldset>
      <fieldset class="picker">
        <legend>Who’s chatting?</legend>
        <div class="chips chips-two">${chip('company', 'solo', 'Just me', true)}${chip('company', 'group', 'My group', false)}</div>
      </fieldset>
      <label class="listen-option" hidden><input type="checkbox" name="listenIn" />
        <span><strong>Listening is welcome</strong> Your guest can just join and listen.</span></label>
      <fieldset class="picker">
        <legend>Pick a topic</legend>
        <div class="topic-options"></div>
        <button class="button button-text shuffle-link" type="button" data-action="shuffle">↻ Other ideas</button>
      </fieldset>
      <p class="opener-preview"><span>Your guest will open with</span><span class="prompt-opener"></span></p>
      <input type="hidden" name="category" value="play" />
      <input type="hidden" name="topic" value="${escapeHtml(topic)}" />
      <input type="hidden" name="opener" value="${escapeHtml(opener)}" />
      <p class="form-error" role="alert" hidden></p>
      <div class="dialog-actions"><button type="submit" class="button button-blue">Post · open for 20 min</button></div>
      <p class="form-note">Your name and spot show on this event’s board.</p>
    </form>`, { eyebrow: escapeHtml(eventName), passive: Boolean(savedName) });
  setPrompt(document.querySelector('#host-form'), false);
}

function remembered(key) {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}

function remember(key, value) {
  try { localStorage.setItem(key, value); } catch { /* Storage can be disabled. */ }
}

// Offer one topic per kind of conversation; the host just taps one.
function setPrompt(form, shuffle) {
  const pick = (list) => list[shuffle ? Math.floor(Math.random() * list.length) : 0];
  form.topicOptions = Object.entries(prompts).map(([category, list]) => {
    const [topic, opener] = pick(list);
    return { category, topic, opener };
  });
  form.querySelector('.topic-options').innerHTML = form.topicOptions.map(({ category, topic }, index) => `
    <label class="topic-option" style="--i: ${index}"><input type="radio" name="pick" value="${index}" ${index === 0 ? 'checked' : ''} />
      <span><small>${categories[category].symbol} ${categories[category].label}</small><strong>${escapeHtml(topic)}</strong></span></label>`).join('');
  applyPick(form);
}

function applyPick(form) {
  const { category, topic, opener } = form.topicOptions[Number(form.elements.pick.value)];
  form.elements.category.value = category;
  form.elements.topic.value = topic;
  form.elements.opener.value = opener;
  const line = form.querySelector('.prompt-opener');
  line.textContent = `“${opener}”`;
  line.animate?.([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 250, easing: 'ease-out' });
}

function showPractice() {
  setDialog({ type: 'practice' }, 'Pick a practice chair', `<p class="dialog-intro">These are sample hosts. Try a ticket to see what both people get.</p>
    <div class="practice-list">${practiceChairs.map((chair) => `
      <button type="button" class="practice-choice" data-action="preview" data-id="${chair.id}">
        ${categoryTag(chair.category)}<strong>${escapeHtml(chair.topic)}</strong>
        ${locationLine(chair)}
      </button>`).join('')}</div>`, { eyebrow: 'Practice' });
}

function showPreview(chair, passive = false) {
  const state = chairState(chair);
  const open = state === 'open';
  const alreadyHeld = chairs.get(guestTicket?.id);
  const hasTicket = alreadyHeld?.ticket_id === guestTicket?.code && chairState(alreadyHeld) === 'held';
  const hint = hasTicket && !chair.practice ? 'You already have a ticket for this event.'
    : open ? 'Your ticket holds the spot for up to 3 minutes while you walk over.' : 'This invitation is currently unavailable.';
  const claimLabel = chair.practice ? 'Take the practice seat' : chair.listen_in ? 'Listen in' : 'Get my ticket';
  setDialog({ type: 'preview', id: chair.id, state }, escapeHtml(chair.topic), `
    <div class="invitation-meta">${locationLine(chair)} <span>with ${hostLabel(chair)}</span></div>
    ${chair.listen_in ? '<p class="listen-note"><strong>No need to talk.</strong> This group is happy for you to just listen.</p>' : ''}
    <div class="opener"><strong>${chair.listen_in ? 'If you want to say something' : 'Your opening line'}</strong><p>“${escapeHtml(chair.opener)}”</p></div>
    <p class="dialog-intro">${hint}</p>
    <div class="dialog-actions">
      ${chairButton('claim', claimLabel, { id: chair.id, disabled: !open || (!chair.practice && hasTicket) })}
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
    if (modal?.type !== 'met') queueMicrotask(confetti);
    setDialog({ type: 'met', id: chair.id }, 'You met!', `
      <div class="met-stamp" aria-hidden="true">✦</div>
      <p>That’s one more conversation than you had a few minutes ago.</p>
      <div class="dialog-actions">${chairButton('dismiss', 'Back to the event board')}</div>`,
      { eyebrow: 'Connection confirmed', passive });
    return;
  }
  if (state !== 'held') {
    setDialog({ type: 'expired' }, 'This ticket has ended', `
      <p>Head back to the board to see who’s available.</p>
      <div class="dialog-actions">${chairButton('dismiss', 'Back to the event board')}</div>`, { passive });
    return;
  }

  const ticketId = chair.ticket_id;
  const wording = asHost ? `Hold up this ticket so your guest can spot you.${chair.listen_in ? ' They may just want to listen, so make room in the circle.' : ''}`
    : `Look for ${hostLabel(chair)} with the same ticket.`;
  const action = practice ? chairButton('flip', asHost ? 'See guest’s ticket' : 'See host’s ticket')
    : chairButton('meet', asHost ? 'We met!' : 'We found each other', { id: chair.id });
  const secondary = practice ? chairButton('practice', 'Try another', { style: 'button-text' })
    : chairButton(asHost ? 'close-chair' : 'release', asHost ? 'Close invitation' : 'Give up my spot',
      { id: chair.id, style: 'button-text' });
  setDialog({ type: 'ticket', id: chair.id, ticketId, asHost, practice, chair }, asHost ? 'Your guest is coming' : 'Your spot is held', `
    ${asHost ? '' : `<div class="ticket-landmark">${locationLine(chair)}</div>`}
    <p class="ticket-directions">${wording}</p>
    ${pass(chair)}
    <div class="ticket-timer">Held for <strong data-until="${chair.held_until}" data-precise>${timeLeft(chair.held_until, true)}</strong></div>
    ${asHost ? '' : `<div class="opener"><strong>${chair.listen_in ? 'Just listening is fine. If you want a line' : 'First thing to say'}</strong><p>“${escapeHtml(chair.opener)}”</p></div>`}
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
    setDialog({ type: 'expired' }, 'Your invitation has closed', `<div class="dialog-actions">${chairButton('host', 'Post another invitation')}</div>`, { passive });
    return;
  }
  setDialog({ type: 'host-chair', id: chair.id }, 'Your invitation is open', `
    <div class="host-notice"><span class="status-dot"></span> On the event board</div>
    <h3 class="host-topic">${escapeHtml(chair.topic)}</h3>
    <div class="invitation-meta">${locationLine(chair)} <span>${chair.is_group ? 'Group chat' : 'One-to-one chat'}</span> <span data-until="${chair.expires_at}">${timeLeft(chair.expires_at)}</span></div>
    <p class="dialog-intro">When someone joins, both of you will see the same ticket here.</p>
    <div class="dialog-actions">${chairButton('share', 'Show event QR')}${chairButton('close-chair', 'Close invitation',
      { id: chair.id, style: 'button-text' })}</div>`, { eyebrow: 'Host view', passive });
}

async function showShare() {
  const url = eventUrl();
  setDialog({ type: 'share' }, 'Share the event board', `
    <p class="dialog-intro">Display this QR at check-in or share the link with attendees.</p>
    <div class="qr-frame"><canvas width="218" height="218" id="event-qr" role="img" aria-label="QR code for this event"></canvas><strong>${escapeHtml(eventName)}</strong></div>
    <label class="share-url">Event link <input id="share-url" value="${escapeHtml(url)}" readonly /></label>
    <div class="dialog-actions">${chairButton('copy', 'Copy event link')}</div>
    <details class="switch-event"><summary>Open another event board</summary>
      <form id="switch-event-form"><label>Event code<input name="event" placeholder="e.g. design-meetup" required
        pattern="[a-z0-9][a-z0-9\\-]{1,31}" maxlength="32" autocapitalize="none" /></label>
        <button class="button button-outline" type="submit">Open board</button>
      </form>
    </details>`, { eyebrow: 'Event QR' });
  const canvas = document.querySelector('#event-qr');
  try {
    const { default: QRCode } = await import('qrcode');
    await QRCode.toCanvas(canvas, url, { width: 218, margin: 4, color: { dark: '#20231b', light: '#ffffff' } });
  } catch {
    canvas.replaceWith(document.createTextNode('Use the event link below.'));
  }
}

// A claim can land while the host is showing the event QR or has the dialog closed.
// Switch straight to the matching ticket so both phones show it at the same moment.
function handOffToHost() {
  const yourChair = chairs.get(hostId);
  if (chairState(yourChair) !== 'held' || yourChair.ticket_id === announcedTicket) return false;
  announcedTicket = yourChair.ticket_id;
  showTicket(yourChair, { asHost: true });
  confetti();
  notify('Someone grabbed your invitation. They’re walking over now!');
  navigator.vibrate?.([140, 70, 140]);
  if (document.hidden) document.title = '✦ Your guest is coming · Spare Chair';
  return true;
}

function updateModal() {
  if (handOffToHost()) return;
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
    const safeMessage = error?.code === 'P0001'
      ? error.message.replace('in this room', 'at this event')
      : 'We couldn’t update the event board. Please try again.';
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
    notify('That invitation is no longer open.');
    return;
  }
  return mutate(button, () => changeChair(chair, 'claim', browserKey), (held) => {
    guestTicket = { id: held.id, code: held.ticket_id };
    showTicket(held);
    confetti();
  });
}

function change(button, action) {
  const chair = chairs.get(button.dataset.id);
  if (!chair) return;
  const asHost = chair.id === hostId;
  const onError = (message) => notify(action === 'meet' && message.startsWith('Only the host')
    ? 'Ask your host to tap “We met!”' : message);
  return mutate(button, () => changeChair(chair, action, browserKey), (updated) => {
    if (action === 'meet') {
      if (asHost) hostId = undefined;
      showTicket(updated, { asHost });
    } else {
      if (action === 'release') guestTicket = undefined;
      if (action === 'close') hostId = undefined;
      dialog.close();
      notify(action === 'release' ? 'Your spot is available again.' : 'Your invitation is closed.');
    }
  }, onError);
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
      button.textContent = 'Event link copied';
    } catch {
      field.focus();
      field.select();
      notify('Select and copy the event link.');
    }
  },
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (button && !button.disabled) void actions[button.dataset.action]?.(button);
});

document.addEventListener('submit', (event) => {
  if (event.target.id === 'switch-event-form') {
    event.preventDefault();
    const slug = event.target.elements.event.value.trim();
    if (eventPattern.test(slug)) location.assign(eventUrl(slug));
  }
  if (event.target.id !== 'host-form') return;
  event.preventDefault();
  const form = event.target;
  const fields = Object.fromEntries(new FormData(form));
  const values = { room: eventCode };
  for (const [name, value] of Object.entries(fields)) values[name] = value.trim();
  values.listenIn = values.company === 'group' && form.elements.listenIn.checked;
  values.spot = values.spot === 'other' ? values.spotOther : values.spot ?? '';

  const errorLine = form.querySelector('.form-error');
  const showError = (message) => {
    errorLine.textContent = message;
    errorLine.hidden = false;
  };
  if (!values.host || values.spot.length < 2 || values.topic.length < 4 || values.opener.length < 4) {
    showError(values.host ? 'Pick where you are.' : 'Add your name.');
    return;
  }
  errorLine.hidden = true;
  const requestId = form.dataset.requestId ??= crypto.randomUUID();
  void mutate(form.querySelector('[type="submit"]'), () => openChair(values, browserKey, requestId), (chair) => {
    hostId = chair.id;
    remember('spare-chair-name', values.host);
    remember('spare-chair-spot', values.spot);
    showHostChair(chair);
  }, showError);
});

document.addEventListener('change', (event) => {
  const form = event.target.form;
  if (form?.id !== 'host-form') return;
  if (event.target.name === 'pick') applyPick(form);
  if (event.target.name === 'company') {
    const listen = form.querySelector('.listen-option');
    listen.hidden = event.target.value !== 'group';
    if (listen.hidden && form.elements.listenIn.checked) {
      form.elements.listenIn.checked = false;
      form.elements.listenIn.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  if (event.target.name === 'spot') {
    const other = form.elements.spotOther;
    other.hidden = event.target.value !== 'other';
    other.required = !other.hidden;
    if (!other.hidden) other.focus();
  }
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

document.querySelector('#home-link').href = eventUrl();
document.querySelector('#event-label').textContent = eventName;
board();
setInterval(tick, 1000);
if (live) {
  void refresh();
  void restoreMyChairs();
  watchChairs(eventCode, (chair) => {
    acceptChair(chair);
    board();
    updateModal();
  }, (status) => { if (status === 'SUBSCRIBED') void refresh(); });
  setInterval(() => { if (!document.hidden) void refresh(); }, 8000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      document.title = pageTitle;
      void refresh();
      void restoreMyChairs();
    }
  });
}

// A little celebration when a ticket is issued or two people meet.
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#2544d9', '#e6f251', '#ffcddc', '#ffd19e', '#c1f1e4', '#ded3ff'];
  for (let i = 0; i < 60; i += 1) {
    const bit = document.createElement('i');
    bit.className = 'confetti';
    bit.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % colors.length]};--x:${(Math.random() - .5) * 200}px;--r:${Math.random() * 720}deg;animation-duration:${1.4 + Math.random()}s;animation-delay:${Math.random() * .25}s`;
    document.body.append(bit);
    bit.addEventListener('animationend', () => bit.remove());
  }
}

