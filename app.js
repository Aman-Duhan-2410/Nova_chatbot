import { createNovaScene } from './nova3d.js';

const $ = id => document.getElementById(id);

const nova3d = createNovaScene($('nova-canvas'));

let documents = [];
let historyCount = 0;
let isBusy = false;
let dragDepth = 0;

// Voice state
let autoSpeak = localStorage.getItem('nova_auto_speak') === 'true';
let recognition = null;
let isListening = false;
let activeMicTarget = null; // 'landing' | 'chat'

function showToast(message, isError = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.remove('hidden');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.add('hidden'), 3600);
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function switchView(view) {
  const toChat = view === 'chat';
  $('landing-view').classList.toggle('view-hidden', toChat);
  $('chat-view').classList.toggle('view-hidden', !toChat);
  nova3d.setMode(toChat ? 'chat' : 'landing');
  if (toChat) {
    setTimeout(() => $('input').focus(), 220);
  }
}

// ---------- Voice Output (Text-to-Speech) ----------

function updateVoiceButtons() {
  const label = autoSpeak ? '🔊 Voice: On' : '🔊 Voice: Off';
  $('voice-toggle-btn').textContent = label;
  $('landing-voice-toggle').textContent = label;
  $('voice-toggle-btn').classList.toggle('on', autoSpeak);
  $('landing-voice-toggle').classList.toggle('on', autoSpeak);
}

function updateSpeakingUI(speaking) {
  nova3d.setSpeaking(speaking);
  $('stop-speech-btn').classList.toggle('hidden', !speaking);
}

function stopSpeaking() {
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  updateSpeakingUI(false);
}

function cleanTextForSpeech(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
    .replace(/[`*_#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function speakText(text, { queue = false } = {}) {
  if (!('speechSynthesis' in window)) {
    if (!queue) showToast('Voice playback is not supported in this browser.', true);
    return;
  }
  const clean = cleanTextForSpeech(text);
  if (!clean) return;
  if (!queue) window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.rate = 1.02;
  utterance.pitch = 1.0;
  utterance.onstart = () => updateSpeakingUI(true);
  utterance.onend = () => {
    if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
      updateSpeakingUI(false);
    }
  };
  utterance.onerror = () => updateSpeakingUI(false);

  updateSpeakingUI(true);
  window.speechSynthesis.speak(utterance);
}

function toggleAutoSpeak() {
  autoSpeak = !autoSpeak;
  localStorage.setItem('nova_auto_speak', String(autoSpeak));
  updateVoiceButtons();
  if (!autoSpeak) {
    stopSpeaking();
    showToast('Auto-voice replies turned off');
  } else {
    showToast('Auto-voice replies turned on');
  }
}

// ---------- Voice Input (Speech-to-Text) ----------

function setListeningUI(listening, target = null) {
  isListening = listening;
  activeMicTarget = listening ? target : null;
  nova3d.setListening(listening);
  $('mic-btn').classList.toggle('listening', listening && target === 'chat');
  $('landing-mic-btn').classList.toggle('listening', listening && target === 'landing');
  $('mic-btn').textContent = listening && target === 'chat' ? '⏹' : '🎙';
  $('landing-mic-btn').textContent = listening && target === 'landing' ? '⏹' : '🎙';
}

function stopListening() {
  if (recognition && isListening) {
    try {
      recognition.stop();
    } catch {
      // Ignore already stopped recognition.
    }
  }
  setListeningUI(false);
}

function startListening(target) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast('Voice input requires Chrome, Edge, or Safari with SpeechRecognition support.', true);
    return;
  }

  if (isListening) {
    const sameTarget = activeMicTarget === target;
    stopListening();
    if (sameTarget) return;
  }

  stopSpeaking();

  const rec = new SpeechRec();
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = true;
  rec.continuous = false;
  recognition = rec;

  const inputEl = target === 'landing' ? $('landing-prompt-input') : $('input');
  let finalTranscript = '';

  setListeningUI(true, target);
  showToast('Listening... speak now');

  rec.onresult = event => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const chunk = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += chunk + ' ';
      } else {
        interim += chunk;
      }
    }
    inputEl.value = (finalTranscript + interim).trim();
    if (target === 'chat') {
      inputEl.style.height = 'auto';
      inputEl.style.height = Math.min(inputEl.scrollHeight, 160) + 'px';
    }
  };

  rec.onerror = event => {
    setListeningUI(false);
    if (event.error === 'not-allowed') {
      showToast('Microphone access was blocked. Allow microphone permission to use voice.', true);
    } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
      showToast(`Voice input error: ${event.error}`, true);
    }
  };

  rec.onend = async () => {
    const captured = inputEl.value.trim();
    const endedTarget = activeMicTarget;
    setListeningUI(false);
    if (captured && finalTranscript.trim()) {
      inputEl.value = '';
      if (endedTarget === 'chat') {
        inputEl.style.height = 'auto';
      } else {
        switchView('chat');
      }
      await sendMessage(captured);
    }
  };

  try {
    rec.start();
  } catch {
    setListeningUI(false);
    showToast('Could not start microphone.', true);
  }
}

// ---------- History & Messages ----------

function updateHistoryControls() {
  const hasHistory = historyCount > 0;
  $('resume-btn').textContent = hasHistory
    ? `Resume Chat (${Math.ceil(historyCount / 2)})`
    : 'Open Chat';
  $('landing-delete-chat-btn').classList.toggle('hidden', !hasHistory);
  $('clear').disabled = !hasHistory || isBusy;
}

function renderEmptyState() {
  if ($('log').children.length > 0) return;
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  const activeCount = documents.filter(d => d.active).length;
  const totalCount = documents.length;
  if (activeCount > 0) {
    empty.innerHTML = `<h3>PDF Ready for Questions</h3><p>${activeCount} PDF document${activeCount > 1 ? 's' : ''} selected. Ask anything below or tap a quick prompt above.</p>`;
  } else if (totalCount > 0) {
    empty.innerHTML = `<h3>PDFs Currently Unselected</h3><p>All uploaded PDFs are unselected, so NOVA will chat normally without reading them. Click any PDF above to select it.</p>`;
  } else {
    empty.innerHTML = `<h3>Welcome to Nova</h3><p>Ask any question, tap 🎙 to speak, upload a PDF to analyze it, or type <code>/remember ...</code> to save a fact.</p>`;
  }
  $('log').append(empty);
}

function addMessage(role, text, attachments = [], messageId = null) {
  const empty = $('log').querySelector('.empty-state');
  if (empty) empty.remove();

  const wrap = document.createElement('div');
  wrap.className = `msg-wrap ${role}`;
  if (messageId) wrap.dataset.id = String(messageId);

  if (attachments && attachments.length) {
    const tagRow = document.createElement('div');
    tagRow.className = 'msg-attachments';
    for (const name of attachments) {
      const tag = document.createElement('span');
      tag.className = 'msg-file-tag';
      tag.textContent = `PDF: ${name}`;
      tagRow.append(tag);
    }
    wrap.append(tagRow);
  }

  const bubble = document.createElement('div');
  bubble.className = 'msg';
  bubble.textContent = text;
  wrap.append(bubble);

  const actions = document.createElement('div');
  actions.className = 'msg-actions';

  if (role === 'model') {
    const listenBtn = document.createElement('button');
    listenBtn.type = 'button';
    listenBtn.className = 'msg-action-btn';
    listenBtn.textContent = '🔊 Listen';
    listenBtn.onclick = () => speakText(bubble.textContent);
    actions.append(listenBtn);
  }

  if (messageId) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'msg-action-btn delete';
    delBtn.textContent = '🗑 Delete';
    delBtn.onclick = () => deleteSingleMessage(messageId, wrap);
    actions.append(delBtn);
  }

  if (actions.children.length) {
    wrap.append(actions);
  }

  $('log').append(wrap);
  $('log').scrollTop = $('log').scrollHeight;
  return bubble;
}

async function deleteSingleMessage(id, wrapEl) {
  const res = await fetch(`/api/history/${id}`, { method: 'DELETE' });
  if (!res.ok) {
    showToast('Could not delete that message.', true);
    return;
  }
  wrapEl.remove();
  historyCount = Math.max(0, historyCount - 1);
  updateHistoryControls();
  renderEmptyState();
  showToast('Message deleted');
}

async function deleteAllHistory() {
  stopSpeaking();
  const res = await fetch('/api/history', { method: 'DELETE' });
  if (!res.ok) {
    showToast('Failed to delete previous chat.', true);
    return;
  }
  historyCount = 0;
  updateHistoryControls();
  $('log').replaceChildren();
  renderEmptyState();
  showToast('Previous chat deleted');
}

// ---------- Documents (Select / Unselect / Delete) ----------

function renderDocuments() {
  const tray = $('doc-tray');
  const quickbar = $('pdf-quickbar');
  const landingList = $('landing-doc-list');
  const activeDocs = documents.filter(d => d.active);

  nova3d.setHasDocs(activeDocs.length > 0);

  if (documents.length === 0) {
    $('landing-pdf-count').textContent = 'No PDFs yet';
  } else if (activeDocs.length === 0) {
    $('landing-pdf-count').textContent = `${documents.length} PDF (unselected)`;
  } else {
    $('landing-pdf-count').textContent = `${activeDocs.length}/${documents.length} PDF selected`;
  }

  $('landing-unselect-btn').classList.toggle('hidden', activeDocs.length === 0);

  // Landing PDF chips (click toggles selected/unselected)
  landingList.replaceChildren();
  for (const doc of documents.slice(0, 6)) {
    const chip = document.createElement('div');
    chip.className = 'doc-chip ' + (doc.active ? 'active' : 'unselected');
    chip.title = doc.active ? 'Selected — click to unselect' : 'Unselected — click to select';

    const label = document.createElement('span');
    label.textContent = `${doc.active ? '☑' : '☐'} ${doc.name}`;

    const size = document.createElement('span');
    size.className = 'doc-size';
    size.textContent = formatBytes(doc.size);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'doc-remove';
    removeBtn.textContent = '×';
    removeBtn.title = 'Delete PDF';
    removeBtn.onclick = async e => {
      e.stopPropagation();
      await deleteDocument(doc.id);
    };

    chip.onclick = () => toggleDocument(doc.id, !doc.active);
    chip.append(label, size, removeBtn);
    landingList.append(chip);
  }

  // Chat PDF tray
  tray.replaceChildren();
  const label = document.createElement('span');
  label.className = 'doc-tray-label';
  if (documents.length === 0) {
    label.textContent = 'No PDF uploaded';
  } else if (activeDocs.length === 0) {
    label.textContent = 'PDFs unselected (Nova will ignore them):';
  } else {
    label.textContent = `Selected PDFs (${activeDocs.length}/${documents.length}):`;
  }
  tray.append(label);

  for (const doc of documents) {
    const chip = document.createElement('div');
    chip.className = 'doc-chip ' + (doc.active ? 'active' : 'unselected');
    chip.title = doc.active
      ? 'Selected for Q&A (click to unselect)'
      : 'Unselected (click to select)';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = `${doc.active ? '☑' : '☐'} ${doc.name}`;

    const sizeSpan = document.createElement('span');
    sizeSpan.className = 'doc-size';
    sizeSpan.textContent = formatBytes(doc.size);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'doc-remove';
    removeBtn.textContent = '×';
    removeBtn.title = 'Remove PDF';
    removeBtn.onclick = async e => {
      e.stopPropagation();
      await deleteDocument(doc.id);
    };

    chip.onclick = () => toggleDocument(doc.id, !doc.active);
    chip.append(nameSpan, sizeSpan, removeBtn);
    tray.append(chip);
  }

  if (documents.length > 0) {
    const bulkBtn = document.createElement('button');
    bulkBtn.type = 'button';
    bulkBtn.className = 'chip-btn';
    const anyActive = activeDocs.length > 0;
    bulkBtn.textContent = anyActive ? 'Unselect All' : 'Select All';
    bulkBtn.onclick = () => setAllDocumentsActive(!anyActive);
    tray.append(bulkBtn);
  }

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'chip-btn';
  addBtn.textContent = '+ Upload PDF';
  addBtn.onclick = () => $('pdf-input').click();
  tray.append(addBtn);

  quickbar.classList.toggle('hidden', activeDocs.length === 0);
  $('chat-status').textContent = activeDocs.length
    ? `${activeDocs.length} PDF${activeDocs.length > 1 ? 's' : ''} selected`
    : (documents.length ? 'PDFs unselected' : 'Online');

  $('input').placeholder = activeDocs.length
    ? 'Ask about your selected PDF(s)... (Shift+Enter for new line)'
    : 'Ask NOVA anything (no PDF selected)...';

  if ($('log').querySelector('.empty-state')) {
    $('log').querySelector('.empty-state').remove();
    renderEmptyState();
  }
}

async function loadDocuments() {
  const res = await fetch('/api/documents');
  if (res.ok) {
    documents = await res.json();
    renderDocuments();
  }
}

async function loadHistory({ preserveScroll = false } = {}) {
  const prevScroll = $('log').scrollTop;
  const res = await fetch('/api/history');
  if (!res.ok) return;
  const items = await res.json();
  historyCount = items.length;
  updateHistoryControls();

  $('log').replaceChildren();
  if (items.length === 0) {
    renderEmptyState();
  } else {
    items.forEach(m => addMessage(m.role, m.text, m.attachments || [], m.id));
  }
  if (preserveScroll) {
    $('log').scrollTop = prevScroll;
  }
}

async function uploadPdfFiles(fileList, enterChatAfter = false) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  let uploaded = 0;
  for (const file of files) {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      showToast(`"${file.name}" is not a PDF file.`, true);
      continue;
    }
    if (file.size > 14 * 1024 * 1024) {
      showToast(`"${file.name}" exceeds the 14 MB limit.`, true);
      continue;
    }

    $('dropzone-status').textContent = `Uploading ${file.name}...`;
    try {
      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-File-Name': encodeURIComponent(file.name)
        },
        body: file
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(payload.error || `Failed to upload ${file.name}.`, true);
        continue;
      }
      uploaded++;
      nova3d.pulse();
      showToast(`Uploaded "${payload.name}"`);
    } catch {
      showToast(`Upload failed for "${file.name}".`, true);
    }
  }

  $('dropzone-status').textContent = 'Drop any PDF here or click to browse (max 14 MB)';
  await loadDocuments();

  if (uploaded > 0 && enterChatAfter) {
    switchView('chat');
  }
}

async function toggleDocument(id, active) {
  const res = await fetch(`/api/documents/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active })
  });
  if (res.ok) {
    await loadDocuments();
    showToast(active ? 'PDF selected' : 'PDF unselected');
  }
}

async function setAllDocumentsActive(active) {
  const res = await fetch('/api/documents', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active })
  });
  if (res.ok) {
    documents = await res.json();
    renderDocuments();
    showToast(active ? 'All PDFs selected' : 'All PDFs unselected');
  }
}

async function deleteDocument(id) {
  const res = await fetch(`/api/documents/${id}`, { method: 'DELETE' });
  if (res.ok) {
    await loadDocuments();
    showToast('PDF removed');
  }
}

// ---------- Chat Streaming + Sentence Voice Output ----------

async function sendMessage(rawMessage) {
  const message = String(rawMessage || '').trim();
  if (!message || isBusy) return;

  stopSpeaking();
  isBusy = true;
  $('send').disabled = true;
  updateHistoryControls();
  nova3d.setThinking(true);
  nova3d.pulse();

  const activeNames = message.startsWith('/remember ')
    ? []
    : documents.filter(d => d.active).map(d => d.name);

  addMessage('user', message, activeNames);
  const out = addMessage('model', 'Thinking...');

  let spokenIndex = 0;
  let fullText = '';

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message })
    });
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      fullText += value;
      out.textContent = fullText;
      $('log').scrollTop = $('log').scrollHeight;

      if (autoSpeak) {
        const pending = fullText.slice(spokenIndex);
        const match = pending.match(/[\s\S]*?[.!?\n](?=\s|$)/);
        if (match) {
          speakText(match[0], { queue: true });
          spokenIndex += match[0].length;
        }
      }
    }

    if (autoSpeak && fullText.slice(spokenIndex).trim()) {
      speakText(fullText.slice(spokenIndex), { queue: true });
    }

    if (res.ok && !message.startsWith('/remember ')) {
      await loadHistory();
      $('log').scrollTop = $('log').scrollHeight;
    }
  } catch {
    out.textContent = 'Connection lost. Check that the server is still running.';
  } finally {
    isBusy = false;
    $('send').disabled = false;
    updateHistoryControls();
    nova3d.setThinking(false);
  }
}

// 3D card tilt micro-interaction on the starting page
document.querySelectorAll('.tilt-card').forEach(card => {
  card.addEventListener('pointermove', e => {
    const rect = card.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    card.style.transform = `rotateX(${(-y * 6).toFixed(2)}deg) rotateY(${(x * 6).toFixed(2)}deg)`;
  });
  card.addEventListener('pointerleave', () => {
    card.style.transform = 'rotateX(0deg) rotateY(0deg)';
  });
});

// Landing & navigation events
$('resume-btn').onclick = () => switchView('chat');
$('enter-chat-btn').onclick = () => switchView('chat');
$('home-btn').onclick = () => switchView('landing');
$('landing-delete-chat-btn').onclick = deleteAllHistory;
$('landing-unselect-btn').onclick = () => setAllDocumentsActive(false);

// Voice controls
$('landing-voice-toggle').onclick = toggleAutoSpeak;
$('voice-toggle-btn').onclick = toggleAutoSpeak;
$('stop-speech-btn').onclick = stopSpeaking;
$('landing-mic-btn').onclick = () => startListening('landing');
$('mic-btn').onclick = () => startListening('chat');

$('landing-dropzone').onclick = () => $('pdf-input').click();
$('landing-dropzone').onkeydown = e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    $('pdf-input').click();
  }
};
$('landing-upload-btn').onclick = () => $('pdf-input').click();
$('attach-btn').onclick = () => $('pdf-input').click();

$('pdf-input').onchange = async e => {
  const inLanding = !$('landing-view').classList.contains('view-hidden');
  await uploadPdfFiles(e.target.files, inLanding);
  e.target.value = '';
};

$('landing-quick-form').onsubmit = async e => {
  e.preventDefault();
  const val = $('landing-prompt-input').value.trim();
  if (!val) {
    switchView('chat');
    return;
  }
  $('landing-prompt-input').value = '';
  switchView('chat');
  await sendMessage(val);
};

document.querySelectorAll('[data-starter]').forEach(btn => {
  btn.onclick = async () => {
    const prompt = btn.getAttribute('data-starter');
    if (prompt.toLowerCase().includes('uploaded pdf') && !documents.some(d => d.active)) {
      showToast('Select or upload a PDF first, then ask Nova to summarize it.');
      $('pdf-input').click();
      return;
    }
    switchView('chat');
    await sendMessage(prompt);
  };
});

document.querySelectorAll('[data-pdf-prompt]').forEach(btn => {
  btn.onclick = async () => {
    const prompt = btn.getAttribute('data-pdf-prompt');
    await sendMessage(prompt);
  };
});

// Chat composer
$('form').onsubmit = async e => {
  e.preventDefault();
  const message = $('input').value.trim();
  if (!message || isBusy) return;
  $('input').value = '';
  $('input').style.height = 'auto';
  await sendMessage(message);
};

$('input').oninput = () => {
  const el = $('input');
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 160) + 'px';
};

$('input').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('form').requestSubmit();
  }
};

$('clear').onclick = deleteAllHistory;

// Global drag-and-drop for PDFs across both starting page and chat
window.addEventListener('dragenter', e => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
    dragDepth++;
    $('drag-overlay').classList.remove('hidden');
    $('landing-dropzone').classList.add('drag-over');
    nova3d.setDragActive(true);
  }
});

window.addEventListener('dragover', e => {
  e.preventDefault();
});

window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    $('drag-overlay').classList.add('hidden');
    $('landing-dropzone').classList.remove('drag-over');
    nova3d.setDragActive(false);
  }
});

window.addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  $('drag-overlay').classList.add('hidden');
  $('landing-dropzone').classList.remove('drag-over');
  nova3d.setDragActive(false);

  if (e.dataTransfer?.files?.length) {
    const inLanding = !$('landing-view').classList.contains('view-hidden');
    await uploadPdfFiles(e.dataTransfer.files, inLanding);
  }
});

// Initial hydration
updateVoiceButtons();
await Promise.all([loadDocuments(), loadHistory()]);
