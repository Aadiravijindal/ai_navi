'use strict';

/*
 * Per-site "company" knowledge for the assistant: display name, support
 * contacts (used for the human-handoff buttons), and a short FAQ/knowledge
 * blob the model can answer from. Keyed by the first path segment of the URL
 * (e.g. "/meridian-bank/dashboard.html" -> "meridian-bank").
 *
 * In a real deployment each company would configure this for their own site.
 * For the demos we ship believable (but fake) data.
 */

const COMPANIES = {
  'meridian-bank': {
    name: 'Meridian Bank',
    support: {
      phone: '+1-800-555-0142',
      email: 'support@meridianbank.example'
    },
    knowledge: [
      'Meridian Bank is a demo retail bank. Products: checking, savings, money transfers.',
      'Customer support hours: Mon–Fri 8am–8pm, Sat 9am–2pm (local time).',
      'Statements, tax documents, and annual audits are found under the "Statements" menu.',
      'To move money, use "Transfer Money". To update your profile or password, use "Settings".',
      'Cards: report a lost or stolen card by calling support immediately.',
      'There are no fees for online transfers between your own Meridian accounts.'
    ].join('\n')
  },
  civichub: {
    name: 'CivicHub',
    support: {
      phone: '+1-800-555-0170',
      email: 'help@civichub.example'
    },
    knowledge: [
      'CivicHub is a demo government services portal.',
      'Services: tax filing (Filing Center), records requests, and application status (My Applications).',
      'Individual income tax filing is under Filing Center > Individual Income Tax.',
      'Records available: birth certificate, marriage certificate, property deed (under Records Request).',
      'Processing time for records requests is typically 5–10 business days.',
      'Support hours: Mon–Fri 9am–5pm.'
    ].join('\n')
  },
  wellportal: {
    name: 'WellPortal',
    support: {
      phone: '+1-800-555-0199',
      email: 'care@wellportal.example'
    },
    knowledge: [
      'WellPortal is a demo patient health portal.',
      'Sections: Dashboard, Appointments, Lab Reports (test results), and Billing.',
      'Test results / lab results are under the "Lab Reports" tab.',
      'To book or change a visit, use the Appointments tab.',
      'To pay a medical bill, use the Billing tab.',
      'For urgent medical concerns, patients should call their provider or emergency services — not this portal.'
    ].join('\n')
  },
  homeguard: {
    name: 'HomeGuard Insurance',
    support: {
      phone: '+1-800-555-0128',
      email: 'claims@homeguard.example'
    },
    knowledge: [
      'HomeGuard Insurance is a demo home-insurance provider.',
      'Sections: Policy Documents, Claims, Billing & Payments, and Coverage Details.',
      'Payment history is under "Billing & Payments".',
      'To start or track a claim, use "Claims".',
      'Coverage limits and what is covered are under "Coverage Details".',
      'Claims support hours: 24/7 for emergencies; general support Mon–Fri 8am–6pm.'
    ].join('\n')
  }
};

const DEFAULT_COMPANY = {
  name: 'this website',
  support: {
    phone: '+1-800-555-0100',
    email: 'support@example.com'
  },
  knowledge: 'A demo website. Help the user navigate the visible page.'
};

// Resolve a company config from a page path like "/meridian-bank/dashboard.html".
function getCompany(urlPath) {
  if (!urlPath || typeof urlPath !== 'string') return DEFAULT_COMPANY;
  const seg = urlPath.replace(/^\/+/, '').split('/')[0].toLowerCase();
  return COMPANIES[seg] || DEFAULT_COMPANY;
}

module.exports = { getCompany, COMPANIES, DEFAULT_COMPANY };
