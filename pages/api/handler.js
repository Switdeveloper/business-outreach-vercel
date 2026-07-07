import { query, getSettings, saveSetting, initDB } from '../../lib/db';
import {
  runApifyScraper, getApifyRunStatus, getApifyResults,
  listOpenRouterModels, generateViaOpenRouter, generateViaN8n, sendViaBrevo,
} from '../../lib/api-clients';

export default async function handler(req, res) {
  try { await initDB(); } catch (e) {}

  const { action } = req.query;

  try {
    switch (action) {

      case 'settings': {
        if (req.method === 'GET') return res.json(await getSettings());
        for (const [k, v] of Object.entries(req.body || {})) await saveSetting(k, String(v));
        return res.json({ success: true });
      }

      case 'scrapes': {
        if (req.method === 'GET') {
          const { rows } = await query('SELECT * FROM scrapes ORDER BY created_at DESC');
          return res.json({ scrapes: rows });
        }
        const { category, city, country, max_results } = req.body;
        const { rows } = await query(
          'INSERT INTO scrapes (category, city, country, max_results) VALUES ($1,$2,$3,$4) RETURNING id',
          [category, city, country?.toUpperCase(), max_results || 20]
        );
        const sid = rows[0].id;
        const settings = await getSettings();
        if (settings.apify_api_key) {
          try {
            const runId = await runApifyScraper(settings.apify_api_key, { category, city, country, maxResults: max_results || 20 });
            await query("UPDATE scrapes SET apify_run_id=$1,status='running' WHERE id=$2", [runId, sid]);
            await query("INSERT INTO task_progress(task_type,ref_id,status) VALUES('scrape',$1,'running')", [sid]);
          } catch (e) {
            await query("UPDATE scrapes SET status='failed' WHERE id=$1", [sid]);
          }
        }
        return res.json({ success: true, scrape_id: sid });
      }

      case 'scrape-detail': {
        const { rows: scrapes } = await query('SELECT * FROM scrapes WHERE id=$1', [req.query.id]);
        if (!scrapes.length) return res.status(404).json({ error: 'Not found' });
        const { rows: leads } = await query('SELECT * FROM leads WHERE scrape_id=$1', [req.query.id]);
        const { rows: msgs } = await query('SELECT * FROM messages WHERE scrape_id=$1 ORDER BY id DESC', [req.query.id]);
        const { rows: tasks } = await query("SELECT * FROM task_progress WHERE ref_id=$1 AND task_type='scrape' ORDER BY id DESC LIMIT 1", [req.query.id]);
        return res.json({ scrape: scrapes[0], leads, messages: msgs, task: tasks[0] || null });
      }

      case 'models': {
        const s = await getSettings();
        if (!s.openrouter_api_key) return res.json({ models: [] });
        const models = await listOpenRouterModels(s.openrouter_api_key);
        return res.json({ models: [...models.filter(m => m.id.includes(':free')), ...models.filter(m => !m.id.includes(':free'))] });
      }

      case 'validate-model': {
        const s = await getSettings();
        if (!s.openrouter_api_key) return res.json({ valid: false });
        const models = await listOpenRouterModels(s.openrouter_api_key);
        return res.json({ valid: models.some(m => m.id === req.body?.model_id) });
      }

      case 'generate': {
        const { scrapeId, provider, model, webhook_url, instructions } = req.body;
        const s = await getSettings();
        await query("INSERT INTO task_progress(task_type,ref_id,status) VALUES('generate',$1,'running')", [scrapeId]);
        const { rows: leads } = await query('SELECT * FROM leads WHERE scrape_id=$1', [scrapeId]);
        const { rows: sr } = await query('SELECT category,city FROM scrapes WHERE id=$1', [scrapeId]);
        const cat = sr[0]?.category || '', cit = sr[0]?.city || '';
        let done = 0, fail = 0;
        for (const lead of leads) {
          try {
            const ld = { name: lead.name, email: lead.email, phone: lead.phone, website: lead.website, rating: lead.rating, address: lead.address, category: cat, city: cit };
            let content = '', subject = '';
            if (provider === 'n8n') {
              const r = await generateViaN8n(webhook_url, ld, instructions);
              content = r.content; subject = r.subject;
            } else {
              content = await generateViaOpenRouter(s.openrouter_api_key, model || 'mistralai/mistral-7b-instruct:free', ld, instructions);
            }
            await query(
              'INSERT INTO messages(lead_id,scrape_id,provider,model_used,webhook_url,custom_instructions,content,subject,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
              [lead.id, scrapeId, provider, model||'', webhook_url||'', instructions||'', content, subject, content ? 'draft' : 'failed']
            );
            done++;
          } catch (e) {
            await query("INSERT INTO messages(lead_id,scrape_id,provider,status,error) VALUES($1,$2,$3,'failed',$4)", [lead.id, scrapeId, provider, e.message]);
            fail++;
          }
        }
        const st = fail > 0 && done > 0 ? 'completed_with_errors' : fail > 0 ? 'failed' : 'completed';
        await query("UPDATE task_progress SET status=$1,total=$2,completed=$3,failed=$4 WHERE ref_id=$5 AND task_type='generate'", [st, leads.length, done, fail, scrapeId]);
        return res.json({ success: true, total: leads.length, completed: done, failed: fail });
      }

      case 'messages': {
        let sql = 'SELECT m.*, l.name as lead_name, l.email as lead_email FROM messages m LEFT JOIN leads l ON m.lead_id=l.id WHERE 1=1';
        const p = [];
        if (req.query.scrape_id) { sql += ' AND m.scrape_id=$'+(p.length+1); p.push(req.query.scrape_id); }
        if (req.query.status) { sql += ' AND m.status=$'+(p.length+1); p.push(req.query.status); }
        sql += ' ORDER BY m.id DESC';
        const { rows } = await query(sql, p);
        return res.json({ messages: rows });
      }

      case 'delete-message': {
        await query('DELETE FROM messages WHERE id=$1', [req.body?.id || req.query.id]);
        return res.json({ success: true });
      }

      case 'send': {
        const s = await getSettings();
        const { rows: msgs } = await query('SELECT * FROM messages WHERE id=$1', [req.query.id || req.body?.id]);
        if (!msgs.length) return res.status(404).json({ error: 'Not found' });
        const { rows: lds } = await query('SELECT * FROM leads WHERE id=$1', [msgs[0].lead_id]);
        if (!lds.length || !lds[0].email) return res.status(400).json({ error: 'No email' });
        try {
          await sendViaBrevo(s.brevo_api_key, {
            toEmail: lds[0].email, toName: lds[0].name, subject: msgs[0].subject || 'Hello',
            htmlContent: msgs[0].content, senderName: req.body?.sender_name || s.sender_name,
            senderEmail: req.body?.sender_email || s.sender_email,
          });
          await query("UPDATE messages SET status='sent' WHERE id=$1", [msgs[0].id]);
          return res.json({ success: true });
        } catch (e) {
          await query("UPDATE messages SET status='failed',error=$1 WHERE id=$2", [e.message, msgs[0].id]);
          return res.json({ success: false, error: e.message });
        }
      }

      case 'send-batch': {
        const s = await getSettings();
        const { scrapeId } = req.body;
        await query("INSERT INTO task_progress(task_type,ref_id,status) VALUES('send',$1,'running')", [scrapeId]);
        const { rows: msgs } = await query("SELECT * FROM messages WHERE scrape_id=$1 AND status='draft'", [scrapeId]);
        let done = 0, fail = 0;
        for (const msg of msgs) {
          const { rows: lds } = await query('SELECT * FROM leads WHERE id=$1', [msg.lead_id]);
          if (!lds.length || !lds[0].email) {
            await query("UPDATE messages SET status='failed',error='No email' WHERE id=$1", [msg.id]); fail++; continue;
          }
          try {
            await sendViaBrevo(s.brevo_api_key, {
              toEmail: lds[0].email, toName: lds[0].name, subject: msg.subject || 'Hello',
              htmlContent: msg.content, senderName: s.sender_name, senderEmail: s.sender_email,
            });
            await query("UPDATE messages SET status='sent' WHERE id=$1", [msg.id]); done++;
          } catch (e) {
            await query("UPDATE messages SET status='failed',error=$1 WHERE id=$2", [e.message, msg.id]); fail++;
          }
        }
        const st = fail > 0 && done > 0 ? 'completed_with_errors' : fail > 0 ? 'failed' : 'completed';
        await query("UPDATE task_progress SET status=$1,total=$2,completed=$3,failed=$4 WHERE ref_id=$5 AND task_type='send'", [st, msgs.length, done, fail, scrapeId]);
        return res.json({ success: true, total: msgs.length, completed: done, failed: fail });
      }

      case 'task': {
        // Check Apify status if scrape task
        if (req.query.type === 'scrape') {
          const { rows: scrapes } = await query("SELECT * FROM scrapes WHERE id=$1 AND status='running' AND apify_run_id!=''", [req.query.refId]);
          if (scrapes.length && scrapes[0].apify_run_id) {
            const s = await getSettings();
            try {
              const sd = await getApifyRunStatus(s.apify_api_key, scrapes[0].apify_run_id);
              if (sd.status === 'SUCCEEDED') {
                const results = await getApifyResults(s.apify_api_key, scrapes[0].apify_run_id);
                for (const item of results) {
                  await query(
                    'INSERT INTO leads(scrape_id,name,email,phone,website,rating,address,profile_json) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
                    [req.query.refId, item.name||item.title||'', item.email||'', item.phone||'', item.website||'', parseFloat(item.rating||item.totalScore||0), item.address||'', JSON.stringify(item)]
                  );
                }
                const { rows: cnt } = await query('SELECT COUNT(*) as c FROM leads WHERE scrape_id=$1', [req.query.refId]);
                await query('UPDATE scrapes SET status=$1,total_leads=$2 WHERE id=$3', ['completed', parseInt(cnt[0].c), req.query.refId]);
                await query("UPDATE task_progress SET status='completed',total=$1 WHERE ref_id=$2 AND task_type='scrape'", [parseInt(cnt[0].c), req.query.refId]);
              } else if (['FAILED','TIMED-OUT','ABORTED'].includes(sd.status)) {
                await query("UPDATE scrapes SET status='failed' WHERE id=$1", [req.query.refId]);
                await query("UPDATE task_progress SET status='failed' WHERE ref_id=$1 AND task_type='scrape'", [req.query.refId]);
              }
            } catch (e) { /* Apify API may still be processing */ }
          }
        }
        const { rows } = await query('SELECT * FROM task_progress WHERE task_type=$1 AND ref_id=$2 ORDER BY id DESC LIMIT 1', [req.query.type, req.query.refId]);
        return res.json(rows[0] || { status: '', total: 0, completed: 0, failed: 0 });
      }

      case 'test': {
        const { provider, key, url } = req.body;
        if (provider === 'openrouter') { await listOpenRouterModels(key); return res.json({ success: true }); }
        if (provider === 'apify') { const r = await fetch(`https://api.apify.com/v2/acts?token=${key}&my=true&limit=1`); return res.json({ success: r.ok }); }
        if (provider === 'brevo') { const r = await fetch('https://api.brevo.com/v3/account', { headers: { 'api-key': key, 'Accept': 'application/json' } }); return res.json({ success: r.ok }); }
        if (provider === 'n8n') { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ test: true }) }); return res.json({ success: r.ok }); }
        return res.status(400).json({ error: 'Unknown provider' });
      }

      case 'clear': {
        await query('DELETE FROM messages'); await query('DELETE FROM leads');
        await query('DELETE FROM scrapes'); await query('DELETE FROM task_progress');
        return res.json({ success: true });
      }

      default:
        return res.status(404).json({ error: 'Unknown action' });
    }
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message });
  }
}
