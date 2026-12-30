# Samra Architect

Static multi-page website with Firebase client SDK, Hosting, and Cloud Functions setup.

## Project layout

- `frontend/` contains the public website, assets, Vite build setup, and Firebase client modules.
- `backend/` is the Cloud Functions source and backend application folder.
- Root Firebase configuration, Firestore and Storage rules, indexes, and this README stay outside Hosting.

Firebase Hosting serves only `frontend/dist`. It does not publish the backend source, environment files, or root configuration.

## Prerequisites

- Node.js 22.12 or newer within major version 22
- A Firebase project with the Blaze plan enabled for Cloud Functions deployment
- Firebase CLI (`npx firebase-tools`)

## Configure Firebase

1. In the Firebase console, create or select a project and register a Web App.
2. Copy `frontend/.env.example` to `frontend/.env.local` and replace each placeholder with the Web App's Firebase configuration. These web-app settings are public client identifiers, not private credentials. Restrict the API key to the required Firebase APIs and your production HTTP referrers in Google Cloud; never put service-account keys or other private credentials in `frontend/`.
3. In Authentication, enable the Email/Password provider for administrators. Create the intended administrator account through the Firebase console or a trusted invitation workflow, and verify its email. Public customers do not sign in; each booking uses a private access token in the customer's checkout session. The application has no public admin registration flow.
4. Replace the placeholder project ID in `.firebaserc` with your Firebase project ID, or select a project with `npx firebase-tools use --add`.
5. Create the Firestore database and Storage bucket in the console if they do not already exist. Direct Firestore client access is denied; Storage rules permit public image reads and validated admin image uploads. Payment screenshots are written by a callable backend function and are readable only by admins.

The client SDK exports the initialized app, Authentication, Firestore, Storage, and the `us-central1` Functions client from `frontend/src/firebase.js`. Import it only in features that need Firebase; the existing static pages do not require Firebase configuration to load.

The public pricing page and booking estimates read the active service catalogue from `getPublicSiteData`; checkout quotes and UPI details are calculated or loaded again by Cloud Functions. Public bookings return a high-entropy access token; only its hash is stored with the booking. Customer status and invoice requests require that token, and payment screenshots are validated and stored by a callable function. Browser-submitted prices are not used to determine bookings or payment amounts.

## Admin access

- The admin page is `frontend/admin.html`; it is intentionally omitted from public site navigation. Its URL is not the security boundary.
- The page only reveals the dashboard after Firebase Authentication succeeds, a freshly refreshed ID token contains the boolean custom claim `admin: true`, and the protected `verifyAdminAccess` callable accepts the request.
- The backend checks the claim independently. Direct Firestore access is denied; Storage access is limited to public image reads and validated admin uploads.
- There is no public admin registration or client-side claim assignment.

To grant the initial admin claim, first create and email-verify the account in Firebase Authentication. Then authenticate the operator environment using Application Default Credentials with permission to manage Firebase Authentication users, and run from `backend/`:

```powershell
npm run admin:claim -- --email admin@example.com --project-id your-real-project-id --action grant --confirm
```

Only run this script from a trusted operator environment. It requires an explicit project ID, an existing verified account, and `--confirm`; credentials must not be stored in this repository. To revoke access, use `--action revoke` with the same explicit project and confirmation flags. The affected user must refresh their ID token or sign in again for claim changes to take effect.

## Local development and build

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

Set the project-specific values in `.env.local` before importing the Firebase client module. To produce all five static pages for Hosting:

```powershell
npm run build
```

The build output is `frontend/dist/`.

Install backend dependencies before deploying Functions:

```powershell
cd ../backend
npm install
```

Set `STORAGE_BUCKET_NAME` to the bucket name shown in Firebase Storage (without a `gs://` prefix) when prompted for the Cloud Functions parameter. `backend/.env.example` documents the local/emulator value; copy it to a project-specific ignored dotenv file and replace the placeholder before running the Functions emulator.

Seed the initial service catalogue and public UPI setting from a trusted operator environment authenticated with Application Default Credentials:

```powershell
npm run seed:services -- --project-id your-real-project-id
```

The seed operation only creates missing documents, preserving service prices changed later by an admin. Review the public UPI ID in Firestore before accepting bookings.

## Firebase emulators, tests, and deployment

Use Firebase demo project IDs for local testing so emulator-only checks cannot contact a production project. Install dependencies from `frontend/` and `backend/`, then create the ignored Functions parameter file:

```powershell
Copy-Item backend/.env.example backend/.env.demo-samra-architect
# Set STORAGE_BUCKET_NAME=demo-samra-architect.firebasestorage.app in that file.
npx firebase-tools emulators:exec --project demo-samra-architect --only auth,functions,firestore,storage "npm --prefix backend run test:integration"
```

The integration check creates temporary emulator users and records, then exercises callable authorization, deny-all direct Firestore access, unauthenticated booking access tokens, server-priced booking creation, payment screenshot storage/review, booking cancellation/deletion, and invoice issuance/access. It must run with `emulators:exec` and the `demo-` project ID; it intentionally refuses other project IDs. It does not test the Firebase Console's Authentication provider settings or a live deployment.

Run the backend unit tests and frontend production build before deployment:

```powershell
npm --prefix backend test
npm --prefix frontend run build
```

For production, verify `.firebaserc` points to the intended real project and that its Firebase Authentication providers, Firestore database, Storage bucket, Blaze plan, verified admin account, and `STORAGE_BUCKET_NAME` parameter are configured. Review Firestore indexes and rules, confirm the frontend environment file has the matching public web-app configuration, and complete the emulator and build checks above. Then deploy rules/indexes first and Functions/Hosting after the production build:

```powershell
npx firebase-tools deploy --only firestore:rules,firestore:indexes,storage --project your-real-project-id
npx firebase-tools deploy --only functions,hosting --project your-real-project-id
```

Never deploy with a demo project ID. Authentication configuration and providers are managed in the Firebase console. Do not deploy broad Firestore or Storage access rules; Firestore access is intentionally callable-only and Storage access is limited to the documented image paths.

## Database and backend

The backend uses these Firestore collections:

| Collection | Purpose and ownership |
| --- | --- |
| `bookings` | Sequential display booking number, customer name/email/phone, project location, service identifier, area, server-calculated quote, workflow status, and server timestamps. |
| `payments` | Booking reference, server-calculated amount, UTR, payment time, private screenshot path, review status, reviewer, and timestamps. |
| `invoices` | Booking/payment references, sequential server-issued invoice number, booking number snapshot, GST calculation, seller/bank/appearance snapshot, issuer, and issue timestamp. |
| `numberSequences` | Transactional counters for unique booking and invoice numbers. |
| `services` | Validated name, description, category, price, fixed/per-square-foot price type, active flag, sort order, and timestamps. |
| `portfolio` | Validated title, description, category, public managed-image path, year, publication flag, sort order, and timestamps. |
| `siteContent` | Validated title, subtitle/body, optional public managed-image path, publication flag, and timestamps. |
| `siteSettings` | Public business contact/payment settings and private invoice/GST settings. Public callables expose only public contact fields and the tax values needed to estimate a new booking. |
| `adminLogs` | Append-only backend audit records with actor UID, action, collection/document reference, minimal metadata, and timestamp. |

Firestore collections are created by Firestore when the first server-side document is written; this phase defines the collection names, callable operations, rules, and indexes without inserting sample business records. All direct Firestore client reads and writes are denied. Functions use the Admin SDK, validate inputs, require the admin custom claim for management operations, and record writes and audit entries atomically. `getPublicSiteData` exposes only active/published website fields; render content as text or sanitize it before rendering HTML.

The admin dashboard provides aggregate business statistics, paginated booking/customer views, and a unified Payments & invoices view with payment review actions, private screenshot review, issued invoice details, generated PDF downloads, and prefilled WhatsApp or Gmail messages. Display booking numbers and invoice numbers are assigned from separate Firestore counters in transactions, start at `0001`, and are never reused; Firebase booking document IDs remain the private references used by links and backend operations. Existing issued invoices retain their current numbers. The **Invoice & GST Settings** section configures GST inclusion/rate, seller identity, logo, bank details, invoice text/prefix, and PDF-download availability. Seller GSTIN is required when GST is enabled. GST settings are applied by the backend to new booking quotes; an issued invoice snapshots its quote tax and seller/appearance details so later edits do not rewrite historical invoices. It also provides validated service/pricing and portfolio/content CRUD, public site settings, and the signed-in administrator profile/password-reset action. Admins can cancel bookings or delete a booking and its related payment/invoice records. Payment approval/rejection is a dedicated admin-only callable with an audit record. Approval atomically changes the booking/payment statuses and creates the invoice record; rejection requires an audit reason and creates no invoice. Customer retrieval still requires the booking's private access token. Invoices require an approved payment and issued invoice record, and invoice amounts are checked against the approved booking and payment snapshots. Generic document writes remain limited to `services`, `portfolio`, `siteContent`, and `siteSettings`.

Public images may be read from `public/portfolio/`, `public/content/`, and `public/invoice/`; only admins can upload these image files, with a 10 MB general limit and a 2 MB invoice-logo limit. Invoice logos are retained so already-issued invoices keep their saved appearance. Payment screenshots are stored under `private/paymentScreenshots/` and are readable only by admins. Public customers submit a bounded base64 screenshot and booking access token to the callable; it validates the file signature, size, booking access, payment timestamp, and duplicate UTR before storing the screenshot and recording a pending-review payment. It never marks a payment approved or issues an invoice.

Run backend validation and authorization tests from `backend/`:

```powershell
npm test
```

## Current scope

This project includes Firebase project configuration, reusable SDK initialization, protected admin sign-in, first-admin claim tooling, validated content management callables, audit logging, server-priced customer bookings with configurable GST, private payment evidence uploads, pending-review payment submissions, Firebase-backed booking and payment confirmation, issued invoice retrieval, and a downloadable customer invoice PDF. The end-to-end live Firebase workflow still requires configuration and testing in the target project.
