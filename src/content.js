// Every topic should be easy to answer for someone who feels shy.
// The first one in each list is the gentlest and shows up by default.
export const categories = {
  chill: { label: 'Easygoing', symbol: '◒' },
  build: { label: 'Building stuff', symbol: '▦' },
  play: { label: 'Just for fun', symbol: '✦' },
};

export const landmarks = ['Coffee station', 'Entrance', 'Stage', 'Demo tables', 'Snacks'];

export const prompts = {
  chill: [
    ['Just saying hi', 'Hi! How’s your evening going?'],
    ['What brought you here tonight?', 'What made you come out tonight?'],
    ['Are you from Seoul?', 'Are you from Seoul, or just visiting?'],
    ['Taking a little break', 'Mind if I hang out here for a minute?'],
  ],
  build: [
    ['What are you working on?', 'What are you building these days?'],
    ['First time at Builder Day?', 'Is this your first Builder Day?'],
    ['A tool you like', 'Any app or tool you’ve been enjoying lately?'],
    ['Favorite part of tonight', 'What’s been the best part of tonight so far?'],
  ],
  play: [
    ['Good food in Seoul', 'Had anything really good to eat in Seoul lately?'],
    ['Coffee or tea?', 'Are you more of a coffee or a tea person?'],
    ['Weekend plans', 'Doing anything fun this weekend?'],
    ['An app you use every day', 'What’s an app you open every single day?'],
  ],
};

export const practiceChairs = Object.entries(categories).map(([category], index) => {
  const [topic, opener] = prompts[category][0];
  return {
    id: `practice-${category}`,
    room: 'practice',
    host_name: ['Mina', 'Jules', 'Dani'][index],
    spot: ['Coffee table', 'Blue demo sign', 'Window seats'][index],
    topic,
    opener,
    category,
    is_group: category === 'play',
    listen_in: category === 'play',
    state: 'open',
    practice: true,
  };
});

const signals = [
  { icon: '✦', name: 'Blue Star', color: 'star' },
  { icon: '◉', name: 'Pink Orbit', color: 'orbit' },
  { icon: '◆', name: 'Lime Diamond', color: 'diamond' },
  { icon: '✿', name: 'Orange Bloom', color: 'bloom' },
  { icon: '☾', name: 'Lilac Moon', color: 'moon' },
  { icon: '≋', name: 'Teal Wave', color: 'wave' },
];

export function ticketSignal(ticketId) {
  const index = Number.parseInt(ticketId.slice(-2), 16) % signals.length;
  return { ...signals[index], code: ticketId.slice(0, 4).toUpperCase() };
}

export function chairState(chair, now = Date.now()) {
  if (!chair || (chair.expires_at && Date.parse(chair.expires_at) <= now)) return 'expired';
  if (chair.state === 'held' && Date.parse(chair.held_until) <= now) return 'open';
  return chair.state;
}

export function timeLeft(instant, precise = false) {
  const seconds = Math.max(0, Math.ceil((Date.parse(instant) - Date.now()) / 1000));
  if (precise) return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return `${Math.max(1, Math.ceil(seconds / 60))} min left`;
}
