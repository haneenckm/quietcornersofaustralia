# Quiet Corners of Australia

A modern, professional, fully responsive accommodation website for **Quiet Corners of Australia** — peaceful shared accommodation for healthcare professionals in Woodchester, South Australia.

Built with HTML5, CSS3, and vanilla JavaScript. No WordPress, Elementor, or framework dependencies.

## Features

- **Fully responsive** — Mobile-first design for desktop, tablet, and mobile
- **Premium countryside aesthetic** — Sage green, warm cream, and wood-inspired palette
- **10 complete sections** — Hero, About, Features, Nature, Pricing, Gallery, Agencies, Testimonials, Contact, Booking
- **SEO optimized** — Semantic HTML, meta tags, Open Graph, and JSON-LD structured data
- **Accessible** — ARIA labels, focus states, reduced-motion support
- **Interactive** — Sticky header, scroll reveal animations, testimonial slider, form validation
- **Fast loading** — Local assets, no build step required

## Project Structure

```
quiet2/
├── index.html              # Main page
├── README.md
├── css/
│   ├── reset.css           # CSS reset
│   ├── variables.css       # Brand design tokens
│   ├── layout.css          # Global layout, buttons, forms
│   ├── components.css      # Section-specific styles
│   └── responsive.css      # Breakpoint overrides
├── js/
│   └── main.js             # Navigation, animations, slider, forms
└── assets/
    ├── icons/              # Logo and favicon
    └── images/             # Hero, gallery, and property photos
```

## Quick Start

### Open directly

Double-click `index.html` or open in your browser.

### Local development server (recommended)

```bash
cd quiet2
python -m http.server 8765
```

Visit [http://localhost:8765](http://localhost:8765)

Or with Node.js:

```bash
npx serve .
```

## Customization

### Replace placeholder contact details

Update phone and email in `index.html`:

- Phone: `+61 434 629 664`
- Email: `info@quietcornersofaustralia.com`

### Add real photography

Replace SVG placeholders in `assets/images/` with JPG or WebP photos.

### Brand colors

Edit `css/variables.css`.

## Backend (iCal sync, availability & admin)

The site includes a Node.js backend in `server/` for live Airbnb calendar sync, availability checks, and the protected host dashboard.

```bash
cd server
cp .env.example .env   # set ADMIN_PHONE, ADMIN_PASSWORD, JWT_SECRET
npm install
npm start
```

- **Website:** http://localhost:3000
- **Host Dashboard:** http://localhost:3000/admin

**Default admin login** (change in `server/.env` before production):

| Field | Default value |
|-------|----------------|
| Phone | `+61402745853` |
| Password | `changeme` |

There is no separate username — sign in with your phone number and password. The admin account is created once on first server start and stored in `server/data/store.json`. To reset credentials, delete the `admin_users` array in that file and restart the server with new values in `.env`.

The backend syncs three Airbnb iCal feeds every 15 minutes, merges Double Room A/B availability into a single “Double Room” product, and exposes REST APIs used by the booking calendar and price estimator.

## Deployment

For production, run the Node server (or deploy to Railway, Render, Fly.io, etc.) so `/api/*` and `/admin` routes are available. Static-only hosting works for the brochure pages but not for live availability or admin features.

Upload the entire folder to any static host (Netlify, Vercel, GitHub Pages) for frontend-only preview. No build step required.

---

**Quiet Corners of Australia** — A quiet place to stay. A better place to be.
