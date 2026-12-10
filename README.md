# Spare Chair

Find a conversation you can walk right into. Built at Supabase Builder Day Seoul.

[Open the live app](https://hanugun.github.io/spare-chair/)

1. A host posts an invitation for themselves or a group, with a topic, meeting landmark and first line.
2. A guest gets a ticket. Both phones show the same symbol and four-character code.
3. The guest walks over. Either of them can tap **We met!** to close the invitation.

Groups can mark **Listening is welcome**, so a guest can join just to listen without having to talk. When someone claims an invitation, the host's screen jumps straight to the matching ticket, even if it's showing the event QR.

Hosts can share the event QR and shuffle conversation prompts. A hold lasts up to three minutes and invitations expire after 20 minutes. The practice flow lets people try both sides of the ticket at any time.

## Run locally

1. Create a Supabase project and apply the files in `supabase/migrations/` in order.
2. Copy `.env.example` to `.env.local` and set the project URL and publishable API key.
3. Run `npm ci` and `npm run dev`. Without configuration, the practice flow is available.

Supabase Postgres keeps the invitations and issues each ticket inside a row lock. The browser watches Postgres Changes and refreshes periodically to recover after lost connections. Row-level security and restricted functions protect write operations. Attendees use a nickname and a public meeting landmark. A browser-only key identifies the host and guest without a signup.

GitHub Pages builds from `main`. For your own deployment, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as repository variables and enable GitHub Actions as the Pages source.

## Artwork

The chair and favicon in `public/` use the built-in image generation tool. The prompt was:

> A single ultramarine / electric cobalt blue powder-coated steel folding chair, the kind found at a casual meetup, with a gracefully rounded rectangular back and seat. Photorealistic design-catalog product cutout with realistic textured enamel and subtle studio highlights. It should look slightly playful through pose and color.
> Square, isolated, centered, all four legs fully in frame, straight upright chair in a 3/4 front view angled very slightly left, generous safe area. One object only. Genuine transparent alpha. No floor, no frame, no graphics, no text, no logos, no cast shadow beyond chair silhouette.
