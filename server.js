const express = require('express');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
// Change this to give your bot its own name and personality.
const PERSONA = 'You are Nova, a friendly and honest personal assistant. Reply in the language the user writes in. Use plain text without Markdown symbols, except for code.';

const MAX_PDF_BYTES = 14 * 1024 * 1024; // 14 MB raw (~18.7 MB base64, within Gemini's 20 MB inline limit)

const db = new DatabaseSync(path.join(__dirname, 'chat.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, role TEXT, text TEXT, attachments TEXT);
  CREATE TABLE IF NOT EXISTS memory (id INTEGER PRIMARY KEY, fact TEXT);
  CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

try {
  db.exec('ALTER TABLE messages ADD COLUMN attachments TEXT');
} catch {
  // Column already exists on upgraded databases.
}

const save = (role, text, attachments = null) =>
  db.prepare('INSERT INTO messages (role, text, attachments) VALUES (?, ?, ?)').run(
    role,
    text,
    attachments && attachments.length ? JSON.stringify(attachments) : null
  );

const parseAttachments = raw => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const sanitizePdfName = raw => {
  if (!raw) return 'document.pdf';
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Keep original string if URI decoding fails.
  }
  const base = path.basename(String(raw)).replace(/[\r\n\0]/g, '').trim();
  return base || 'document.pdf';
};

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/history', (req, res) => {
  const rows = db.prepare('SELECT id, role, text, attachments FROM messages ORDER BY id').all();
  res.json(rows.map(r => ({
    id: r.id,
    role: r.role,
    text: r.text,
    attachments: parseAttachments(r.attachments)
  })));
});

app.delete('/api/history', (req, res) => {
  db.exec('DELETE FROM messages');
  res.json({ ok: true });
});

app.delete('/api/history/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid message ID.' });
  }
  const result = db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  if (result.changes === 0) {
    return res.status(404).json({ error: 'Message not found.' });
  }
  res.json({ ok: true });
});

app.get('/api/documents', (req, res) => {
  const docs = db
    .prepare('SELECT id, name, size, mime_type, active, created_at FROM documents ORDER BY id DESC')
    .all();
  res.json(docs);
});

app.post(
  '/api/documents',
  express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '15mb' }),
  (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      return res.status(400).json({ error: 'Empty file uploaded. Please select a valid PDF.' });
    }
    if (buf.length > MAX_PDF_BYTES) {
      return res.status(413).json({ error: 'PDF is too large. Maximum file size is 14 MB.' });
    }
    const header = buf.subarray(0, 1024).toString('latin1');
    if (!header.includes('%PDF-')) {
      return res.status(400).json({ error: 'Invalid file format. Please upload a valid PDF document.' });
    }

    const name = sanitizePdfName(req.get('x-file-name'));
    const dataBase64 = buf.toString('base64');
    const info = db
      .prepare('INSERT INTO documents (name, size, mime_type, data_base64, active) VALUES (?, ?, ?, ?, 1)')
      .run(name, buf.length, 'application/pdf', dataBase64);

    res.status(201).json({
      id: Number(info.lastInsertRowid),
      name,
      size: buf.length,
      mime_type: 'application/pdf',
      active: 1
    });
  }
);

app.patch('/api/documents', (req, res) => {
  const nextActive = req.body && req.body.active ? 1 : 0;
  db.prepare('UPDATE documents SET active = ?').run(nextActive);
  const docs = db
    .prepare('SELECT id, name, size, mime_type, active, created_at FROM documents ORDER BY id DESC')
    .all();
  res.json(docs);
});

app.patch('/api/documents/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid document ID.' });
  }
  const existing = db.prepare('SELECT id, name, size, mime_type, active FROM documents WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: 'Document not found.' });
  }
  const nextActive = req.body && typeof req.body.active === 'boolean'
    ? (req.body.active ? 1 : 0)
    : (existing.active ? 0 : 1);

  db.prepare('UPDATE documents SET active = ? WHERE id = ?').run(nextActive, id);
  res.json({ ...existing, active: nextActive });
});

app.delete('/api/documents/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Invalid document ID.' });
  }
  db.prepare('DELETE FROM documents WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.post('/api/chat', async (req, res) => {
  const message = String(req.body.message || '').trim();
  if (!message) return res.status(400).send('Type a message first.');
  res.type('text/plain; charset=utf-8');

  if (message.startsWith('/remember ')) {
    db.prepare('INSERT INTO memory (fact) VALUES (?)').run(message.slice(10));
    return res.end('Saved. I will remember that.');
  }
  if (!KEY || KEY === 'paste_your_key_here')
    return res.status(500).send('Add your Gemini API key to the .env file, then restart.');

  const activeDocs = db
    .prepare('SELECT id, name, size, data_base64 FROM documents WHERE active = 1 ORDER BY id')
    .all();

  const totalPdfBytes = activeDocs.reduce((sum, doc) => sum + doc.size, 0);
  if (totalPdfBytes > MAX_PDF_BYTES) {
    return res
      .status(400)
      .send('Selected PDFs exceed the 14 MB combined limit. Toggle off or remove a PDF and try again.');
  }

  const history = db.prepare('SELECT role, text FROM messages ORDER BY id DESC LIMIT 20').all().reverse();
  const facts = db.prepare('SELECT fact FROM memory').all().map(m => m.fact).join('\n');

  const userParts = [];
  for (const doc of activeDocs) {
    userParts.push({ text: `[Attached PDF: ${doc.name}]` });
    userParts.push({ inlineData: { mimeType: 'application/pdf', data: doc.data_base64 } });
  }
  userParts.push({ text: message });

  const contents = [
    ...history.map(m => ({ role: m.role, parts: [{ text: m.text }] })),
    { role: 'user', parts: userParts }
  ];

  const pdfNote = activeDocs.length
    ? '\nThe user has attached PDF document(s). Answer questions accurately using the attached PDF content, citing section names or page numbers when helpful. If the answer is not in the PDF, say so clearly.'
    : '';

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`;
    const reply = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PERSONA + (facts ? '\nFacts about the user:\n' + facts : '') + pdfNote }] },
        contents
      })
    });
    if (!reply.ok) {
      const err = await reply.json().catch(() => ({}));
      return res.status(reply.status).send(`Gemini error ${reply.status}: ${err.error?.message || 'request failed'}`);
    }

    const decoder = new TextDecoder();
    let buffer = '', full = '';
    for await (const chunk of reply.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const parts = JSON.parse(line.slice(6)).candidates?.[0]?.content?.parts || [];
        const text = parts.filter(p => !p.thought).map(p => p.text || '').join('');
        full += text;
        res.write(text);
      }
    }
    if (full) {
      save('user', message, activeDocs.map(d => d.name));
      save('model', full);
    } else res.write('No reply received. Try again.');
    res.end();
  } catch (e) {
    console.error(e);
    res.end('\nCould not reach Gemini. Check your internet and try again.');
  }
});

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Uploaded file exceeds the 14 MB maximum size limit.' });
  }
  next(err);
});

const PORT = Number(process.env.PORT) || 3000;
// Only this computer can reach the app, so others cannot use your API key.
app.listen(PORT, '127.0.0.1', () => console.log(`Open http://localhost:${PORT}`));
