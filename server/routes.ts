import crypto from 'crypto';
import express, { Express, Request, Response } from 'express';
import {
  AuthedRequest,
  clearSessionCookie,
  getRequestUser,
  requireAdmin,
  requireAuth,
  setSessionCookie,
} from './auth';
import { db, hashPassword, sanitizeUser, verifyPassword } from './db';
import {
  isEmailConfigured,
  sendAdminPendingPaymentEmail,
  sendPasswordResetEmail,
  sendPaymentApprovedEmail,
  sendWelcomeEmail,
} from './email';
import { createRateLimiter } from './security';
import { isValidPlanId, PAID_PLAN_LIST, PLANS } from './plans';
import {
  InvoiceDetails,
  PaymentRecord,
  PaymentSettings,
  PlanId,
  SubscriptionStatus,
  UserRole,
} from '../src/types';

function sanitizeInvoiceDetails(raw: unknown): InvoiceDetails | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const clean = (v: unknown, max = 140) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
  const details: InvoiceDetails = {
    companyName: clean(obj.companyName, 140),
    vatNumber: clean(obj.vatNumber, 30),
    taxOffice: clean(obj.taxOffice, 80),
    address: clean(obj.address, 180),
  };
  if (!details.companyName && !details.vatNumber && !details.taxOffice && !details.address) {
    return undefined;
  }
  return details;
}

function isStripeConfigured(): boolean {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim();
  return key.startsWith('sk_');
}

function isVivaConfigured(): boolean {
  const clientId = (process.env.VIVA_CLIENT_ID || '').trim();
  const clientSecret = (process.env.VIVA_CLIENT_SECRET || '').trim();
  const sourceCode = (process.env.VIVA_SOURCE_CODE || '').trim();
  return Boolean(clientId && clientSecret && sourceCode);
}

function getVivaHosts(): { accountsHost: string; apiHost: string; checkoutHost: string } {
  const isDemo = (process.env.VIVA_DEMO_MODE || '').trim().toLowerCase() === 'true';
  return isDemo
    ? {
        accountsHost: 'https://demo-accounts.vivapayments.com',
        apiHost: 'https://demo-api.vivapayments.com',
        checkoutHost: 'https://demo.vivapayments.com',
      }
    : {
        accountsHost: 'https://accounts.vivapayments.com',
        apiHost: 'https://api.vivapayments.com',
        checkoutHost: 'https://www.vivapayments.com',
      };
}

function getBaseUrl(req: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/$/, '');
  if (configured && configured !== 'MY_APP_URL') return configured;
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = req.headers.host || 'localhost:3000';
  return `${proto}://${host}`;
}

async function getVivaAccessToken(): Promise<string> {
  const clientId = (process.env.VIVA_CLIENT_ID || '').trim();
  const clientSecret = (process.env.VIVA_CLIENT_SECRET || '').trim();
  const { accountsHost } = getVivaHosts();
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  const res = await fetch(`${accountsHost}/connect/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });

  const data = (await res.json()) as { access_token?: string; error?: string };
  if (!res.ok || !data.access_token) {
    throw new Error(data.error || 'Αποτυχία αυθεντικοποίησης με Viva.com.');
  }
  return data.access_token;
}

async function createVivaCheckoutOrder(params: {
  planId: PlanId;
  amountEur: number;
  userEmail: string;
  userName: string;
  paymentId: string;
}): Promise<{ orderCode: string; checkoutUrl: string }> {
  const token = await getVivaAccessToken();
  const { apiHost, checkoutHost } = getVivaHosts();
  const sourceCode = (process.env.VIVA_SOURCE_CODE || '').trim();
  const plan = PLANS[params.planId];

  const orderBody = {
    amount: Math.round(params.amountEur * 100),
    customerTrns: `DataInsight Pro — ${plan.name}`,
    customer: {
      email: params.userEmail,
      fullName: params.userName,
      countryCode: 'GR',
      requestLang: 'el-GR',
    },
    sourceCode,
    merchantTrns: params.paymentId,
    allowRecurring: plan.billingType === 'monthly',
    paymentTimeout: 1800,
    disableCash: true,
    disableWallet: false,
  };

  const res = await fetch(`${apiHost}/checkout/v2/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(orderBody),
  });

  const data = (await res.json()) as { orderCode?: number | string; message?: string };
  if (!res.ok || !data.orderCode) {
    throw new Error(data.message || 'Αποτυχία δημιουργίας παραγγελίας Viva.com Smart Checkout.');
  }

  const orderCode = String(data.orderCode);
  return {
    orderCode,
    checkoutUrl: `${checkoutHost}/web/checkout?ref=${encodeURIComponent(orderCode)}`,
  };
}

async function verifyVivaTransactionServerSide(transactionId: string): Promise<{
  verified: boolean;
  statusId?: string;
  amount?: number;
  orderCode?: string;
  merchantTrns?: string;
}> {
  if (!isVivaConfigured() || !transactionId) return { verified: false };
  try {
    const token = await getVivaAccessToken();
    const { apiHost } = getVivaHosts();
    const res = await fetch(
      `${apiHost}/checkout/v2/transactions/${encodeURIComponent(transactionId)}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) return { verified: false };
    const tx = (await res.json()) as {
      statusId?: string;
      amount?: number;
      orderCode?: number | string;
      merchantTrns?: string;
    };
    return {
      verified: tx.statusId === 'F',
      statusId: tx.statusId,
      amount: typeof tx.amount === 'number' ? tx.amount : undefined,
      orderCode: tx.orderCode ? String(tx.orderCode) : undefined,
      merchantTrns: tx.merchantTrns ? String(tx.merchantTrns) : undefined,
    };
  } catch (err) {
    console.error('[Viva] Server-side transaction verification failed:', err);
    return { verified: false };
  }
}

async function createStripeCheckoutSession(params: {
  planId: PlanId;
  amountEur: number;
  userId: string;
  userEmail: string;
  paymentId: string;
  baseUrl: string;
}): Promise<{ id: string; url: string }> {
  const secretKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const plan = PLANS[params.planId];
  const isSubscription = plan.billingType === 'monthly';

  const body = new URLSearchParams();
  body.set('mode', isSubscription ? 'subscription' : 'payment');
  body.set('customer_email', params.userEmail);
  body.set('success_url', `${params.baseUrl}/?payment=success&session_id={CHECKOUT_SESSION_ID}`);
  body.set('cancel_url', `${params.baseUrl}/?payment=cancelled`);
  body.set('line_items[0][quantity]', '1');
  body.set('line_items[0][price_data][currency]', 'eur');
  body.set('line_items[0][price_data][unit_amount]', String(Math.round(params.amountEur * 100)));
  body.set('line_items[0][price_data][product_data][name]', `DataInsight Pro — ${plan.name}`);
  body.set('line_items[0][price_data][product_data][description]', plan.description);
  if (isSubscription) {
    body.set('line_items[0][price_data][recurring][interval]', 'month');
  }
  body.set('metadata[userId]', params.userId);
  body.set('metadata[planId]', params.planId);
  body.set('metadata[paymentId]', params.paymentId);

  const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const data = (await response.json()) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };
  if (!response.ok || !data.id || !data.url) {
    throw new Error(data.error?.message || 'Αποτυχία δημιουργίας Stripe Checkout Session.');
  }
  return { id: data.id, url: data.url };
}

function verifyStripeWebhookSignature(
  rawBody: Buffer,
  sigHeader: string,
  webhookSecret: string
): boolean {
  const parts: Record<string, string> = {};
  for (const item of sigHeader.split(',')) {
    const [k, v] = item.split('=');
    if (k && v) parts[k.trim()] = v.trim();
  }
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;

  // Replay-attack protection: reject webhook signatures older/newer than 5 minutes
  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds) || Math.abs(Math.floor(Date.now() / 1000) - tsSeconds) > 300) {
    return false;
  }

  const signedPayload = `${timestamp}.${rawBody.toString('utf-8')}`;
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload)
    .digest('hex');
  const sigBuf = Buffer.from(v1);
  const expBuf = Buffer.from(expected);
  return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
}

export function registerStripeWebhookRoute(app: Express): void {
  app.post(
    '/api/billing/webhook',
    express.raw({ type: 'application/json' }),
    async (req: Request, res: Response) => {
      try {
        const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
        if (!webhookSecret) {
          res.status(503).json({ error: 'STRIPE_WEBHOOK_SECRET is not configured' });
          return;
        }
        const sigHeader = String(req.headers['stripe-signature'] || '');
        const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));

        if (!verifyStripeWebhookSignature(rawBody, sigHeader, webhookSecret)) {
          res.status(400).json({ error: 'Invalid Stripe signature' });
          return;
        }

        const event = JSON.parse(rawBody.toString('utf-8')) as {
          type?: string;
          data?: {
            object?: {
              id?: string;
              customer_email?: string;
              metadata?: { userId?: string; planId?: string; paymentId?: string };
            };
          };
        };

        if (event.type === 'checkout.session.completed') {
          const obj = event.data?.object;
          const userId = obj?.metadata?.userId;
          const planId = obj?.metadata?.planId;
          const paymentId = obj?.metadata?.paymentId;

          if (paymentId) {
            const existing = await db.findPaymentById(paymentId);
            if (existing && existing.status !== 'paid') {
              await db.updatePaymentStatus(paymentId, 'paid', 'Επιβεβαιώθηκε αυτόματα μέσω Stripe.');
              if (userId && isValidPlanId(planId)) {
                await db.grantPlanToUser(userId, planId);
                await db.addLog(
                  userId,
                  existing.userEmail,
                  'payment',
                  `Επιβεβαιωμένη πληρωμή Stripe (${existing.planName} — €${existing.amountEur})`
                );
                void sendPaymentApprovedEmail(
                  existing.userEmail,
                  existing.userName,
                  existing.planName,
                  existing.amountEur
                );
              }
            }
          }
        } else if (event.type === 'invoice.paid') {
          // Recurring monthly subscription renewal
          const email = event.data?.object?.customer_email;
          if (email) {
            const user = await db.findUserByEmail(email);
            if (user && user.plan === 'pro_monthly') {
              await db.grantPlanToUser(user.id, 'pro_monthly');
              await db.addLog(
                user.id,
                user.email,
                'payment',
                'Αυτόματη μηνιαία ανανέωση Pro Monthly (Stripe invoice.paid)'
              );
            }
          }
        }

        res.json({ received: true });
      } catch (err) {
        console.error('Error in /api/billing/webhook:', err);
        res.status(400).json({ error: 'Webhook error' });
      }
    }
  );
}

export function registerPlatformRoutes(app: Express, modelName: string): void {
  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: 'Πολλές αποτυχημένες προσπάθειες σύνδεσης. Δοκιμάστε ξανά σε 15 λεπτά.',
  });
  const registerLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Πολλές προσπάθειες εγγραφής από αυτή τη διεύθυνση. Δοκιμάστε ξανά σε λίγο.',
  });
  const passwordLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Πολλές προσπάθειες αλλαγής κωδικού. Δοκιμάστε ξανά αργότερα.',
  });

  // ---------------- AUTH ROUTES ----------------
  app.get('/api/auth/me', async (req: Request, res: Response) => {
    try {
      const [user, paymentSettings] = await Promise.all([
        getRequestUser(req),
        db.getPaymentSettings(),
      ]);
      res.json({
        user: user ? sanitizeUser(user) : null,
        plans: PAID_PLAN_LIST,
        freePlan: PLANS.free,
        vivaConfigured: isVivaConfigured(),
        stripeConfigured: isStripeConfigured(),
        paymentSettings,
      });
    } catch (err) {
      console.error('Error in /api/auth/me:', err);
      res.status(500).json({ error: 'Σφάλμα ελέγχου συνεδρίας.' });
    }
  });

  app.post('/api/auth/register', registerLimiter, async (req: Request, res: Response) => {
    try {
      const { name, email, password, acceptedTerms } = req.body ?? {};
      const cleanName = typeof name === 'string' ? name.trim() : '';
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const cleanPassword = typeof password === 'string' ? password : '';

      if (acceptedTerms === false) {
        res.status(400).json({
          error: 'Πρέπει να αποδεχτείτε τους Όρους Χρήσης και την Πολιτική Απορρήτου (GDPR).',
        });
        return;
      }
      if (cleanName.length < 2) {
        res.status(400).json({ error: 'Παρακαλώ εισάγετε το ονοματεπώνυμό σας (τουλάχιστον 2 χαρακτήρες).' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Παρακαλώ εισάγετε μια έγκυρη διεύθυνση email.' });
        return;
      }
      if (cleanPassword.length < 6) {
        res.status(400).json({ error: 'Ο κωδικός πρόσβασης πρέπει να έχει τουλάχιστον 6 χαρακτήρες.' });
        return;
      }

      const existing = await db.findUserByEmail(cleanEmail);
      if (existing) {
        res.status(409).json({ error: 'Υπάρχει ήδη λογαριασμός με αυτό το email.' });
        return;
      }

      const now = new Date().toISOString();
      const user = await db.createUser({
        id: `usr_${crypto.randomUUID().slice(0, 12)}`,
        email: cleanEmail,
        name: cleanName,
        passwordHash: hashPassword(cleanPassword),
        role: 'user',
        plan: 'free',
        credits: PLANS.free.credits,
        subscriptionStatus: 'inactive',
        subscriptionExpiresAt: null,
        isActive: true,
        createdAt: now,
        lastLoginAt: now,
      });

      await db.addLog(user.id, user.email, 'register', `Νέα εγγραφή χρήστη (${user.name})`);
      void sendWelcomeEmail(user.email, user.name);
      setSessionCookie(res, user.id);
      res.status(201).json({ user: sanitizeUser(user) });
    } catch (err) {
      console.error('Error in /api/auth/register:', err);
      res.status(500).json({ error: 'Αποτυχία εγγραφής λογαριασμού.' });
    }
  });

  app.post('/api/auth/login', loginLimiter, async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body ?? {};
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const cleanPassword = typeof password === 'string' ? password : '';

      if (!cleanEmail || !cleanPassword) {
        res.status(400).json({ error: 'Εισάγετε email και κωδικό πρόσβασης.' });
        return;
      }

      const user = await db.findUserByEmail(cleanEmail);
      if (!user || !verifyPassword(cleanPassword, user.passwordHash)) {
        res.status(401).json({ error: 'Λάθος email ή κωδικός πρόσβασης.' });
        return;
      }

      if (!user.isActive) {
        res.status(403).json({
          error: 'Ο λογαριασμός σας έχει ανασταλεί. Επικοινωνήστε με τον διαχειριστή.',
        });
        return;
      }

      const updated = (await db.updateUser(user.id, { lastLoginAt: new Date().toISOString() })) || user;
      await db.addLog(user.id, user.email, 'login', 'Επιτυχής είσοδος στην εφαρμογή');
      setSessionCookie(res, user.id);
      res.json({ user: sanitizeUser(updated) });
    } catch (err) {
      console.error('Error in /api/auth/login:', err);
      res.status(500).json({ error: 'Αποτυχία σύνδεσης.' });
    }
  });

  app.post('/api/auth/logout', (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.post(
    '/api/auth/change-password',
    passwordLimiter,
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      try {
        const { currentPassword, newPassword } = req.body ?? {};
        if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
          res.status(400).json({ error: 'Συμπληρώστε τον τρέχοντα και τον νέο κωδικό.' });
          return;
        }
        if (newPassword.length < 6) {
          res.status(400).json({
            error: 'Ο νέος κωδικός πρέπει να έχει τουλάχιστον 6 χαρακτήρες.',
          });
          return;
        }
        const user = req.user!;
        if (!verifyPassword(currentPassword, user.passwordHash)) {
          res.status(401).json({ error: 'Ο τρέχων κωδικός πρόσβασης δεν είναι σωστός.' });
          return;
        }
        await db.updateUser(user.id, { passwordHash: hashPassword(newPassword) });
        await db.addLog(user.id, user.email, 'change_password', 'Επιτυχής αλλαγή κωδικού πρόσβασης');
        res.json({ ok: true, message: 'Ο κωδικός πρόσβασης ενημερώθηκε επιτυχώς.' });
      } catch (err) {
        console.error('Error in /api/auth/change-password:', err);
        res.status(500).json({ error: 'Αποτυχία αλλαγής κωδικού.' });
      }
    }
  );

  app.post(
    '/api/auth/forgot-password',
    passwordLimiter,
    async (req: Request, res: Response) => {
      try {
        const cleanEmail =
          typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          res.status(400).json({ error: 'Εισάγετε μια έγκυρη διεύθυνση email.' });
          return;
        }
        const user = await db.findUserByEmail(cleanEmail);
        if (user && user.isActive) {
          const code = await db.createPasswordReset(user.id, user.email);
          await sendPasswordResetEmail(user.email, user.name, code);
          await db.addLog(user.id, user.email, 'forgot_password', 'Αίτημα επαναφοράς κωδικού');
        }
        // Always return generic success message to prevent email enumeration
        res.json({
          ok: true,
          emailConfigured: isEmailConfigured(),
          message: isEmailConfigured()
            ? 'Εφόσον υπάρχει λογαριασμός με αυτό το email, έχει αποσταλεί κωδικός επαναφοράς (ισχύει για 60 λεπτά).'
            : 'Το αίτημα καταχωρήθηκε. Επειδή δεν έχει ρυθμιστεί υπηρεσία email (RESEND_API_KEY), ζητήστε επαναφορά από τον διαχειριστή.',
        });
      } catch (err) {
        console.error('Error in /api/auth/forgot-password:', err);
        res.status(500).json({ error: 'Αποτυχία αιτήματος επαναφοράς κωδικού.' });
      }
    }
  );

  app.post(
    '/api/auth/reset-password',
    passwordLimiter,
    async (req: Request, res: Response) => {
      try {
        const { email, code, newPassword } = req.body ?? {};
        if (
          typeof email !== 'string' ||
          typeof code !== 'string' ||
          typeof newPassword !== 'string'
        ) {
          res.status(400).json({ error: 'Συμπληρώστε email, κωδικό επαναφοράς και νέο κωδικό.' });
          return;
        }
        if (newPassword.length < 6) {
          res.status(400).json({
            error: 'Ο νέος κωδικός πρέπει να έχει τουλάχιστον 6 χαρακτήρες.',
          });
          return;
        }
        const userId = await db.consumePasswordReset(email, code);
        if (!userId) {
          res.status(400).json({
            error: 'Ο κωδικός επαναφοράς δεν είναι έγκυρος ή έχει λήξει.',
          });
          return;
        }
        await db.updateUser(userId, { passwordHash: hashPassword(newPassword) });
        await db.addLog(userId, email.trim().toLowerCase(), 'reset_password', 'Επιτυχής επαναφορά κωδικού');
        res.json({ ok: true, message: 'Ο κωδικός πρόσβασης ενημερώθηκε! Μπορείτε να συνδεθείτε.' });
      } catch (err) {
        console.error('Error in /api/auth/reset-password:', err);
        res.status(500).json({ error: 'Αποτυχία επαναφοράς κωδικού.' });
      }
    }
  );

  // ---------------- SAVED ANALYSES ROUTES ----------------
  app.get('/api/analyses', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const analyses = await db.listSavedAnalyses(req.user!.id);
      res.json({ analyses });
    } catch (err) {
      console.error('Error in GET /api/analyses:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης αποθηκευμένων αναλύσεων.' });
    }
  });

  app.post('/api/analyses', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { fileName, sheetName, rowCount, columnCount, healthScore, totalAutoFixed, summary, keyFindings } =
        req.body ?? {};
      const entry = await db.saveAnalysis({
        id: `anl_${crypto.randomUUID().slice(0, 12)}`,
        userId: req.user!.id,
        fileName: String(fileName || 'Dataset').slice(0, 140),
        sheetName: String(sheetName || 'Sheet1').slice(0, 80),
        rowCount: Number(rowCount) || 0,
        columnCount: Number(columnCount) || 0,
        healthScore: Math.max(0, Math.min(100, Number(healthScore) || 100)),
        totalAutoFixed: Number(totalAutoFixed) || 0,
        summary: String(summary || '').slice(0, 4000),
        keyFindings: Array.isArray(keyFindings)
          ? keyFindings.slice(0, 10).map((k) => String(k).slice(0, 300))
          : [],
        createdAt: new Date().toISOString(),
      });
      res.status(201).json({ analysis: entry });
    } catch (err) {
      console.error('Error in POST /api/analyses:', err);
      res.status(500).json({ error: 'Αποτυχία αποθήκευσης ανάλυσης.' });
    }
  });

  app.delete('/api/analyses/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const deleted = await db.deleteSavedAnalysis(req.params.id, req.user!.id);
      if (!deleted) {
        res.status(404).json({ error: 'Η ανάλυση δεν βρέθηκε.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Error in DELETE /api/analyses/:id:', err);
      res.status(500).json({ error: 'Αποτυχία διαγραφής ανάλυσης.' });
    }
  });

  // ---------------- BILLING / PAYMENTS ROUTES ----------------
  app.get('/api/billing/plans', async (_req: Request, res: Response) => {
    const paymentSettings = await db.getPaymentSettings();
    res.json({
      plans: PAID_PLAN_LIST,
      freePlan: PLANS.free,
      vivaConfigured: isVivaConfigured(),
      stripeConfigured: isStripeConfigured(),
      paymentSettings,
    });
  });

  app.get('/api/billing/history', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const payments = await db.listPayments(req.user!.id);
      res.json({ payments });
    } catch (err) {
      console.error('Error in /api/billing/history:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης ιστορικού πληρωμών.' });
    }
  });

  // Viva.com Webhook verification (GET) + Event handler (POST)
  app.get('/api/billing/viva-webhook', (_req: Request, res: Response) => {
    const key = (process.env.VIVA_WEBHOOK_KEY || '').trim();
    if (!key) {
      res.status(400).json({ error: 'VIVA_WEBHOOK_KEY is not configured' });
      return;
    }
    res.json({ Key: key });
  });

  app.post('/api/billing/viva-webhook', async (req: Request, res: Response) => {
    try {
      if (!isVivaConfigured()) {
        res.status(400).json({ error: 'Viva.com is not configured' });
        return;
      }

      const body = req.body as {
        EventTypeId?: number;
        EventData?: {
          OrderCode?: number | string;
          MerchantTrns?: string;
          StatusId?: string;
          TransactionId?: string;
        };
      };

      // EventTypeId 1796 = Transaction Payment Created (StatusId 'F' = Finished/Paid)
      if (body?.EventTypeId === 1796 && body.EventData?.StatusId === 'F') {
        const txId = String(body.EventData.TransactionId || '').trim();
        if (!txId) {
          res.status(400).json({ error: 'Missing TransactionId' });
          return;
        }

        // CRITICAL SECURITY CHECK: Verify transaction directly with Viva.com API
        const check = await verifyVivaTransactionServerSide(txId);
        if (!check.verified) {
          console.warn(`[Viva Webhook] Rejected unverified transaction ${txId}`);
          res.status(403).json({ error: 'Transaction verification failed' });
          return;
        }

        const merchantTrns = check.merchantTrns || String(body.EventData.MerchantTrns || '').trim();
        const orderCode = check.orderCode || String(body.EventData.OrderCode || '').trim();
        const existing =
          (merchantTrns ? await db.findPaymentById(merchantTrns) : null) ||
          (orderCode ? await db.findPaymentByProviderRef(orderCode) : null);

        if (existing && existing.status !== 'paid') {
          // Strict amount verification: exact match in EUR or cents
          if (typeof check.amount === 'number') {
            const matchesEur = Math.abs(check.amount - existing.amountEur) <= 0.02;
            const matchesCents =
              Math.abs(check.amount - Math.round(existing.amountEur * 100)) <= 2;
            if (!matchesEur && !matchesCents) {
              console.warn(`[Viva Webhook] Amount mismatch for ${existing.id}: got ${check.amount}`);
              res.status(400).json({ error: 'Amount mismatch' });
              return;
            }
          }

          await db.updatePaymentStatus(
            existing.id,
            'paid',
            `Επιβεβαιώθηκε server-to-server μέσω Viva.com (Tx: ${txId})`
          );
          await db.grantPlanToUser(existing.userId, existing.planId);
          await db.addLog(
            existing.userId,
            existing.userEmail,
            'payment',
            `Επιβεβαιωμένη πληρωμή Viva.com (${existing.planName} — €${existing.amountEur})`
          );
          void sendPaymentApprovedEmail(
            existing.userEmail,
            existing.userName,
            existing.planName,
            existing.amountEur
          );
        }
      }
      res.json({ received: true });
    } catch (err) {
      console.error('Error in /api/billing/viva-webhook:', err);
      res.status(400).json({ error: 'Viva webhook error' });
    }
  });

  // Immediate server-side verification when Viva redirects user back (?t=...&s=...)
  app.post('/api/billing/viva-confirm', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const txId = typeof req.body?.transactionId === 'string' ? req.body.transactionId.trim() : '';
      const orderCode = typeof req.body?.orderCode === 'string' ? req.body.orderCode.trim() : '';
      if (!isVivaConfigured() || !txId) {
        res.status(400).json({ error: 'Μη έγκυρη επιβεβαίωση συναλλαγής Viva.com.' });
        return;
      }

      const check = await verifyVivaTransactionServerSide(txId);
      if (!check.verified) {
        res.status(402).json({ error: 'Η πληρωμή δεν έχει επιβεβαιωθεί ακόμα από τη Viva.com.' });
        return;
      }

      const existing =
        (check.merchantTrns ? await db.findPaymentById(check.merchantTrns) : null) ||
        (orderCode ? await db.findPaymentByProviderRef(orderCode) : null) ||
        (check.orderCode ? await db.findPaymentByProviderRef(check.orderCode) : null);

      if (!existing || existing.userId !== req.user!.id) {
        res.status(404).json({ error: 'Η παραγγελία πληρωμής δεν βρέθηκε.' });
        return;
      }

      let updatedUser = req.user!;
      if (existing.status !== 'paid') {
        if (typeof check.amount === 'number') {
          const matchesEur = Math.abs(check.amount - existing.amountEur) <= 0.02;
          const matchesCents = Math.abs(check.amount - Math.round(existing.amountEur * 100)) <= 2;
          if (!matchesEur && !matchesCents) {
            res.status(400).json({ error: 'Ασυμφωνία ποσού συναλλαγής.' });
            return;
          }
        }
        await db.updatePaymentStatus(
          existing.id,
          'paid',
          `Επιβεβαιώθηκε άμεσα από Viva.com (Tx: ${txId})`
        );
        updatedUser = (await db.grantPlanToUser(existing.userId, existing.planId)) || updatedUser;
        await db.addLog(
          existing.userId,
          existing.userEmail,
          'payment',
          `Άμεση επιβεβαίωση Viva.com (${existing.planName} — €${existing.amountEur})`
        );
      }

      res.json({
        ok: true,
        user: sanitizeUser(updatedUser),
        message: `Η πληρωμή Viva.com επιβεβαιώθηκε! Το πακέτο ${existing.planName} ενεργοποιήθηκε.`,
      });
    } catch (err) {
      console.error('Error in /api/billing/viva-confirm:', err);
      res.status(500).json({ error: 'Αποτυχία επιβεβαίωσης συναλλαγής Viva.com.' });
    }
  });

  // Coupon validation & direct bonus-credit redemption
  app.post('/api/billing/validate-coupon', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
      const planId = req.body?.planId;
      const coupon = await db.findCouponByCode(code);
      if (!coupon || !coupon.isActive) {
        res.status(404).json({ error: 'Ο κωδικός κουπονιού δεν είναι έγκυρος ή έχει απενεργοποιηθεί.' });
        return;
      }
      if (coupon.expiresAt && Date.now() > Date.parse(coupon.expiresAt)) {
        res.status(400).json({ error: 'Ο κωδικός κουπονιού έχει λήξει.' });
        return;
      }
      if (coupon.maxUses > 0 && coupon.usedCount >= coupon.maxUses) {
        res.status(400).json({ error: 'Ο κωδικός κουπονιού έχει φτάσει το μέγιστο όριο χρήσεων.' });
        return;
      }

      let discountedPriceEur: number | null = null;
      if (coupon.type === 'percent' && isValidPlanId(planId) && planId !== 'free') {
        const base = PLANS[planId].priceEur;
        discountedPriceEur = Math.max(1, Number((base * (1 - coupon.value / 100)).toFixed(2)));
      }

      res.json({
        coupon,
        discountedPriceEur,
        message:
          coupon.type === 'percent'
            ? `Εφαρμόστηκε έκπτωση ${coupon.value}%!`
            : `Έγκυρο κουπόνι για +${coupon.value} δωρεάν μονάδες AI!`,
      });
    } catch (err) {
      console.error('Error in /api/billing/validate-coupon:', err);
      res.status(500).json({ error: 'Σφάλμα ελέγχου κουπονιού.' });
    }
  });

  app.post('/api/billing/redeem-coupon', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
      const coupon = await db.findCouponByCode(code);
      if (!coupon || !coupon.isActive) {
        res.status(404).json({ error: 'Μη έγκυρος κωδικός κουπονιού.' });
        return;
      }
      if (coupon.type !== 'credits') {
        res.status(400).json({ error: 'Αυτό το κουπόνι παρέχει έκπτωση κατά την πληρωμή πακέτου.' });
        return;
      }
      if (coupon.expiresAt && Date.now() > Date.parse(coupon.expiresAt)) {
        res.status(400).json({ error: 'Το κουπόνι έχει λήξει.' });
        return;
      }
      if (coupon.maxUses > 0 && coupon.usedCount >= coupon.maxUses) {
        res.status(400).json({ error: 'Το κουπόνι έχει εξαντληθεί.' });
        return;
      }

      const user = req.user!;
      const nextCredits = user.credits < 0 ? -1 : user.credits + Math.floor(coupon.value);
      const updatedUser = (await db.updateUser(user.id, { credits: nextCredits })) || user;
      await db.updateCoupon(coupon.id, { usedCount: coupon.usedCount + 1 });
      await db.addLog(
        user.id,
        user.email,
        'coupon_redeem',
        `Εξαργύρωση κουπονιού ${coupon.code} (+${coupon.value} μονάδες AI)`
      );

      res.json({
        user: sanitizeUser(updatedUser),
        message: `Προστέθηκαν +${coupon.value} δωρεάν μονάδες AI στον λογαριασμό σας!`,
      });
    } catch (err) {
      console.error('Error in /api/billing/redeem-coupon:', err);
      res.status(500).json({ error: 'Αποτυχία εξαργύρωσης κουπονιού.' });
    }
  });

  app.post('/api/billing/checkout', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { planId, method, referenceNote, invoiceDetails, couponCode } = req.body ?? {};
      const cleanInvoice = sanitizeInvoiceDetails(invoiceDetails);
      if (!isValidPlanId(planId) || planId === 'free') {
        res.status(400).json({ error: 'Επιλέξτε ένα έγκυρο πακέτο πληρωμής.' });
        return;
      }

      const plan = PLANS[planId];
      let finalAmountEur = plan.priceEur;
      let appliedCouponNote = '';

      if (typeof couponCode === 'string' && couponCode.trim()) {
        const coupon = await db.findCouponByCode(couponCode);
        if (
          coupon &&
          coupon.isActive &&
          coupon.type === 'percent' &&
          (!coupon.expiresAt || Date.now() <= Date.parse(coupon.expiresAt)) &&
          (coupon.maxUses === 0 || coupon.usedCount < coupon.maxUses)
        ) {
          finalAmountEur = Math.max(1, Number((plan.priceEur * (1 - coupon.value / 100)).toFixed(2)));
          appliedCouponNote = ` [Κουπόνι ${coupon.code}: -${coupon.value}%]`;
          await db.updateCoupon(coupon.id, { usedCount: coupon.usedCount + 1 });
        }
      }
      const user = req.user!;
      const settings = await db.getPaymentSettings();
      const now = new Date().toISOString();
      const paymentId = `pay_${crypto.randomUUID().slice(0, 12)}`;
      const shortCode = `DIP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const validMethods = new Set(['viva', 'stripe', 'iris', 'web_banking', 'manual', 'demo']);
      const requestedMethod = validMethods.has(method)
        ? (method as 'viva' | 'stripe' | 'iris' | 'web_banking' | 'manual' | 'demo')
        : isVivaConfigured()
          ? 'viva'
          : isStripeConfigured()
            ? 'stripe'
            : 'iris';

      // 1. Live Viva.com Smart Checkout (Cards + Automatic IRIS + Apple/Google Pay)
      if (requestedMethod === 'viva') {
        if (!isVivaConfigured() || !settings.vivaEnabled) {
          res.status(400).json({
            error:
              'Το Viva.com Smart Checkout δεν έχει ρυθμιστεί ακόμα στον server (λείπουν VIVA_CLIENT_ID / VIVA_CLIENT_SECRET / VIVA_SOURCE_CODE). Επιλέξτε Απευθείας IRIS, Web Banking ή Stripe.',
          });
          return;
        }

        const order = await createVivaCheckoutOrder({
          planId,
          amountEur: finalAmountEur,
          userEmail: user.email,
          userName: user.name,
          paymentId,
        });

        const record: PaymentRecord = {
          id: paymentId,
          userId: user.id,
          userEmail: user.email,
          userName: user.name,
          planId,
          planName: plan.name,
          amountEur: finalAmountEur,
          currency: 'EUR',
          billingType: plan.billingType === 'monthly' ? 'monthly' : 'one_time',
          provider: 'viva',
          providerRef: order.orderCode,
          status: 'pending',
          note: `Viva.com Smart Checkout (Κάρτα / Αυτόματο IRIS)${appliedCouponNote}`,
          invoiceDetails: cleanInvoice,
          createdAt: now,
          updatedAt: now,
        };
        await db.createPayment(record);
        await db.addLog(
          user.id,
          user.email,
          'payment',
          `Έναρξη Viva.com Smart Checkout για ${plan.name} (€${plan.priceEur})`
        );

        res.json({ checkoutUrl: order.checkoutUrl, payment: record });
        return;
      }

      // 2. Live Stripe Checkout (Cards + Apple/Google Pay + Subscriptions)
      if (requestedMethod === 'stripe') {
        if (!isStripeConfigured() || !settings.stripeEnabled) {
          res.status(400).json({
            error:
              'Το Stripe δεν έχει ρυθμιστεί ακόμα στον server (λείπει το STRIPE_SECRET_KEY). Επιλέξτε IRIS, Web Banking ή Viva.com.',
          });
          return;
        }

        const session = await createStripeCheckoutSession({
          planId,
          amountEur: finalAmountEur,
          userId: user.id,
          userEmail: user.email,
          paymentId,
          baseUrl: getBaseUrl(req),
        });

        const record: PaymentRecord = {
          id: paymentId,
          userId: user.id,
          userEmail: user.email,
          userName: user.name,
          planId,
          planName: plan.name,
          amountEur: finalAmountEur,
          currency: 'EUR',
          billingType: plan.billingType === 'monthly' ? 'monthly' : 'one_time',
          provider: 'stripe',
          providerRef: session.id,
          status: 'pending',
          note: `Stripe Checkout σε εξέλιξη${appliedCouponNote}`,
          invoiceDetails: cleanInvoice,
          createdAt: now,
          updatedAt: now,
        };
        await db.createPayment(record);
        await db.addLog(
          user.id,
          user.email,
          'payment',
          `Έναρξη Stripe Checkout για ${plan.name} (€${plan.priceEur})`
        );

        res.json({ checkoutUrl: session.url, payment: record });
        return;
      }

      // 3. Direct IRIS payment (0% fee, Admin confirms)
      if (requestedMethod === 'iris') {
        if (!settings.irisEnabled) {
          res.status(400).json({ error: 'Η πληρωμή μέσω IRIS είναι προσωρινά απενεργοποιημένη.' });
          return;
        }
        const cleanNote =
          typeof referenceNote === 'string' && referenceNote.trim()
            ? referenceNote.trim().slice(0, 240)
            : `Πληρωμή IRIS — Αιτιολογία: ${shortCode}`;

        const record: PaymentRecord = {
          id: paymentId,
          userId: user.id,
          userEmail: user.email,
          userName: user.name,
          planId,
          planName: plan.name,
          amountEur: finalAmountEur,
          currency: 'EUR',
          billingType: plan.billingType === 'monthly' ? 'monthly' : 'one_time',
          provider: 'iris',
          providerRef: shortCode,
          status: 'pending',
          note: `${cleanNote}${appliedCouponNote}`,
          invoiceDetails: cleanInvoice,
          createdAt: now,
          updatedAt: now,
        };
        await db.createPayment(record);
        await db.addLog(
          user.id,
          user.email,
          'payment',
          `Αίτημα πληρωμής IRIS για ${plan.name} (€${plan.priceEur}) — Κωδικός: ${shortCode}`
        );
        void sendAdminPendingPaymentEmail({
          userName: user.name,
          userEmail: user.email,
          planName: plan.name,
          amountEur: plan.priceEur,
          provider: 'iris',
          refCode: shortCode,
        });

        res.status(201).json({
          payment: record,
          referenceCode: shortCode,
          message: `Η παραγγελία IRIS καταχωρήθηκε με κωδικό αιτιολογίας ${shortCode}. Ολοκληρώστε τη μεταφορά €${plan.priceEur} μέσω IRIS και το πακέτο ${plan.name} θα ενεργοποιηθεί άμεσα μόλις επιβεβαιωθεί.`,
        });
        return;
      }

      // 4. Direct Web Banking / IBAN transfer (0% fee, Admin confirms)
      if (requestedMethod === 'web_banking' || requestedMethod === 'manual') {
        if (!settings.webBankingEnabled && requestedMethod === 'web_banking') {
          res.status(400).json({
            error: 'Η τραπεζική κατάθεση / Web Banking είναι προσωρινά απενεργοποιημένη.',
          });
          return;
        }
        const cleanNote =
          typeof referenceNote === 'string' && referenceNote.trim()
            ? referenceNote.trim().slice(0, 240)
            : `Web Banking έμβασμα — Αιτιολογία: ${shortCode}`;

        const record: PaymentRecord = {
          id: paymentId,
          userId: user.id,
          userEmail: user.email,
          userName: user.name,
          planId,
          planName: plan.name,
          amountEur: finalAmountEur,
          currency: 'EUR',
          billingType: plan.billingType === 'monthly' ? 'monthly' : 'one_time',
          provider: 'web_banking',
          providerRef: shortCode,
          status: 'pending',
          note: `${cleanNote}${appliedCouponNote}`,
          invoiceDetails: cleanInvoice,
          createdAt: now,
          updatedAt: now,
        };
        await db.createPayment(record);
        await db.addLog(
          user.id,
          user.email,
          'payment',
          `Αίτημα Web Banking για ${plan.name} (€${plan.priceEur}) — Κωδικός: ${shortCode}`
        );
        void sendAdminPendingPaymentEmail({
          userName: user.name,
          userEmail: user.email,
          planName: plan.name,
          amountEur: plan.priceEur,
          provider: 'web_banking',
          refCode: shortCode,
        });

        res.status(201).json({
          payment: record,
          referenceCode: shortCode,
          message: `Η παραγγελία Web Banking καταχωρήθηκε με κωδικό αιτιολογίας ${shortCode}. Ολοκληρώστε το έμβασμα €${plan.priceEur} στο IBAN και μόλις επιβεβαιωθεί από τον διαχειριστή το πακέτο ${plan.name} θα ενεργοποιηθεί αυτόματα.`,
        });
        return;
      }

      // 5. Sandbox Demo Checkout (only allowed when neither Viva nor Stripe is configured)
      if (isStripeConfigured() || isVivaConfigured()) {
        res.status(400).json({
          error: 'Η δοκιμαστική πληρωμή είναι απενεργοποιημένη όταν υπάρχει ενεργή πύλη πληρωμών.',
        });
        return;
      }

      const demoRecord: PaymentRecord = {
        id: paymentId,
        userId: user.id,
        userEmail: user.email,
        userName: user.name,
        planId,
        planName: plan.name,
        amountEur: finalAmountEur,
        currency: 'EUR',
        billingType: plan.billingType === 'monthly' ? 'monthly' : 'one_time',
        provider: 'demo',
        providerRef: `DEMO-${shortCode}`,
        status: 'paid',
        note: `Δοκιμαστική άμεση ενεργοποίηση (Sandbox)${appliedCouponNote}`,
        invoiceDetails: cleanInvoice,
        createdAt: now,
        updatedAt: now,
      };
      await db.createPayment(demoRecord);
      const updatedUser = await db.grantPlanToUser(user.id, planId);
      await db.addLog(
        user.id,
        user.email,
        'payment',
        `Ενεργοποίηση πακέτου ${plan.name} (€${plan.priceEur}) μέσω Sandbox`
      );

      res.status(201).json({
        payment: demoRecord,
        user: updatedUser ? sanitizeUser(updatedUser) : sanitizeUser(user),
        message: `Το πακέτο ${plan.name} ενεργοποιήθηκε επιτυχώς!`,
      });
    } catch (err) {
      console.error('Error in /api/billing/checkout:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Σφάλμα κατά την επεξεργασία πληρωμής.',
      });
    }
  });

  // ---------------- ADMIN PANEL ROUTES ----------------
  app.get('/api/admin/overview', requireAdmin, async (_req: AuthedRequest, res: Response) => {
    try {
      const [users, payments, logs] = await Promise.all([
        db.listUsers(),
        db.listPayments(),
        db.listLogs(500),
      ]);

      const totalRevenueEur = payments
        .filter((p) => p.status === 'paid')
        .reduce((sum, p) => sum + p.amountEur, 0);
      const pendingPayments = payments.filter((p) => p.status === 'pending').length;
      const paidUsers = users.filter((u) => u.plan !== 'free' || u.subscriptionStatus === 'active').length;
      const totalAnalyses = logs.filter((l) => l.action === 'analyze').length;
      const rawGeminiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
      const adminUser = users.find((u) => u.role === 'admin');
      const usingDefaultAdminPassword =
        Boolean(adminUser && verifyPassword('Admin1234!', adminUser.passwordHash));

      res.json({
        totalUsers: users.length,
        activeUsers: users.filter((u) => u.isActive).length,
        paidUsers,
        totalRevenueEur,
        pendingPayments,
        totalAnalyses,
        dbEngine: db.getEngine(),
        vivaConfigured: isVivaConfigured(),
        stripeConfigured: isStripeConfigured(),
        geminiConfigured: Boolean(rawGeminiKey && rawGeminiKey !== 'MY_GEMINI_API_KEY'),
        emailConfigured: isEmailConfigured(),
        geminiModel: modelName,
        usingDefaultAdminPassword,
        isProductionLocalDb: process.env.NODE_ENV === 'production' && db.getEngine() !== 'postgresql',
      });
    } catch (err) {
      console.error('Error in /api/admin/overview:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης στατιστικών διαχειριστή.' });
    }
  });

  app.get('/api/admin/payment-settings', requireAdmin, async (_req: AuthedRequest, res: Response) => {
    try {
      const settings = await db.getPaymentSettings();
      res.json({
        settings,
        vivaConfigured: isVivaConfigured(),
        stripeConfigured: isStripeConfigured(),
      });
    } catch (err) {
      console.error('Error in GET /api/admin/payment-settings:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης ρυθμίσεων πληρωμών.' });
    }
  });

  app.put('/api/admin/payment-settings', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body ?? {}) as Partial<PaymentSettings>;
      const cleanStr = (v: unknown, max = 180) =>
        typeof v === 'string' ? v.trim().slice(0, max) : undefined;

      const updates: Partial<PaymentSettings> = {};
      const bankName = cleanStr(body.bankName, 120);
      if (bankName !== undefined) updates.bankName = bankName;
      const iban = cleanStr(body.iban, 60);
      if (iban !== undefined) updates.iban = iban.toUpperCase();
      const beneficiaryName = cleanStr(body.beneficiaryName, 140);
      if (beneficiaryName !== undefined) updates.beneficiaryName = beneficiaryName;
      const bicSwift = cleanStr(body.bicSwift, 32);
      if (bicSwift !== undefined) updates.bicSwift = bicSwift.toUpperCase();
      const irisIdentifier = cleanStr(body.irisIdentifier, 60);
      if (irisIdentifier !== undefined) updates.irisIdentifier = irisIdentifier;
      const irisRecipientName = cleanStr(body.irisRecipientName, 140);
      if (irisRecipientName !== undefined) updates.irisRecipientName = irisRecipientName;
      const paymentInstructions = cleanStr(body.paymentInstructions, 500);
      if (paymentInstructions !== undefined) updates.paymentInstructions = paymentInstructions;

      if (typeof body.irisEnabled === 'boolean') updates.irisEnabled = body.irisEnabled;
      if (typeof body.webBankingEnabled === 'boolean')
        updates.webBankingEnabled = body.webBankingEnabled;
      if (typeof body.vivaEnabled === 'boolean') updates.vivaEnabled = body.vivaEnabled;
      if (typeof body.stripeEnabled === 'boolean') updates.stripeEnabled = body.stripeEnabled;

      const updated = await db.updatePaymentSettings(updates);
      await db.addLog(
        req.user!.id,
        req.user!.email,
        'admin_action',
        'Ενημέρωση ρυθμίσεων πληρωμών (IBAN / IRIS / Viva / Stripe)'
      );
      res.json({ settings: updated });
    } catch (err) {
      console.error('Error in PUT /api/admin/payment-settings:', err);
      res.status(500).json({ error: 'Αποτυχία αποθήκευσης ρυθμίσεων πληρωμών.' });
    }
  });

  app.get('/api/admin/users', requireAdmin, async (_req: AuthedRequest, res: Response) => {
    try {
      const users = await db.listUsers();
      res.json({ users: users.map(sanitizeUser) });
    } catch (err) {
      console.error('Error in /api/admin/users:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης χρηστών.' });
    }
  });

  app.post('/api/admin/users', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const { name, email, password, role, plan, credits } = req.body ?? {};
      const cleanName = typeof name === 'string' ? name.trim() : '';
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      const cleanPassword = typeof password === 'string' ? password : '';

      if (cleanName.length < 2) {
        res.status(400).json({ error: 'Εισάγετε ονοματεπώνυμο (τουλάχιστον 2 χαρακτήρες).' });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Εισάγετε έγκυρο email.' });
        return;
      }
      if (cleanPassword.length < 6) {
        res.status(400).json({ error: 'Ο κωδικός πρέπει να έχει τουλάχιστον 6 χαρακτήρες.' });
        return;
      }
      const existing = await db.findUserByEmail(cleanEmail);
      if (existing) {
        res.status(409).json({ error: 'Υπάρχει ήδη χρήστης με αυτό το email.' });
        return;
      }

      const validPlan: PlanId = isValidPlanId(plan) ? plan : 'free';
      const validRole: UserRole = role === 'admin' ? 'admin' : 'user';
      const planDef = PLANS[validPlan];
      const finalCredits =
        typeof credits === 'number' && Number.isFinite(credits)
          ? Math.floor(credits)
          : validRole === 'admin' || validPlan === 'pro_monthly'
            ? -1
            : planDef.credits;
      const now = new Date().toISOString();
      const expiresAt =
        validPlan === 'pro_monthly'
          ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
          : null;

      const created = await db.createUser({
        id: `usr_${crypto.randomUUID().slice(0, 12)}`,
        email: cleanEmail,
        name: cleanName,
        passwordHash: hashPassword(cleanPassword),
        role: validRole,
        plan: validPlan,
        credits: finalCredits,
        subscriptionStatus: validPlan === 'free' ? 'inactive' : 'active',
        subscriptionExpiresAt: expiresAt,
        isActive: true,
        createdAt: now,
        lastLoginAt: null,
      });

      await db.addLog(
        req.user!.id,
        req.user!.email,
        'admin_action',
        `Δημιουργία χρήστη ${created.email} (Πλάνο: ${validPlan}, Ρόλος: ${validRole})`
      );
      res.status(201).json({ user: sanitizeUser(created) });
    } catch (err) {
      console.error('Error in POST /api/admin/users:', err);
      res.status(500).json({ error: 'Αποτυχία δημιουργίας χρήστη.' });
    }
  });

  // Admin Coupons CRUD
  app.get('/api/admin/coupons', requireAdmin, async (_req: AuthedRequest, res: Response) => {
    try {
      const coupons = await db.listCoupons();
      res.json({ coupons });
    } catch (err) {
      console.error('Error in GET /api/admin/coupons:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης κουπονιών.' });
    }
  });

  app.post('/api/admin/coupons', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const { code, type, value, maxUses, expiresAt } = req.body ?? {};
      const cleanCode =
        typeof code === 'string' ? code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') : '';
      if (cleanCode.length < 3 || cleanCode.length > 24) {
        res.status(400).json({ error: 'Ο κωδικός κουπονιού πρέπει να έχει 3–24 χαρακτήρες (A-Z, 0-9).' });
        return;
      }
      if (type !== 'percent' && type !== 'credits') {
        res.status(400).json({ error: 'Επιλέξτε τύπο κουπονιού (percent ή credits).' });
        return;
      }
      const numVal = Number(value);
      if (!Number.isFinite(numVal) || numVal <= 0 || (type === 'percent' && numVal > 95)) {
        res.status(400).json({
          error: type === 'percent' ? 'Η έκπτωση πρέπει να είναι 1–95%.' : 'Οι μονάδες πρέπει να είναι > 0.',
        });
        return;
      }
      const existing = await db.findCouponByCode(cleanCode);
      if (existing) {
        res.status(409).json({ error: 'Υπάρχει ήδη κουπόνι με αυτόν τον κωδικό.' });
        return;
      }

      const created = await db.createCoupon({
        id: `cpn_${crypto.randomUUID().slice(0, 10)}`,
        code: cleanCode,
        type,
        value: Math.round(numVal),
        maxUses: Math.max(0, Math.floor(Number(maxUses) || 0)),
        usedCount: 0,
        expiresAt: typeof expiresAt === 'string' && expiresAt.trim() ? expiresAt.trim() : null,
        isActive: true,
        createdAt: new Date().toISOString(),
      });
      await db.addLog(
        req.user!.id,
        req.user!.email,
        'admin_action',
        `Δημιουργία κουπονιού ${created.code} (${created.type}: ${created.value})`
      );
      res.status(201).json({ coupon: created });
    } catch (err) {
      console.error('Error in POST /api/admin/coupons:', err);
      res.status(500).json({ error: 'Αποτυχία δημιουργίας κουπονιού.' });
    }
  });

  app.patch('/api/admin/coupons/:id', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const updated = await db.updateCoupon(req.params.id, {
        isActive: typeof req.body?.isActive === 'boolean' ? req.body.isActive : undefined,
      });
      if (!updated) {
        res.status(404).json({ error: 'Το κουπόνι δεν βρέθηκε.' });
        return;
      }
      res.json({ coupon: updated });
    } catch (err) {
      console.error('Error in PATCH /api/admin/coupons/:id:', err);
      res.status(500).json({ error: 'Αποτυχία ενημέρωσης κουπονιού.' });
    }
  });

  app.delete('/api/admin/coupons/:id', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const ok = await db.deleteCoupon(req.params.id);
      if (!ok) {
        res.status(404).json({ error: 'Το κουπόνι δεν βρέθηκε.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Error in DELETE /api/admin/coupons/:id:', err);
      res.status(500).json({ error: 'Αποτυχία διαγραφής κουπονιού.' });
    }
  });

  app.patch('/api/admin/users/:id', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const targetId = req.params.id;
      const target = await db.findUserById(targetId);
      if (!target) {
        res.status(404).json({ error: 'Ο χρήστης δεν βρέθηκε.' });
        return;
      }

      const { role, plan, credits, isActive, subscriptionStatus } = req.body ?? {};
      const updates: {
        role?: UserRole;
        plan?: PlanId;
        credits?: number;
        isActive?: boolean;
        subscriptionStatus?: SubscriptionStatus;
        subscriptionExpiresAt?: string | null;
      } = {};

      if (role === 'user' || role === 'admin') {
        if (targetId === req.user!.id && role !== 'admin') {
          res.status(400).json({ error: 'Δεν μπορείτε να αφαιρέσετε τα δικαιώματα διαχειριστή από τον εαυτό σας.' });
          return;
        }
        updates.role = role;
      }
      if (isValidPlanId(plan)) {
        updates.plan = plan;
        if (plan === 'pro_monthly') {
          updates.credits = -1;
          updates.subscriptionStatus = 'active';
          const exp = new Date();
          exp.setDate(exp.getDate() + 30);
          updates.subscriptionExpiresAt = exp.toISOString();
        }
      }
      if (typeof credits === 'number' && Number.isFinite(credits)) {
        updates.credits = Math.floor(credits);
      }
      if (typeof isActive === 'boolean') {
        if (targetId === req.user!.id && !isActive) {
          res.status(400).json({ error: 'Δεν μπορείτε να απενεργοποιήσετε τον δικό σας λογαριασμό.' });
          return;
        }
        updates.isActive = isActive;
      }
      if (
        subscriptionStatus === 'active' ||
        subscriptionStatus === 'inactive' ||
        subscriptionStatus === 'pending' ||
        subscriptionStatus === 'cancelled'
      ) {
        updates.subscriptionStatus = subscriptionStatus;
      }

      const updated = await db.updateUser(targetId, updates);
      await db.addLog(
        req.user!.id,
        req.user!.email,
        'admin_action',
        `Ενημέρωση χρήστη ${target.email} (${JSON.stringify(updates)})`
      );
      res.json({ user: updated ? sanitizeUser(updated) : null });
    } catch (err) {
      console.error('Error in PATCH /api/admin/users/:id:', err);
      res.status(500).json({ error: 'Αποτυχία ενημέρωσης χρήστη.' });
    }
  });

  app.delete('/api/admin/users/:id', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const targetId = req.params.id;
      if (targetId === req.user!.id) {
        res.status(400).json({ error: 'Δεν μπορείτε να διαγράψετε τον δικό σας λογαριασμό.' });
        return;
      }
      const target = await db.findUserById(targetId);
      if (!target) {
        res.status(404).json({ error: 'Ο χρήστης δεν βρέθηκε.' });
        return;
      }
      await db.deleteUser(targetId);
      await db.addLog(
        req.user!.id,
        req.user!.email,
        'admin_action',
        `Διαγραφή χρήστη ${target.email}`
      );
      res.json({ ok: true });
    } catch (err) {
      console.error('Error in DELETE /api/admin/users/:id:', err);
      res.status(500).json({ error: 'Αποτυχία διαγραφής χρήστη.' });
    }
  });

  app.post(
    '/api/admin/users/:id/reset-password',
    requireAdmin,
    async (req: AuthedRequest, res: Response) => {
      try {
        const targetId = req.params.id;
        const { newPassword } = req.body ?? {};
        if (typeof newPassword !== 'string' || newPassword.length < 6) {
          res.status(400).json({
            error: 'Ο νέος κωδικός πρέπει να έχει τουλάχιστον 6 χαρακτήρες.',
          });
          return;
        }
        const target = await db.findUserById(targetId);
        if (!target) {
          res.status(404).json({ error: 'Ο χρήστης δεν βρέθηκε.' });
          return;
        }
        await db.updateUser(targetId, { passwordHash: hashPassword(newPassword) });
        await db.addLog(
          req.user!.id,
          req.user!.email,
          'admin_action',
          `Επαναφορά κωδικού πρόσβασης για τον χρήστη ${target.email}`
        );
        res.json({ ok: true, message: `Ο κωδικός του χρήστη ${target.email} ενημερώθηκε.` });
      } catch (err) {
        console.error('Error in POST /api/admin/users/:id/reset-password:', err);
        res.status(500).json({ error: 'Αποτυχία επαναφοράς κωδικού.' });
      }
    }
  );

  app.get('/api/admin/payments', requireAdmin, async (_req: AuthedRequest, res: Response) => {
    try {
      const payments = await db.listPayments();
      res.json({ payments });
    } catch (err) {
      console.error('Error in /api/admin/payments:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης πληρωμών.' });
    }
  });

  app.patch('/api/admin/payments/:id', requireAdmin, async (req: AuthedRequest, res: Response) => {
    try {
      const paymentId = req.params.id;
      const { status, note } = req.body ?? {};
      if (!['paid', 'rejected', 'refunded', 'pending'].includes(status)) {
        res.status(400).json({ error: 'Μη έγκυρη κατάσταση πληρωμής.' });
        return;
      }

      const existing = await db.findPaymentById(paymentId);
      if (!existing) {
        res.status(404).json({ error: 'Η πληρωμή δεν βρέθηκε.' });
        return;
      }

      const updated = await db.updatePaymentStatus(paymentId, status, note);

      if (status === 'paid' && existing.status !== 'paid') {
        await db.grantPlanToUser(existing.userId, existing.planId);
        void sendPaymentApprovedEmail(
          existing.userEmail,
          existing.userName,
          existing.planName,
          existing.amountEur
        );
      }

      await db.addLog(
        req.user!.id,
        req.user!.email,
        'admin_action',
        `Αλλαγή κατάστασης πληρωμής ${existing.providerRef} (${existing.userEmail}) σε ${status}`
      );

      res.json({ payment: updated });
    } catch (err) {
      console.error('Error in PATCH /api/admin/payments/:id:', err);
      res.status(500).json({ error: 'Αποτυχία ενημέρωσης πληρωμής.' });
    }
  });

  app.get('/api/admin/logs', requireAdmin, async (_req: AuthedRequest, res: Response) => {
    try {
      const logs = await db.listLogs(150);
      res.json({ logs });
    } catch (err) {
      console.error('Error in /api/admin/logs:', err);
      res.status(500).json({ error: 'Αποτυχία φόρτωσης ιστορικού.' });
    }
  });
}
