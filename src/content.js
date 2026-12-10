export const categories = {
  play: { label: 'Side quest', symbol: '✦' },
  build: { label: 'Builder talk', symbol: '▦' },
  chill: { label: 'Low-key', symbol: '◒' },
};

export const landmarks = ['Coffee station', 'Entrance', 'Stage', 'Demo tables', 'Snacks'];

export const prompts = {
  play: [
    ['Pitch your worst startup idea', 'I’m pitching a subscription service for lost socks. What’s yours?'],
    ['Invent a tiny superpower', 'I’d like the power to find a free outlet. What would you pick?'],
    ['Give Seoul a new mascot', 'My vote is a pigeon with a tiny laptop. What’s your pitch?'],
    ['Defend a harmless hot take', 'I think every meal should end with fries. What’s your hot take?'],
  ],
  build: [
    ['Show me the weirdest part of your build', 'What’s one thing in your app you’re itching to show someone?'],
    ['Trade a tool we actually use', 'What’s one tiny tool that saves you time every week?'],
    ['Debug it together', 'Tell me what you thought would happen, and then what actually happened.'],
    ['Tell me what surprised you today', 'What’s something you learned here that you want to try next?'],
  ],
  chill: [
    ['Swap a small win from this week', 'What’s one good thing that happened this week? Tiny wins count.'],
    ['Trade Seoul food picks', 'Where would you take a friend for their first meal in Seoul?'],
    ['Teach me a random fact', 'What’s one oddly specific thing you learned recently?'],
    ['Take a five-minute breather', 'How’s your evening going so far?'],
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
