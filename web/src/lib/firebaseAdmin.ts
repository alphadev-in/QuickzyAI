import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

// Server-only access (bypasses security rules, so use only in API routes).
// Credentials come from FIREBASE_SERVICE_ACCOUNT_JSON (set as a secret), never from a committed file.
let app: App | null = null;

export function getAdminApp(): App {
  if (!app) {
    const existing = getApps()[0];
    if (existing) {
      app = existing;
    } else {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not set on the server');
      app = initializeApp({ credential: cert(JSON.parse(raw)) });
    }
  }
  return app;
}

export function getAdminDb(): Firestore {
  return getFirestore(getAdminApp());
}

export function getAdminAuth(): Auth {
  return getAuth(getAdminApp());
}
