/**
 * app.js — Trinethra Frontend Logic
 * Handles: API communication, UI state, rendering results, evidence filtering
 */

const API_BASE = 'http://localhost:3001/api';

// ── DOM refs ──────────────────────────────────────────────────────────────
const transcriptInput = document.getElementById('transcript-input');
const analyzeBtn      = document.getElementById('analyze-btn');
const charCount       = document.getElementById('char-count');
const clearBtn        = document.getElementById('clear-btn');
const sampleBtn       = document.getElementById('sample-btn');
const sampleMenu      = document.getElementById('sample-menu');
const modelSelect     = document.getElementById('model-select');
const ollamaStatus    = document.getElementById('ollama-status');
const modelBadge      = document.getElementById('model-badge');

const inputSection    = document.getElementById('input-section');
const loadingSection  = document.getElementById('loading-section');
const resultsSection  = document.getElementById('results-section');
const errorBanner     = document.getElementById('error-banner');
const errorMessage    = document.getElementById('error-message');

// ── State ─────────────────────────────────────────────────────────────────
let lastResult        = null;
let currentFilter     = 'all';
let samplesData       = [];

// ══════════════════════════════════════════════════════════════════════════
// INITIALIZATION
// ══════════════════════════════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {
  checkOllamaHealth();
  loadSamples();
  setupEventListeners();
});

function setupEventListeners() {
  // Transcript input
  transcriptInput.addEventListener('input', () => {
    const len = transcriptInput.value.trim().length;
    charCount.textContent = `${transcriptInput.value.length.toLocaleString()} characters`;
    analyzeBtn.disabled = len < 50;
  });

  // Clear
  clearBtn.addEventListener('click', () => {
    transcriptInput.value = '';
    charCount.textContent = '0 characters';
    analyzeBtn.disabled = true;
  });

  // Sample dropdown toggle
  sampleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    sampleMenu.classList.toggle('hidden');
  });
  document.addEventListener('click', () => sampleMenu.classList.add('hidden'));

  // Analyze button
  analyzeBtn.addEventListener('click', runAnalysis);

  // New analysis
  document.getElementById('new-analysis-btn').addEventListener('click', showInputPanel);

  // Copy JSON
  document.getElementById('copy-json-btn').addEventListener('click', () => {
    if (!lastResult) return;
    navigator.clipboard.writeText(JSON.stringify(lastResult, null, 2))
      .then(() => showToast('JSON copied to clipboard'));
  });

  // Error dismiss
  document.getElementById('error-dismiss').addEventListener('click', () => {
    errorBanner.classList.add('hidden');
  });

  // Evidence filter buttons
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      filterEvidence(currentFilter);
    });
  });

  // Score override slider
  const slider = document.getElementById('score-override-input');
  const overrideDisplay = document.getElementById('score-override-display');
  slider.addEventListener('input', () => {
    const v = parseInt(slider.value);
    overrideDisplay.textContent = v;
    document.getElementById('score-number').textContent = v;
    const rubricLabel = getRubricLabel(v);
    document.getElementById('score-label').textContent = rubricLabel.label;
    document.getElementById('score-band').textContent  = rubricLabel.band;
    document.getElementById('score-band').className    = `score-band-badge ${rubricLabel.bandClass}`;
    updateGauge(v);
  });
}

// ══════════════════════════════════════════════════════════════════════════
// HEALTH CHECK
// ══════════════════════════════════════════════════════════════════════════
async function checkOllamaHealth() {
  try {
    const res  = await fetch(`${API_BASE}/health`);
    const data = await res.json();

    if (data.ollama === 'connected') {
      ollamaStatus.className = 'status-badge status-connected';
      ollamaStatus.querySelector('.status-text').textContent = 'Ollama connected';
      modelBadge.textContent = data.defaultModel;
      modelBadge.classList.remove('hidden');

      // Populate model select with available models
      if (data.availableModels && data.availableModels.length > 0) {
        populateModelSelect(data.availableModels);
      }
    } else {
      ollamaStatus.className = 'status-badge status-disconnected';
      ollamaStatus.querySelector('.status-text').textContent = 'Ollama not running';
    }
  } catch (_) {
    ollamaStatus.className = 'status-badge status-disconnected';
    ollamaStatus.querySelector('.status-text').textContent = 'Backend offline';
  }
}

function populateModelSelect(models) {
  const select = modelSelect;
  const currentVal = select.value;
  select.innerHTML = '';
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    if (m === currentVal || m.startsWith(currentVal)) opt.selected = true;
    select.appendChild(opt);
  });
  // Fallback if none matched
  if (!select.value) select.value = models[0];
}

// ══════════════════════════════════════════════════════════════════════════
// SAMPLE TRANSCRIPTS
// ══════════════════════════════════════════════════════════════════════════
async function loadSamples() {
  try {
    const res  = await fetch(`${API_BASE}/samples`);
    const data = await res.json();
    samplesData = data.samples || [];

    sampleMenu.innerHTML = '';
    samplesData.forEach(s => {
      const item = document.createElement('div');
      item.className = 'dropdown-item';
      item.innerHTML = `
        <span class="dropdown-item-name">${s.fellowName} — ${s.company}</span>
        <span class="dropdown-item-meta">${s.supervisorRole} · ${s.tenure}</span>
      `;
      item.addEventListener('click', () => {
        transcriptInput.value = s.transcript;
        charCount.textContent = `${s.transcript.length.toLocaleString()} characters`;
        analyzeBtn.disabled = false;
        sampleMenu.classList.add('hidden');
        // Pre-fill fellow context
        document.getElementById('fellow-name').value    = s.fellowName || '';
        document.getElementById('fellow-tenure').value  = s.tenure || '';
        // Scroll to textarea
        transcriptInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        transcriptInput.focus();
      });
      sampleMenu.appendChild(item);
    });
  } catch (_) {
    sampleMenu.innerHTML = '<div class="dropdown-loading">Could not load samples. Is the backend running?</div>';
  }
}

// ══════════════════════════════════════════════════════════════════════════
// ANALYSIS
// ══════════════════════════════════════════════════════════════════════════
async function runAnalysis() {
  const transcript = transcriptInput.value.trim();
  if (transcript.length < 50) return;

  const fellowContext = {
    name:      document.getElementById('fellow-name').value.trim() || null,
    tenure:    document.getElementById('fellow-tenure').value.trim() || null,
    placement: document.getElementById('fellow-placement').value.trim() || null
  };
  const model = modelSelect.value;

  // UI: loading state
  showLoading();

  // Animate loading steps
  const steps = ['step-send', 'step-extract', 'step-score', 'step-gaps'];
  const stepIntervals = [0, 4000, 10000, 18000];
  const timers = steps.map((id, i) =>
    setTimeout(() => {
      steps.forEach((s, j) => {
        const el = document.getElementById(s);
        if (j < i) el.className = 'loading-step done';
        else if (j === i) el.className = 'loading-step active';
        else el.className = 'loading-step';
      });
    }, stepIntervals[i])
  );

  try {
    const res = await fetch(`${API_BASE}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript, fellowContext, model })
    });

    timers.forEach(t => clearTimeout(t));

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || `Server error ${res.status}`);
    }

    const data = await res.json();
    lastResult = data.result;
    renderResults(lastResult);

  } catch (err) {
    timers.forEach(t => clearTimeout(t));
    showError('Analysis Failed', err.message || 'Unexpected error. Check console.');
    showInputPanel();
  }
}

// ══════════════════════════════════════════════════════════════════════════
// RENDER RESULTS
// ══════════════════════════════════════════════════════════════════════════
function renderResults(result) {
  // Model used
  document.getElementById('model-used-badge').textContent =
    result.modelUsed ? `Analyzed with: ${result.modelUsed}` : '';

  // Parse error banner
  const parseBanner = document.getElementById('parse-error-banner');
  if (result.parseError) {
    parseBanner.classList.remove('hidden');
    document.getElementById('raw-output-card').classList.remove('hidden');
    document.getElementById('raw-output-text').textContent = result.rawModelOutput || '';
  } else {
    parseBanner.classList.add('hidden');
    document.getElementById('raw-output-card').classList.add('hidden');
  }

  renderScore(result.score || {});
  renderEvidence(result.evidence || []);
  renderKpis(result.kpiMapping || []);
  renderGaps(result.gaps || []);
  renderQuestions(result.followUpQuestions || []);

  showResults();
}

// ── Score ─────────────────────────────────────────────────────────────────
function renderScore(score) {
  const val = score.value || 0;
  document.getElementById('score-number').textContent = val || '–';

  const rubric = getRubricLabel(val);
  document.getElementById('score-label').textContent   = score.label || rubric.label;
  const bandEl = document.getElementById('score-band');
  bandEl.textContent  = score.band || rubric.band;
  bandEl.className    = `score-band-badge ${rubric.bandClass}`;

  const conf = score.confidence || 'medium';
  document.getElementById('score-confidence').textContent = `Confidence: ${conf}`;

  document.getElementById('score-justification').textContent =
    score.justification || 'No justification provided.';

  // Bias warnings
  const biasSection = document.getElementById('bias-warnings-section');
  const biasList    = document.getElementById('bias-warnings-list');
  const warnings = score.biasWarnings || [];
  if (warnings.length > 0) {
    biasList.innerHTML = warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('');
    biasSection.classList.remove('hidden');
  } else {
    biasSection.classList.add('hidden');
  }

  // Gauge animation
  updateGauge(val);

  // Override slider
  const slider = document.getElementById('score-override-input');
  slider.value = val;
  document.getElementById('score-override-display').textContent = val;
}

function updateGauge(val) {
  const arc = document.getElementById('gauge-arc');
  const circumference = 314;
  const pct = Math.max(0, Math.min(10, val)) / 10;
  arc.style.strokeDashoffset = circumference - pct * circumference;

  // Color by band
  if (val <= 3) arc.style.stroke = 'var(--score-low)';
  else if (val <= 6) arc.style.stroke = 'var(--score-mid)';
  else arc.style.stroke = 'var(--score-high)';
}

// ── Evidence ──────────────────────────────────────────────────────────────
function renderEvidence(evidence) {
  const list = document.getElementById('evidence-list');
  if (!evidence.length) {
    list.innerHTML = '<p style="color:var(--text-muted);font-size:13px;">No evidence items extracted.</p>';
    return;
  }

  list.innerHTML = evidence.map((e, i) => {
    const signal       = (e.signal || 'neutral').toLowerCase();
    const layer        = (e.layer || 'layer1').toLowerCase();
    const dim          = (e.dimension || '').toLowerCase();
    const effortType   = (e.effortType || 'personal').toLowerCase();
    const lacksInit    = e.lacksInitiative === true;
    return `
      <div class="evidence-item ${signal}" data-signal="${signal}" data-layer="${layer}" data-index="${i}">
        <p class="evidence-quote">${escapeHtml(e.quote || '')}</p>
        <div class="evidence-meta">
          <span class="evidence-tag tag-${signal}">${capitalise(signal)}</span>
          <span class="evidence-tag ${layer === 'layer2' ? 'tag-layer2' : 'tag-layer1'}">${layer === 'layer2' ? '🔧 Layer 2 — Systems' : 'Layer 1 — Execution'}</span>
          <span class="evidence-tag ${effortType === 'system' ? 'tag-effort-system' : 'tag-effort-personal'}">${effortType === 'system' ? '✓ System effort' : '~ Personal effort'}</span>
          ${lacksInit ? '<span class="evidence-tag tag-no-initiative">⚠ No Initiative</span>' : ''}
          ${dim ? `<span class="evidence-tag tag-dim">${formatDimension(dim)}</span>` : ''}
        </div>
        <p class="evidence-interpretation">${escapeHtml(e.interpretation || '')}</p>
      </div>`;
  }).join('');
}

function filterEvidence(filter) {
  document.querySelectorAll('.evidence-item').forEach(el => {
    const signal = el.dataset.signal;
    const layer  = el.dataset.layer;
    if (filter === 'all') { el.style.display = ''; return; }
    if (filter === 'layer1') { el.style.display = layer === 'layer1' ? '' : 'none'; return; }
    if (filter === 'layer2') { el.style.display = layer === 'layer2' ? '' : 'none'; return; }
    el.style.display = signal === filter ? '' : 'none';
  });
}

// ── KPI Mapping ───────────────────────────────────────────────────────────
function renderKpis(kpis) {
  const grid = document.getElementById('kpi-list');
  if (!kpis.length) {
    grid.innerHTML = '<p class="kpi-empty">No KPI connections identified in transcript.</p>';
    return;
  }
  grid.innerHTML = kpis.map(k => {
    const type     = (k.systemOrPersonal || 'personal').toLowerCase();
    const strength = (k.kpiStrength || 'moderate').toLowerCase();
    const survives = k.survivesWithoutFellow === true;
    const isWeak   = strength === 'weak';
    return `
      <div class="kpi-item ${isWeak ? 'kpi-item-weak' : ''}">
        <div class="kpi-header">
          <span class="kpi-name">${escapeHtml(k.kpi || k.kpiId || 'KPI')}</span>
          <span class="kpi-type-badge kpi-type-${type}">${type === 'system' ? '✓ System' : '~ Personal'}</span>
        </div>
        <div class="kpi-badges">
          <span class="kpi-strength-badge kpi-strength-${strength}">${capitalise(strength)} signal</span>
          <span class="kpi-survive-badge ${survives ? 'survive-yes' : 'survive-no'}">${survives ? '✓ Survives Fellow' : '✗ Stops with Fellow'}</span>
        </div>
        <p class="kpi-evidence">${escapeHtml(k.evidence || '')}</p>
        ${k.note ? `<p class="kpi-note">${escapeHtml(k.note)}</p>` : ''}
      </div>`;
  }).join('');
}

// ── Gaps ──────────────────────────────────────────────────────────────────
function renderGaps(gaps) {
  const list = document.getElementById('gaps-list');
  if (!gaps.length) {
    list.innerHTML = '<p class="no-gaps">✓ No major gaps detected. All 4 assessment dimensions were covered.</p>';
    return;
  }
  list.innerHTML = gaps.map(g => {
    const sev = (g.severity || 'moderate').toLowerCase();
    const icon = sev === 'critical' ? '🔴' : sev === 'moderate' ? '🟡' : '⚪';
    return `
      <div class="gap-item gap-${sev}">
        <span class="gap-icon">${icon}</span>
        <div class="gap-body">
          <span class="gap-label">${escapeHtml(g.dimensionLabel || formatDimension(g.dimension || ''))}</span>
          <p class="gap-detail">${escapeHtml(g.detail || '')}</p>
          <span class="gap-severity sev-${sev}">${capitalise(sev)}</span>
        </div>
      </div>`;
  }).join('');
}

// ── Follow-up Questions ───────────────────────────────────────────────────
function renderQuestions(questions) {
  const list = document.getElementById('questions-list');
  if (!questions.length) {
    list.innerHTML = '<p style="color:var(--text-muted);font-size:13px;">No follow-up questions generated.</p>';
    return;
  }
  list.innerHTML = questions.map((q, i) => `
    <div class="question-item">
      <span class="question-num">${i + 1}</span>
      <div class="question-body">
        <p class="question-text">${escapeHtml(q.question || '')}</p>
        ${q.targetGap ? `<span class="question-target">Targets: ${formatDimension(q.targetGap)}</span>` : ''}
        ${q.lookingFor ? `<p class="question-looking"><strong>Looking for:</strong> ${escapeHtml(q.lookingFor)}</p>` : ''}
      </div>
    </div>`).join('');
}

// ══════════════════════════════════════════════════════════════════════════
// UI STATE MANAGEMENT
// ══════════════════════════════════════════════════════════════════════════
function showLoading() {
  inputSection.classList.add('hidden');
  loadingSection.classList.remove('hidden');
  resultsSection.classList.add('hidden');
  // Reset steps
  ['step-send','step-extract','step-score','step-gaps'].forEach((id, i) => {
    document.getElementById(id).className = i === 0 ? 'loading-step active' : 'loading-step';
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showResults() {
  loadingSection.classList.add('hidden');
  inputSection.classList.add('hidden');
  resultsSection.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showInputPanel() {
  resultsSection.classList.add('hidden');
  loadingSection.classList.add('hidden');
  inputSection.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showError(title, msg) {
  document.getElementById('error-title').textContent   = title;
  errorMessage.textContent = msg;
  errorBanner.classList.remove('hidden');
  setTimeout(() => errorBanner.classList.add('hidden'), 10000);
}

function showToast(msg) {
  const t = document.createElement('div');
  t.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:#2dd4bf;color:#000;padding:8px 20px;border-radius:20px;font-size:13px;font-weight:600;z-index:300;';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

// ══════════════════════════════════════════════════════════════════════════
// UTILITIES
// ══════════════════════════════════════════════════════════════════════════
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function capitalise(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function formatDimension(dim) {
  const map = {
    execution:        'Driving Execution',
    systems_building: 'Systems Building',
    kpi_impact:       'KPI Impact',
    change_management:'Change Management',
    problem_identification: 'Problem Identification'
  };
  return map[dim] || capitalise(dim.replace(/_/g, ' '));
}

function getRubricLabel(score) {
  if (score >= 10) return { label: 'Exceptional Performer',      band: 'Performance',    bandClass: 'band-performance' };
  if (score >= 9)  return { label: 'Innovative and Experimental', band: 'Performance',    bandClass: 'band-performance' };
  if (score >= 8)  return { label: 'Problem Solver',             band: 'Performance',    bandClass: 'band-performance' };
  if (score >= 7)  return { label: 'Problem Identifier',         band: 'Performance',    bandClass: 'band-performance' };
  if (score >= 6)  return { label: 'Reliable and Productive',    band: 'Productivity',   bandClass: 'band-productivity' };
  if (score >= 5)  return { label: 'Consistent Performer',       band: 'Productivity',   bandClass: 'band-productivity' };
  if (score >= 4)  return { label: 'Careless and Inconsistent',  band: 'Productivity',   bandClass: 'band-productivity' };
  if (score >= 3)  return { label: 'Motivated but Directionless',band: 'Need Attention', bandClass: 'band-need' };
  if (score >= 2)  return { label: 'Lacks Discipline',           band: 'Need Attention', bandClass: 'band-need' };
  return           { label: 'Not Interested',                    band: 'Need Attention', bandClass: 'band-need' };
}
