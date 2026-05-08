# MyKaren — Product Requirements Document

**Last Updated**: 2026-05-08
**Version**: 1.1.0

---

## Overview
MyKaren is a self-help consumer & family justice mobile app that helps everyday people generate AI-powered complaint letters and get answers to legal questions — without needing a lawyer.

---

## Architecture

### Tech Stack
- **Frontend**: Expo SDK 54 (managed workflow), Expo Router v6, TypeScript, React Native
- **Backend**: FastAPI (Python), MongoDB
- **AI**: OpenAI gpt-4o-mini (letters/chat) + gpt-4o (OCR vision) via `emergentintegrations`
- **Auth**: JWT (python-jose) + bcrypt (passlib)
- **State**: Context API + @tanstack/react-query v5 + Zustand (scanner store)
- **Storage**: expo-secure-store (native) + localStorage fallback (web)
- **Document**: expo-image-picker, expo-image-manipulator, expo-print, expo-sharing

### File Structure
```
/app
├── backend/
│   ├── server.py              # FastAPI with all endpoints incl. /api/documents/extract
│   └── .env
└── frontend/
    ├── app/
    │   ├── _layout.tsx          # Root layout + auth guard + scanner route
    │   ├── (auth)/              # Login + Signup
    │   ├── (tabs)/              # Home + History + Settings
    │   ├── interview/[category].tsx  # Dynamic form + Scan button + doc banner
    │   ├── letter/[id].tsx      # Letter preview + Copy/Share/PDF/History
    │   ├── custody.tsx          # Custody Copilot AI chat
    │   ├── scanner.tsx          # Document scanner (camera/gallery → GPT-4o OCR)
    │   └── paywall.tsx          # Subscription plans
    └── src/
        ├── context/AuthContext.tsx
        ├── api/client.ts           # incl. extractDocument()
        ├── store/scannerStore.ts   # Zustand store for OCR results
        └── constants.ts
```

---

## Core Requirements (Static)

### 1. Authentication
- Email/password registration and login
- JWT tokens stored securely (expo-secure-store on native, localStorage on web)
- 1 free letter credit on signup

### 2. Home Screen
- 8 problem category cards in 2-column grid with animated press scale
- Free: Flight Issues, Landlord/Repairs, Faulty Product, Work Issue, Other Dispute
- Premium: Custody Copilot (family), Insurance Denial, Banned from Service

### 3. Interview & Letter Generation
- Dynamic form questions per category (5-10 fields)
- "Scan Document" button in header + CTA card in form
- Document context automatically enriches AI prompt with specific clauses
- AI generates formal complaint letters citing real laws
- Letters stored in MongoDB per user

### 4. Document Scanner (v1.1)
- Camera or Photo Library image picker
- Image compressed to 1200px via expo-image-manipulator
- GPT-4o Vision extracts: document_type, extracted_text, key_clauses, parties, dates, financials, summary
- Result stored in Zustand scannerStore, read by interview screen
- "Document Attached" banner shows in interview form
- Document context sent with letter generation for clause-specific citations
- Works for: lease agreements, custody orders, insurance policies, employment contracts, receipts, legal notices

### 5. PDF Export (v1.1)
- Styled HTML template with MY KAREN branding
- Generated via expo-print → printToFileAsync
- Shared via expo-sharing (system share sheet) → email, save to Files, AirDrop
- Web fallback: Share API text fallback

### 6. Custody Copilot
- AI chat interface for family law Q&A
- Requires Family Plan subscription

### 7. Subscription System (MOCK)
- Plans: Free, Consumer ($4.99/mo), Family ($9.99/mo)
- Mock subscription upgrade (no real payment yet)

---

## What's Been Implemented

### 2026-05-08 v1.0 — MVP
- ✅ Full auth system (register/login/logout/JWT)
- ✅ 8-category home screen with 2-column grid
- ✅ Dynamic interview forms per category
- ✅ AI letter generation (gpt-4o-mini) with real legal citations
- ✅ Letter preview with Copy/Share
- ✅ Letter history with timestamps
- ✅ Custody Copilot AI chat (Family Plan)
- ✅ Paywall with Consumer + Family plan options
- ✅ Mock subscription upgrade flow
- ✅ Web compatibility (localStorage fallback)

### 2026-05-08 v1.1 — PDF Export + OCR Scanner
- ✅ Document Scanner screen (`/scanner`) with camera + gallery picker
- ✅ GPT-4o Vision OCR endpoint (`POST /api/documents/extract`)
- ✅ Structured extraction: type, text, clauses, parties, dates, financials, summary
- ✅ Zustand scannerStore for cross-screen state
- ✅ "Scan Document" button in interview header + CTA card
- ✅ "Document Attached" banner with remove option
- ✅ Document context injected into letter generation prompt
- ✅ PDF export with styled HTML template
- ✅ System share sheet (email, Files, etc.) for PDF
- ✅ app.json updated with camera/photo library permissions (iOS + Android)
- ✅ All packages updated to Expo SDK 54 compatible versions

---

## API Endpoints

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | /api/auth/register | No | Register |
| POST | /api/auth/login-json | No | Login, get JWT |
| GET | /api/auth/me | Yes | Current user profile |
| POST | /api/letters/generate | Yes | AI letter (with optional doc context) |
| GET | /api/letters/history | Yes | User's letters |
| GET | /api/letters/{id} | Yes | Specific letter |
| POST | /api/documents/extract | Yes | OCR via GPT-4o Vision |
| POST | /api/custody/chat | Yes | Custody Copilot AI chat |
| POST | /api/subscription/update | Yes | Mock subscription upgrade |
| POST | /api/credits/add | Yes | Mock add 5 letter credits |

---

## Prioritized Backlog

### P0 — Ready for Production
- Real payment processing (RevenueCat with product IDs: mykaren_consumer_monthly, mykaren_family_monthly)
- Email verification on signup
- Multi-page document scanning (stitch pages)

### P1 — High Value
- Clerk authentication (Google/Apple sign-in)
- Custody schedule calendar (react-native-calendars)
- Multi-page PDF generation
- Push notifications for letter reminders

### P2 — Nice to Have
- On-device LLM fallback (offline custody Q&A)
- Violation reporter for custody orders
- SST/AWS serverless migration
- Multi-language support
