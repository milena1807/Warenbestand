// Meldungen in einen Discord-Kanal über einen Webhook.
export async function discord(url, text, log = () => {}) {
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'Warenbestand', content: text.slice(0, 1900), allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) log(`Discord-Meldung fehlgeschlagen: HTTP ${res.status}`);
    return res.ok;
  } catch (e) {
    log(`Discord-Meldung fehlgeschlagen: ${e.message}`);
    return false;
  }
}
