const APIFY_BASE = 'https://api.apify.com/v2';
const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
const BREVO_BASE = 'https://api.brevo.com/v3';
const APIFY_ACTOR = 'xmiso_scrapers/millions-us-businesses-leads-with-emails-from-google-maps';

// ---- Apify ----
export async function runApifyScraper(apiKey, { category, city, country, maxResults }) {
  const resp = await fetch(`${APIFY_BASE}/acts/${APIFY_ACTOR}/runs?token=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, city, country, max_results: maxResults }),
  });
  if (!resp.ok) throw new Error(`Apify error: ${resp.status}`);
  const data = await resp.json();
  return data.data?.id || '';
}

export async function getApifyRunStatus(apiKey, runId) {
  const resp = await fetch(`${APIFY_BASE}/acts/${APIFY_ACTOR}/runs/${runId}?token=${apiKey}`);
  if (!resp.ok) throw new Error(`Apify error: ${resp.status}`);
  const data = await resp.json();
  return data.data || {};
}

export async function getApifyResults(apiKey, runId) {
  const resp = await fetch(`${APIFY_BASE}/acts/${APIFY_ACTOR}/runs/${runId}/dataset/items?token=${apiKey}`);
  if (!resp.ok) throw new Error(`Apify error: ${resp.status}`);
  return resp.json();
}

// ---- OpenRouter ----
export async function listOpenRouterModels(apiKey) {
  const resp = await fetch(`${OPENROUTER_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!resp.ok) throw new Error(`OpenRouter error: ${resp.status}`);
  const data = await resp.json();
  return data.data || [];
}

export async function validateOpenRouterModel(apiKey, modelId) {
  const models = await listOpenRouterModels(apiKey);
  return models.some(m => m.id === modelId);
}

export async function generateViaOpenRouter(apiKey, model, lead, instructions = '') {
  const prompt = buildPrompt(lead, instructions);
  const resp = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!resp.ok) throw new Error(`OpenRouter error: ${resp.status}`);
  const data = await resp.json();
  return data.choices?.[0]?.message?.content || '';
}

// ---- n8n Webhook ----
export async function generateViaN8n(webhookUrl, lead, instructions = '') {
  const resp = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lead: {
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        website: lead.website,
        rating: lead.rating,
        address: lead.address,
        category: lead.category,
        city: lead.city,
      },
      instructions,
    }),
  });
  if (!resp.ok) throw new Error(`n8n error: ${resp.status}`);
  const data = await resp.json();
  return { content: data.message || data.content || '', subject: data.subject || '' };
}

// ---- Brevo ----
export async function sendViaBrevo(apiKey, { toEmail, toName, subject, htmlContent, senderName, senderEmail }) {
  const resp = await fetch(`${BREVO_BASE}/smtp/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': apiKey,
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: senderName || 'Business Outreach', email: senderEmail || 'outreach@yourdomain.com' },
      to: [{ email: toEmail, name: toName }],
      subject,
      htmlContent: htmlContent.replace(/\n/g, '<br>'),
    }),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Brevo error (${resp.status}): ${text}`);
  }
  return true;
}

export async function testBrevo(apiKey) {
  const resp = await fetch(`${BREVO_BASE}/account`, {
    headers: { 'api-key': apiKey, Accept: 'application/json' },
  });
  return resp.ok;
}

// ---- Helpers ----
function buildPrompt(lead, instructions = '') {
  const base = `Write a professional cold outreach email to the following business:

Business Name: ${lead.name || 'N/A'}
Email: ${lead.email || 'N/A'}
Website: ${lead.website || 'N/A'}
Rating: ${lead.rating || 'N/A'}
Address: ${lead.address || 'N/A'}
Category: ${lead.category || ''}
City: ${lead.city || ''}

The email should be concise, personalized, and include a clear call to action.
Do not include placeholders in brackets. Write the email body only, no subject line.`;

  return instructions ? `${instructions}\n\n${base}` : base;
}
