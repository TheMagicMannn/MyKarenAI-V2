# MyKaren — Product Requirements Document

**Last Updated**: 2026-05-08
**Version**: 1.0.0

---

## Overview
MyKaren is a self-help consumer & family justice mobile app that helps everyday people generate AI-powered complaint letters and get answers to legal questions — without needing a lawyer.

---

## Architecture

### Tech Stack
- **Frontend**: Expo SDK 54 (managed workflow), Expo Router v6, TypeScript, React Native
- **Backend**: FastAPI (Python), MongoDB
- **AI**: OpenAI gpt-4o-mini via `emergentintegrations` library (Emergent Universal Key)
- **Auth**: JWT (python-jose) + bcrypt (passlib)
- **State**: Context API + @tanstack/react-query v5 + Zustand
- **Storage**: expo-secure-store (native) + localStorage fallback (web)

### File Structure
```
/app
├── backend/
│   ├── server.py              # FastAPI app with all API endpoints
│   └── .env                   # MONGO_URL, JWT_SECRET, EMERGENT_LLM_KEY
└── frontend/
    ├── app/
    │   ├── _layout.tsx          # Root layout + auth guard
    │   ├── (auth)/              # Login + Signup screens
    │   ├── (tabs)/              # Home + History + Settings tabs
    │   ├── interview/[category].tsx  # Dynamic interview form
    │   ├── letter/[id].tsx      # Letter preview + copy/share
    │   ├── custody.tsx          # Custody Copilot AI chat
    │   └── paywall.tsx          # Subscription plans
    └── src/
        ├── context/AuthContext.tsx  # Auth state + JWT storage
        ├── api/client.ts           # API client
        └── constants.ts            # Colors, categories, questions
```

---

## Core Requirements (Static)

### 1. Authentication
- Email/password registration and login
- JWT tokens stored securely (expo-secure-store on native, localStorage on web)
- 1 free letter credit on signup

### 2. Home Screen
- 8 problem category cards in 2-column grid:
  - Flight Issues (red) — FREE
  - Landlord/Repairs (blue) — FREE
  - Faulty Product (orange) — FREE
  - Custody Copilot (purple) — FAMILY PLAN
  - Work Issue (grey) — FREE
  - Insurance Denial (green) — PREMIUM
  - Banned from Service (yellow) — PREMIUM
  - Other Dispute (teal) — FREE
- Subscription tier badge in header

### 3. Interview & Letter Generation
- Dynamic form questions per category (5-10 fields)
- AI generates formal complaint letters citing real laws (EC261, Magnuson-Moss, etc.)
- Generation uses OpenAI gpt-4o-mini
- Letters stored in MongoDB per user
- Copy/Share functionality

### 4. Custody Copilot
- AI chat interface for custody Q&A
- Requires Family Plan subscription
- Persistent session IDs for conversation history

### 5. Subscription System (MOCK)
- Plans: Free, Consumer ($4.99/mo), Family ($9.99/mo)
- Mock subscription upgrade via /api/subscription/update
- Letter credits system (5 credits = $9.99 mock)

---

## What's Been Implemented

### 2026-05-08 — MVP Complete
- ✅ Full auth system (register/login/logout/JWT)
- ✅ 8-category home screen with 2-column grid
- ✅ Dynamic interview forms per category
- ✅ AI letter generation (gpt-4o-mini) with real legal citations
- ✅ Letter preview with copy/share
- ✅ Letter history with timestamps
- ✅ Custody Copilot AI chat (premium)
- ✅ Paywall with Consumer + Family plan options
- ✅ Settings with subscription info, credits, logout
- ✅ Mock subscription upgrade flow
- ✅ Web compatibility (localStorage fallback for SecureStore)
- ✅ Backend: 12/12 API endpoints tested

---

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | /api/auth/register | No | Register with email/password |
| POST | /api/auth/login-json | No | Login, get JWT token |
| GET | /api/auth/me | Yes | Get current user profile |
| POST | /api/letters/generate | Yes | Generate AI complaint letter |
| GET | /api/letters/history | Yes | Get user's letter history |
| GET | /api/letters/{id} | Yes | Get specific letter |
| POST | /api/custody/chat | Yes | Custody Copilot AI chat |
| POST | /api/subscription/update | Yes | Mock subscription upgrade |
| POST | /api/credits/add | Yes | Mock add 5 letter credits |

---

## Subscription Tiers

| Feature | Free | Consumer ($4.99/mo) | Family ($9.99/mo) |
|---------|------|---------------------|-------------------|
| Flight, Landlord, Product, Work, Other | 1 free, then credits | Unlimited | Unlimited |
| Insurance, Banned | Credits only | — | Unlimited |
| Custody Copilot | — | — | ✅ |
| Letter History | ✅ | ✅ | ✅ |

---

## Prioritized Backlog

### P0 — Ready for Production
- Real payment processing (RevenueCat or Stripe)
- Email verification on signup
- Push notifications for letter reminders

### P1 — High Value
- PDF generation/export
- Document OCR scanning (Vision Camera)
- On-device LLM for offline Custody Q&A
- Clerk authentication (Google/Apple sign-in)
- Pinecone vector search for regulation retrieval

### P2 — Nice to Have
- Violation reporter for custody orders
- Legal calendar with custody schedule
- Multi-language support
- Letter templates by country/jurisdiction
- SST/AWS serverless migration

---

## Legal & Compliance
- "MyKaren is a self-help tool, not a law firm" disclaimer on every screen
- Privacy policy and terms in Settings
- Data encrypted in transit (HTTPS) and at rest (MongoDB)
