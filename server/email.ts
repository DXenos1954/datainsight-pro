interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export function isEmailConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim());
}

export function escapeHtmlServer(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendEmail(params: SendEmailParams): Promise<{ sent: boolean; provider: string }> {
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.EMAIL_FROM || 'DataInsight Pro <onboarding@resend.dev>').trim();

  if (!resendKey) {
    console.log(
      `[Email:Fallback] To=${params.to} | Subject="${params.subject}" | ${params.text || '(html)'}`
    );
    return { sent: false, provider: 'console-fallback' };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('[Email:Resend] Failed to send email:', res.status, errText);
      return { sent: false, provider: 'resend-error' };
    }
    return { sent: true, provider: 'resend' };
  } catch (err) {
    console.error('[Email:Resend] Network error:', err);
    return { sent: false, provider: 'resend-error' };
  }
}

export async function sendWelcomeEmail(email: string, name: string): Promise<void> {
  const safeName = escapeHtmlServer(name);
  await sendEmail({
    to: email,
    subject: 'Καλώς ήρθατε στο DataInsight Pro!',
    text: `Γεια σας ${name}, ο λογαριασμός σας στο DataInsight Pro δημιουργήθηκε με 3 δωρεάν αναλύσεις AI.`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#0f172a">
      <h2 style="color:#2563eb">Καλώς ήρθατε στο DataInsight Pro</h2>
      <p>Γεια σας <strong>${safeName}</strong>,</p>
      <p>Ο λογαριασμός σας είναι έτοιμος με <strong>3 δωρεάν αναλύσεις AI</strong> και απεριόριστο καθαρισμό, μαθηματική επικύρωση και διόρθωση λαθών Excel/CSV.</p>
      <p style="font-size:12px;color:#64748b">DataInsight Pro — Ανάλυση Δεδομένων, Στατιστική &amp; Παρουσιάσεις</p>
    </div>`,
  });
}

export async function sendPasswordResetEmail(
  email: string,
  name: string,
  resetCode: string
): Promise<{ sent: boolean }> {
  const safeName = escapeHtmlServer(name);
  const safeCode = escapeHtmlServer(resetCode);
  return sendEmail({
    to: email,
    subject: 'Κωδικός επαναφοράς πρόσβασης — DataInsight Pro',
    text: `Γεια σας ${name}, ο κωδικός επαναφοράς σας είναι: ${resetCode} (ισχύει για 1 ώρα).`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#0f172a">
      <h2 style="color:#2563eb">Επαναφορά Κωδικού Πρόσβασης</h2>
      <p>Γεια σας <strong>${safeName}</strong>,</p>
      <p>Χρησιμοποιήστε τον παρακάτω κωδικό επαναφοράς (ισχύει για 60 λεπτά):</p>
      <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:14px;font-size:20px;font-weight:700;letter-spacing:2px;text-align:center;font-family:monospace">${safeCode}</div>
      <p style="font-size:12px;color:#64748b;margin-top:16px">Αν δεν ζητήσατε επαναφορά κωδικού, αγνοήστε αυτό το μήνυμα.</p>
    </div>`,
  });
}

export async function sendPaymentApprovedEmail(
  email: string,
  name: string,
  planName: string,
  amountEur: number
): Promise<void> {
  const safeName = escapeHtmlServer(name);
  const safePlan = escapeHtmlServer(planName);
  await sendEmail({
    to: email,
    subject: `Ενεργοποίηση πακέτου ${planName} — DataInsight Pro`,
    text: `Γεια σας ${name}, η πληρωμή σας (€${amountEur}) επιβεβαιώθηκε και το πακέτο ${planName} ενεργοποιήθηκε!`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#0f172a">
      <h2 style="color:#059669">Η πληρωμή σας επιβεβαιώθηκε!</h2>
      <p>Γεια σας <strong>${safeName}</strong>,</p>
      <p>Το πακέτο <strong>${safePlan}</strong> (€${amountEur}) ενεργοποιήθηκε στον λογαριασμό σας στο DataInsight Pro.</p>
    </div>`,
  });
}

export async function sendAdminPendingPaymentEmail(params: {
  userName: string;
  userEmail: string;
  planName: string;
  amountEur: number;
  provider: string;
  refCode: string;
}): Promise<void> {
  const adminTo = (process.env.ADMIN_NOTIFY_EMAIL || process.env.ADMIN_EMAIL || '').trim();
  if (!adminTo) return;
  await sendEmail({
    to: adminTo,
    subject: `[DataInsight Pro] Νέο αίτημα πληρωμής ${params.refCode} (€${params.amountEur})`,
    text: `Νέο αίτημα ${params.provider}: ${params.userName} (${params.userEmail}) — ${params.planName} (€${params.amountEur}) — Κωδικός: ${params.refCode}`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:auto;color:#0f172a">
      <h3>Νέο αίτημα πληρωμής σε αναμονή έγκρισης</h3>
      <p><strong>Χρήστης:</strong> ${escapeHtmlServer(params.userName)} (${escapeHtmlServer(params.userEmail)})</p>
      <p><strong>Πακέτο:</strong> ${escapeHtmlServer(params.planName)} (€${params.amountEur})</p>
      <p><strong>Τρόπος:</strong> ${escapeHtmlServer(params.provider.toUpperCase())} · <strong>Κωδικός:</strong> ${escapeHtmlServer(params.refCode)}</p>
      <p>Συνδεθείτε στο Πάνελ Διαχειριστή → Πληρωμές για έγκριση.</p>
    </div>`,
  });
}
