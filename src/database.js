import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const live = Boolean(url && key);

const client = live ? createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
}) : null;

async function result(query) {
  const { data, error } = await query.abortSignal(AbortSignal.timeout(9000));
  if (error) throw error;
  return data;
}

export function loadChairs(room) {
  return result(client.from('spare_chairs').select('*')
    .eq('room', room)
    .order('created_at', { ascending: false })
    .limit(120));
}

export function myChairs(room, browserKey) {
  return result(client.rpc('spare_chair_mine', { p_room: room, p_key: browserKey }));
}

export async function openChair(values, browserKey, requestId) {
  const params = {
    p_id: requestId,
    p_room: values.room,
    p_host: values.host,
    p_spot: values.spot,
    p_topic: values.topic,
    p_opener: values.opener,
    p_category: values.category,
    p_key: browserKey,
    p_is_group: values.company === 'group',
  };
  try {
    return await result(client.rpc('spare_chair_open', { ...params, p_listen_in: values.listenIn }));
  } catch (error) {
    // Projects without the listen-in migration still accept the invitation.
    if (error?.code !== 'PGRST202') throw error;
    return result(client.rpc('spare_chair_open', params));
  }
}

export function changeChair(chair, action, browserKey) {
  return result(client.rpc('spare_chair_change', {
    p_id: chair.id,
    p_key: browserKey,
    p_action: action,
    p_ticket: chair.ticket_id ?? null,
  }));
}

export function watchChairs(room, onChange, onStatus) {
  const subscription = client.channel(`chairs-${room}`, {
    config: { postgres_changes_options: { wait: true } },
  }).on('postgres_changes', {
    event: '*',
    schema: 'public',
    table: 'spare_chairs',
    filter: `room=eq.${room}`,
  }, ({ new: chair }) => {
    if (chair?.id) onChange(chair);
  }).subscribe(onStatus);
  return () => client.removeChannel(subscription);
}
