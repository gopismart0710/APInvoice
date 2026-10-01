'use client';

import { useEffect } from 'react';

interface SupportWidgetProps {
  role?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  userName?: string | null;
  userEmail?: string | null;
}

// TSupport is Trustline's shared cross-product ticketing tool, already deployed at
// support-trust.up.railway.app. Its widget.js reads window.TrustlineSupportConfig and
// injects its own floating "Support" button + panel — nothing else is needed here.
const WIDGET_SRC = 'https://support-trust.up.railway.app/widget.js';
const WA_NUMBER = '917540002382'; // Trustline support WhatsApp (country code + number)
const SCRIPT_ID = 'trustline-support-widget';

/**
 * Drops in the TSupport floating widget for store users (CLIENT_ADMIN / CLIENT_STAFF)
 * only — SUPER_ADMIN (Trustline) is the one running support, not raising tickets for
 * itself, so it never sees this. Renders nothing visible itself; the widget script
 * injects its own floating button into document.body.
 */
export function SupportWidget({ role, clientId, clientName, userName, userEmail }: SupportWidgetProps) {
  useEffect(() => {
    if (role !== 'CLIENT_ADMIN' && role !== 'CLIENT_STAFF') return;
    if (!clientId) return;

    (window as any).TrustlineSupportConfig = {
      product: 'TInvoice',
      tenant_id: clientId,
      tenant_name: clientName || '',
      contact_name: userName || '',
      contact_email: userEmail || '',
      contact_mobile: '',
      wa_number: WA_NUMBER,
    };

    if (document.getElementById(SCRIPT_ID)) return; // already injected on an earlier mount

    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = WIDGET_SRC;
    script.async = true;
    document.body.appendChild(script);
  }, [role, clientId, clientName, userName, userEmail]);

  return null;
}
